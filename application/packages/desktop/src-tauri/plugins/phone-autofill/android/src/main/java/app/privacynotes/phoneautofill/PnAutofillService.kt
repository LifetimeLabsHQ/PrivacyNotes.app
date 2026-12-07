package app.privacynotes.phoneautofill

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.BlendMode
import android.graphics.drawable.Icon
import android.os.Build
import android.os.CancellationSignal
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.Field
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.service.autofill.InlinePresentation
import android.service.autofill.Presentations
import android.service.autofill.SaveCallback
import android.service.autofill.SaveInfo
import android.service.autofill.SaveRequest
import android.util.Log
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import android.widget.inline.InlinePresentationSpec
import androidx.annotation.RequiresApi
import androidx.autofill.inline.UiVersions
import androidx.autofill.inline.v1.InlineSuggestionUi
import java.io.File
import java.util.regex.Pattern

/**
 * Android AutofillService providing locked inline keyboard chips (API 30+) and
 * dropdown suggestions (API 26-29) backed strictly by the local encrypted fill
 * copy. Makes zero network calls and never places credentials in Autofill
 * datasets until the user authenticates in UnlockActivity.
 * Spec: docs/internal/plans/mobile-password-manager.md (section 4.3)
 */
@RequiresApi(Build.VERSION_CODES.O)
class PnAutofillService : AutofillService() {

    companion object {
        // Match any existing text (empty or already filled) so Android keeps
        // offering PrivacyNotes chips even after a field is filled or edited.
        val MATCH_ANY_FILTER: Pattern = Pattern.compile(".*")

        fun buildAttributionPendingIntent(context: Context): PendingIntent {
            val attributionIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
                ?: Intent().setPackage(context.packageName)
            val attributionFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            return PendingIntent.getActivity(
                context,
                AutofillRequestVault.nextRequestCode(),
                attributionIntent,
                attributionFlags,
            )
        }

        @SuppressLint("RestrictedApi")
        fun buildInlinePresentationForSpec(
            context: Context,
            specObj: Any?,
            title: String,
            subtitle: String,
            attributionIntent: PendingIntent,
        ): InlinePresentation? {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
            val spec = specObj as? InlinePresentationSpec ?: return null
            if (!UiVersions.getVersions(spec.style).contains(UiVersions.INLINE_UI_VERSION_1)) {
                return null
            }
            val icon = Icon.createWithResource(context, R.drawable.ic_pn_autofill_brand).apply {
                setTintBlendMode(BlendMode.DST)
            }
            val builder = InlineSuggestionUi.newContentBuilder(attributionIntent)
                .setTitle(title)
                .setStartIcon(icon)
            if (subtitle.isNotBlank()) {
                builder.setSubtitle(subtitle)
            }
            return InlinePresentation(builder.build().slice, spec, false)
        }

        fun buildSaveInfo(
            usernameIds: List<AutofillId>,
            passwordIds: List<AutofillId>,
            inboxReady: Boolean,
        ): SaveInfo? {
            if (passwordIds.isEmpty() || !inboxReady) return null
            val saveType = if (usernameIds.isNotEmpty()) {
                SaveInfo.SAVE_DATA_TYPE_USERNAME or SaveInfo.SAVE_DATA_TYPE_PASSWORD
            } else {
                SaveInfo.SAVE_DATA_TYPE_PASSWORD
            }
            val saveBuilder = SaveInfo.Builder(saveType, arrayOf(passwordIds.first()))
            val optionalIds = (passwordIds.drop(1) + usernameIds).distinct()
            if (optionalIds.isNotEmpty()) {
                saveBuilder.setOptionalIds(optionalIds.toTypedArray())
            }
            saveBuilder.setFlags(SaveInfo.FLAG_SAVE_ON_ALL_VIEWS_INVISIBLE)
            return saveBuilder.build()
        }
    }

    override fun onFillRequest(
        request: FillRequest,
        cancellationSignal: CancellationSignal,
        callback: FillCallback,
    ) {
        if (cancellationSignal.isCanceled) return

        val store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        val meta = store.readMeta()
        val ready = meta != null &&
            store.copyFile.isFile &&
            !meta.wipedByLockout &&
            !meta.suspendedByPhraseChange
        if (!ready) {
            callback.onSuccess(null)
            return
        }

        val latest = request.fillContexts.lastOrNull()?.structure
        if (latest == null) {
            callback.onSuccess(null)
            return
        }

        val parsed = AssistStructureParser.parse(latest, this)
        if (parsed == null || !parsed.hasFillableFields || parsed.callingPackage == packageName) {
            debugLog("onFillRequest skipped: pkg=${latest.activityComponent?.packageName} fillable=0")
            callback.onSuccess(null)
            return
        }

        val usernameIds = ArrayList<AutofillId>(parsed.usernameFields.mapNotNull { it.autofillId })
        val passwordIds = ArrayList<AutofillId>(parsed.passwordFields.mapNotNull { it.autofillId })
        val otpIds = ArrayList<AutofillId>(parsed.otpFields.mapNotNull { it.autofillId })
        val allIds = (usernameIds + passwordIds + otpIds).distinct()
        if (allIds.isEmpty()) {
            debugLog("onFillRequest skipped: pkg=${parsed.callingPackage} noAutofillIds")
            callback.onSuccess(null)
            return
        }

        val inlineSpecs: List<Any> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            request.inlineSuggestionsRequest?.inlinePresentationSpecs?.map { it as Any } ?: emptyList()
        } else {
            emptyList()
        }

        val initialUsername = parsed.usernameFields
            .firstNotNullOfOrNull { it.value?.takeIf { v -> v.isNotBlank() && !AssistStructureParser.isObfuscatedMask(v) } }
            ?: ""

        // Keep verified origin/package/field metadata in process RAM under a 128-bit
        // token so FLAG_MUTABLE PendingIntent fillIn() can never spoof extras.
        // Uses Dataset-level authentication (matching Bitwarden's buildVaultItemDataset)
        // so unlocking either immediately fills a single exact match or immediately
        // opens the high-contrast picker card (never folding the keyboard silently).
        val token = AutofillRequestVault.storeFill(
            AutofillPendingRequest(
                callingPackage = parsed.callingPackage,
                callingCertSha256 = parsed.callingCertSha256,
                isVerifiedBrowser = parsed.isVerifiedBrowser,
                webOrigin = parsed.webOrigin,
                webHost = parsed.webHost,
                usernameIds = usernameIds,
                passwordIds = passwordIds,
                otpIds = otpIds,
                ignoredAutofillIds = parsed.ignoredAutofillIds,
                inlineSpecs = inlineSpecs,
                initialUsername = initialUsername,
            )
        )
        val authIntent = Intent(this, UnlockActivity::class.java).apply {
            putExtra(AutofillRequestVault.EXTRA_REQUEST_TOKEN, token)
        }

        // targetSdk 36 requires explicit ComponentName + FLAG_MUTABLE + unique requestCode.
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
        val authPendingIntent = PendingIntent.getActivity(
            this,
            AutofillRequestVault.nextRequestCode(),
            authIntent,
            piFlags,
        )

        val brandTitle = getString(R.string.pn_af_title)
        val unlockTitle = getString(R.string.pn_af_unlock_title)
        val subtitle = parsed.webHost ?: parsed.callingPackage
        val dropdown = RemoteViews(packageName, R.layout.pn_autofill_row).apply {
            setTextViewText(R.id.pn_af_row_title, unlockTitle)
            setTextViewText(R.id.pn_af_row_subtitle, subtitle)
        }

        val attributionPendingIntent = buildAttributionPendingIntent(this)
        val inlinePresentation = buildInlinePresentationForSpec(
            context = this,
            specObj = inlineSpecs.firstOrNull(),
            title = brandTitle,
            subtitle = "",
            attributionIntent = attributionPendingIntent,
        )

        val placeholderValue = AutofillValue.forText("PLACEHOLDER")
        val dataset = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val presBuilder = Presentations.Builder()
                .setMenuPresentation(dropdown)
            if (inlinePresentation != null) {
                presBuilder.setInlinePresentation(inlinePresentation)
            }
            val presentations = presBuilder.build()
            val dsBuilder = Dataset.Builder()
                .setAuthentication(authPendingIntent.intentSender)
            for (id in allIds) {
                dsBuilder.setField(
                    id,
                    Field.Builder()
                        .setValue(placeholderValue)
                        .setFilter(MATCH_ANY_FILTER)
                        .setPresentations(presentations)
                        .build(),
                )
            }
            dsBuilder.build()
        } else {
            @Suppress("DEPRECATION")
            val dsBuilder = Dataset.Builder(dropdown)
            dsBuilder.setAuthentication(authPendingIntent.intentSender)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && inlinePresentation != null) {
                @Suppress("DEPRECATION")
                dsBuilder.setInlinePresentation(inlinePresentation)
            }
            for (id in allIds) {
                @Suppress("DEPRECATION")
                dsBuilder.setValue(id, placeholderValue, MATCH_ANY_FILTER, dropdown)
            }
            dsBuilder.build()
        }

        val responseBuilder = FillResponse.Builder()
            .addDataset(dataset)

        if (parsed.ignoredAutofillIds.isNotEmpty()) {
            responseBuilder.setIgnoredIds(*parsed.ignoredAutofillIds.toTypedArray())
        }

        val compatMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
            (request.flags and FillRequest.FLAG_COMPATIBILITY_MODE_REQUEST) != 0
        val isLoginForm = parsed.newPasswordFields.isEmpty()
        if (!(compatMode && isLoginForm)) {
            val savePasswordIds = (
                parsed.newPasswordFields.mapNotNull { it.autofillId } +
                    passwordIds
                ).distinct()
            buildSaveInfo(usernameIds, savePasswordIds, !meta.inboxPublicB64.isNullOrBlank())?.let {
                responseBuilder.setSaveInfo(it)
            }
        }

        debugLog(
            "onFillRequest ready: pkg=${parsed.callingPackage} browser=${parsed.isVerifiedBrowser} " +
                "host=${parsed.webHost ?: "-"} fields(u=${usernameIds.size},p=${passwordIds.size},o=${otpIds.size}) " +
                "ignored=${parsed.ignoredAutofillIds.size} inlineSpecs=${inlineSpecs.size}",
        )
        callback.onSuccess(responseBuilder.build())
    }

    private fun debugLog(msg: String) {
        if ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            Log.i("PnAutofill", msg)
        }
    }

    override fun onSaveRequest(request: SaveRequest, callback: SaveCallback) {
        val store = FillStore(File(filesDir, "fill"), AndroidFillKeystore())
        val meta = store.readMeta()
        if (meta == null || meta.wipedByLockout || meta.suspendedByPhraseChange || meta.inboxPublicB64.isNullOrBlank()) {
            callback.onSuccess()
            return
        }
        val contexts = request.fillContexts
        val latest = contexts.lastOrNull()?.structure
        if (latest == null) {
            callback.onSuccess()
            return
        }
        val anchor = AssistStructureParser.parse(latest, this)
        if (anchor == null || anchor.callingPackage == packageName) {
            callback.onSuccess()
            return
        }

        fun sameCallerScope(candidate: ParsedAutofillRequest): Boolean {
            if (candidate.callingPackage != anchor.callingPackage ||
                candidate.callingCertSha256 != anchor.callingCertSha256 ||
                candidate.isVerifiedBrowser != anchor.isVerifiedBrowser
            ) {
                return false
            }
            if (!anchor.isVerifiedBrowser) return true
            if (candidate.webOrigin == anchor.webOrigin && anchor.webOrigin != null) return true
            val anchorReg = anchor.webHost?.let { SiteMatcher.registrableDomain(it) }
            val candReg = candidate.webHost?.let { SiteMatcher.registrableDomain(it) }
            return anchorReg != null && anchorReg == candReg
        }

        val matchingParsedNewestFirst = contexts
            .asReversed()
            .mapNotNull { AssistStructureParser.parse(it.structure, this) }
            .filter(::sameCallerScope)
            .ifEmpty { listOf(anchor) }

        fun firstValidValue(fields: List<ParsedField>): String? =
            fields.firstNotNullOfOrNull { f ->
                f.value?.takeIf { v -> v.isNotBlank() && !AssistStructureParser.isObfuscatedMask(v) }
            }

        val username = firstValidValue(matchingParsedNewestFirst.flatMap { it.usernameFields }) ?: ""
        val password = firstValidValue(matchingParsedNewestFirst.flatMap { it.newPasswordFields })
            ?: firstValidValue(matchingParsedNewestFirst.flatMap { it.passwordFields })
            ?: ""
        if (password.isEmpty() || password.length > 1000) {
            callback.onSuccess()
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val token = AutofillRequestVault.storeSave(
                SavePendingRequest(
                    callingPackage = anchor.callingPackage,
                    callingCertSha256 = anchor.callingCertSha256,
                    isVerifiedBrowser = anchor.isVerifiedBrowser,
                    webOrigin = anchor.webOrigin,
                    webHost = anchor.webHost,
                    username = username,
                    password = password,
                )
            )
            val saveIntent = Intent(this, SaveActivity::class.java).apply {
                putExtra(AutofillRequestVault.EXTRA_REQUEST_TOKEN, token)
            }
            val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val pi = PendingIntent.getActivity(
                this,
                AutofillRequestVault.nextRequestCode(),
                saveIntent,
                piFlags,
            )
            callback.onSuccess(pi.intentSender)
        } else {
            val androidUri = if (!anchor.isVerifiedBrowser && !anchor.callingCertSha256.isNullOrBlank()) {
                "androidapp://${anchor.callingPackage}#sha256:${anchor.callingCertSha256}"
            } else {
                null
            }
            runCatching {
                SaveActivity.sealLoginToOutbox(
                    store = store,
                    name = anchor.webHost ?: anchor.callingPackage,
                    webUrl = if (anchor.isVerifiedBrowser) (anchor.webOrigin ?: "") else "",
                    extraAndroidAppUri = androidUri,
                    username = username,
                    password = password,
                ) != null
            }
            callback.onSuccess()
        }
    }
}
