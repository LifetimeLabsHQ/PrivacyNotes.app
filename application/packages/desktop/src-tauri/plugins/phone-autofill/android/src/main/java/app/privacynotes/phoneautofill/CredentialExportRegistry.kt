package app.privacynotes.phoneautofill

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.providerevents.ProviderEventsManager
import androidx.credentials.providerevents.exception.ClearExportException
import androidx.credentials.providerevents.exception.RegisterExportException
import androidx.credentials.providerevents.transfer.ClearExportRequest
import androidx.credentials.providerevents.transfer.ClearExportResponse
import androidx.credentials.providerevents.transfer.CredentialTypes
import androidx.credentials.providerevents.transfer.ExportEntry
import androidx.credentials.providerevents.transfer.RegisterExportRequest
import androidx.credentials.providerevents.transfer.RegisterExportResponse
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The one PrivacyNotes entry other apps see when they import through Android
 * Credential Transfer. It is registered only while the fill copy can back it:
 * Phone autofill on (copy and app wrap present, not wiped, not paused) with at
 * least one item and an unlock wrap. Store changes that can flip that run [sync];
 * a wipe, a clear and a phrase-change pause run [clear]. Both run in order on one
 * background thread and reach Play services only through `providerevents`, never the network.
 */
object CredentialExportRegistry {
    const val GMS_PACKAGE = "com.google.android.gms"

    /** The Play services build the transfer API needs (`MIN_GMS_APK_VERSION`
     *  in `providerevents-play-services` 1.0.0-beta01). */
    const val MIN_GMS_VERSION = 253_800_000L

    private const val PREFS = "pn_fill_cxp"
    private const val KEY_REGISTERED = "registered"
    private val ENTRY_ID = Regex("^[0-9a-f]{32}$")

    /** The record while a clear is owed: written before the system call and
     *  removed only once the system confirms, so a clear that failed, timed out
     *  or died with the process runs again at the next sync. Not an entry state
     *  (those are `<hex id>|<label>`), so it never equals a desired one. */
    internal const val TOMBSTONE_CLEARING = "clearing"

    private val worker = Executors.newSingleThreadExecutor()
    private val DIRECT = Executor { it.run() }
    private const val CALL_TIMEOUT_S = 30L

    /** What to ask the system for, from what is registered now and what should be. */
    enum class Action { NONE, REGISTER, CLEAR }

    /** Whether the fill copy could back an entry, its id aside. */
    fun canOffer(meta: FillMeta?, hasCopy: Boolean, hasAppWrap: Boolean, hasUnlockWrap: Boolean): Boolean {
        if (meta == null || meta.wipedByLockout || meta.suspendedByPhraseChange) return false
        return hasCopy && hasAppWrap && hasUnlockWrap && meta.itemCount > 0
    }

    fun isEntryId(id: String?): Boolean = id != null && ENTRY_ID.matches(id)

    /** The entry id to register, or null when nothing should be offered. */
    fun desiredEntryId(meta: FillMeta?, hasCopy: Boolean, hasAppWrap: Boolean, hasUnlockWrap: Boolean): String? {
        if (!canOffer(meta, hasCopy, hasAppWrap, hasUnlockWrap)) return null
        return meta?.cxpEntryId?.takeIf { isEntryId(it) }
    }

    /** `registered` and `desired` are `<entry id>|<label>` states; a new label
     *  (another language) registers again under the same id. A recorded
     *  [TOMBSTONE_CLEARING] clears again, or registers when an entry is wanted. */
    fun actionFor(registered: String?, desired: String?): Action = when {
        desired == registered -> Action.NONE
        desired == null -> Action.CLEAR
        else -> Action.REGISTER
    }

    fun stateOf(entryId: String?, label: String): String? = entryId?.let { "$it|$label" }

    /** Android 8+ with a Play services build that carries the transfer API. */
    fun isAvailable(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
        return supportedBuild(gmsVersion(ctx), AndroidPackageCertResolver.signingCertSha256(ctx, GMS_PACKAGE))
    }

    internal fun supportedBuild(version: Long, cert: String?): Boolean =
        version >= MIN_GMS_VERSION && CxpExportGuard.isPlaySigner(cert)

    private fun gmsVersion(ctx: Context): Long = runCatching {
        val info = ctx.packageManager.getPackageInfo(GMS_PACKAGE, 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }.getOrDefault(0L)

    /** Brings the system's entry in line with `store`. Safe from any thread. */
    fun sync(ctx: Context, store: FillStore) {
        val app = ctx.applicationContext ?: ctx
        worker.execute { runCatching { syncNow(app, store) } }
    }

    /** Takes the entry down whatever was recorded. Safe from any thread. */
    fun clear(ctx: Context) {
        val app = ctx.applicationContext ?: ctx
        worker.execute { runCatching { clearWith(SystemBackend(app)) } }
    }

    /** The record of what is registered and the two system calls, apart from
     *  Android so the JVM tests drive the lifecycle with a fake. */
    internal interface Backend {
        fun recorded(): String?
        fun record(state: String?)
        fun register(entryId: String, label: String): Boolean
        fun clear(): Boolean
    }

    private fun syncNow(app: Context, store: FillStore) {
        if (!isAvailable(app)) return
        syncWith(store, SystemBackend(app), app.getString(R.string.pn_af_cxp_export_account_sub))
    }

    /** One sync against `backend`. A fill copy written before the entry id
     *  existed (it gets one at the next copy write, which needs an unlock)
     *  gets it here, so an upgraded phone that stays locked is offered too. */
    internal fun syncWith(store: FillStore, backend: Backend, label: String) {
        val hasCopy = store.copyFile.isFile
        val hasAppWrap = store.appWrapFile.isFile
        val hasUnlockWrap = store.secretWrapFile.isFile || store.readBioWrap() != null
        var meta = store.readMeta()
        if (canOffer(meta, hasCopy, hasAppWrap, hasUnlockWrap) && !isEntryId(meta?.cxpEntryId)) {
            meta = store.backfillCxpEntryId()
        }
        val entryId = desiredEntryId(meta, hasCopy, hasAppWrap, hasUnlockWrap)
        val desired = stateOf(entryId, label)
        when (actionFor(backend.recorded(), desired)) {
            Action.NONE -> Unit
            Action.CLEAR -> clearWith(backend)
            Action.REGISTER -> if (backend.register(entryId!!, label)) backend.record(desired)
        }
    }

    /** The tombstone first, its removal only on the system's yes. */
    internal fun clearWith(backend: Backend) {
        backend.record(TOMBSTONE_CLEARING)
        if (backend.clear()) backend.record(null)
    }

    /** The app's record in its own preferences, and Google Play services. */
    private class SystemBackend(private val app: Context) : Backend {
        private val prefs = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

        override fun recorded(): String? = prefs.getString(KEY_REGISTERED, null)

        // commit, not apply: the record is on disk before the system call it guards.
        override fun record(state: String?) {
            val edit = prefs.edit()
            if (state == null) edit.remove(KEY_REGISTERED) else edit.putString(KEY_REGISTERED, state)
            edit.commit()
        }

        override fun register(entryId: String, label: String): Boolean {
            val icon = iconBitmap(app) ?: return false
            val types = setOf(
                CredentialTypes.CREDENTIAL_TYPE_BASIC_AUTH,
                CredentialTypes.CREDENTIAL_TYPE_PUBLIC_KEY,
                CredentialTypes.CREDENTIAL_TYPE_TOTP,
            )
            val entry = ExportEntry(entryId, null, label, icon, types)
            // Reads the matcher from the library's assets: this thread, never the main one.
            val request = RegisterExportRequest.create(app, listOf(entry))
            return await { done ->
                ProviderEventsManager.create(app).registerExportAsync(
                    request,
                    DIRECT,
                    object : CredentialManagerCallback<RegisterExportResponse, RegisterExportException> {
                        override fun onResult(result: RegisterExportResponse) = done(true)
                        override fun onError(e: RegisterExportException) = done(false)
                    },
                )
            }
        }

        override fun clear(): Boolean {
            if (!isAvailable(app)) return false
            return await { done ->
                ProviderEventsManager.create(app).clearExportAsync(
                    ClearExportRequest(),
                    DIRECT,
                    object : CredentialManagerCallback<ClearExportResponse, ClearExportException> {
                        override fun onResult(result: ClearExportResponse) = done(true)
                        override fun onError(e: ClearExportException) = done(false)
                    },
                )
            }
        }
    }

    /** Runs one system call and waits (on [worker]) for its answer, so a clear
     *  and the register after it reach the system in that order. */
    private fun await(call: (done: (Boolean) -> Unit) -> Unit): Boolean {
        val latch = CountDownLatch(1)
        val ok = AtomicBoolean(false)
        call { result ->
            ok.set(result)
            latch.countDown()
        }
        return latch.await(CALL_TIMEOUT_S, TimeUnit.SECONDS) && ok.get()
    }

    /** The app's launcher icon, or the autofill mark, as a small bitmap. */
    private fun iconBitmap(app: Context): Bitmap? = runCatching {
        val drawable: Drawable = runCatching { app.packageManager.getApplicationIcon(app.applicationInfo) }.getOrNull()
            ?: ContextCompat.getDrawable(app, R.drawable.ic_pn_af_app)
            ?: return null
        val size = 96
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(Canvas(bitmap))
        bitmap
    }.getOrNull()
}
