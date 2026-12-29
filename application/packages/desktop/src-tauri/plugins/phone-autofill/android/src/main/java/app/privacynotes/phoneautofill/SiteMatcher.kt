package app.privacynotes.phoneautofill

import java.net.URI

/**
 * Host, registrable domain, and cert-bound Android app matching aligned with
 * packages/extension/src/match.ts and SiteMatcher.swift.
 */
object SiteMatcher {
    // Missing packaging must disable broad matches, never merge distinct tenants.
    private val suffixes by lazy {
        SiteMatcher::class.java.getResourceAsStream("/phone-suffixes.txt")?.bufferedReader()?.useLines { lines ->
            lines.filterNot { it.startsWith("//") }.flatMap { it.split(' ') }.toHashSet()
        }.orEmpty()
    }

    private val SCHEME_RE = Regex("^([a-zA-Z][a-zA-Z0-9+.-]*):\\/\\/")
    private val NON_PORT_SCHEME_RE = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\\d{1,5}(?:[/?#]|$))")

    fun matchableHost(raw: String): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return null
        val m = SCHEME_RE.find(trimmed)
        if (m != null) {
            val scheme = m.groupValues[1].lowercase()
            if (scheme != "http" && scheme != "https") return null
            return extractHost(trimmed)
        }
        if (NON_PORT_SCHEME_RE.containsMatchIn(trimmed)) return null
        return extractHost("https://$trimmed")
    }

    private fun extractHost(url: String): String? {
        return runCatching {
            val uri = URI(url)
            val normalized = if (uri.rawAuthority?.any { it.code > 127 } == true) {
                URI(CxfBuilder.webUrl(url) ?: return null)
            } else uri
            val host = normalized.host?.lowercase()?.trimEnd('.')
            if (host.isNullOrEmpty()) null else host
        }.getOrNull()
    }

    private val suffixDepth by lazy { suffixes.maxOfOrNull { suffix -> 1 + suffix.count { it == '.' } } ?: 0 }

    fun registrableDomain(hostOrUrl: String): String? {
        val host = matchableHost(hostOrUrl) ?: return null
        if (host == "localhost" || isIpAddress(host)) return host
        val labels = host.split('.').filter { it.isNotEmpty() }
        if (labels.size < 2 || suffixDepth == 0) return null
        for (depth in minOf(labels.size, suffixDepth) downTo 2) {
            val suffix = labels.takeLast(depth).joinToString(".")
            if ("!$suffix" in suffixes) return suffix
            if (suffix in suffixes || "*.${suffix.substringAfter('.')}" in suffixes) {
                return if (labels.size > depth) labels.takeLast(depth + 1).joinToString(".") else null
            }
        }
        return labels.takeLast(2).joinToString(".")
    }

    private fun isIpAddress(host: String): Boolean {
        if (host.contains(':')) return true
        val parts = host.split('.')
        if (parts.size != 4) return false
        return parts.all { p ->
            val n = p.toIntOrNull() ?: return@all false
            n in 0..255 && n.toString() == p
        }
    }

    /** Exact host match ONLY (safe for single-match auto-fill without a picker). */
    fun matchExactHost(items: List<FillLoginEntry>, targetUrl: String): List<FillLoginEntry> {
        val targetHost = matchableHost(targetUrl) ?: return emptyList()
        return items.filter { entry ->
            entry.urls.mapNotNull { matchableHost(it) }.contains(targetHost)
        }
    }

    fun matchLogins(items: List<FillLoginEntry>, targetUrl: String): List<FillLoginEntry> {
        val exact = matchExactHost(items, targetUrl)
        if (exact.isNotEmpty()) return exact
        val targetHost = matchableHost(targetUrl) ?: return emptyList()
        val targetDomain = registrableDomain(targetHost) ?: return emptyList()
        return items.filter { entry ->
            entry.urls.mapNotNull { matchableHost(it) }.any { h ->
                registrableDomain(h) == targetDomain
            }
        }
    }

    /**
     * Saved web host to surface on a login row whenever the entry does not
     * match `targetHostOrUrl` by exact host (such as a sibling subdomain under
     * "For this site" or a search result), or `null` on an exact host match.
     */
    fun nonExactSavedHost(entry: FillLoginEntry, targetHostOrUrl: String?): String? {
        val targetHost = targetHostOrUrl?.let(::matchableHost) ?: return null
        val savedHosts = entry.urls.mapNotNull(::matchableHost)
        if (savedHosts.isEmpty() || savedHosts.contains(targetHost)) return null
        val targetDomain = registrableDomain(targetHost)
        return savedHosts.firstOrNull { host ->
            targetDomain != null && registrableDomain(host) == targetDomain
        } ?: savedHosts.first()
    }

    /**
     * Exact cert-pinned native Android app match (`androidapp://<pkg>#sha256:<hex>`).
     */
    fun matchAndroidApp(
        items: List<FillLoginEntry>,
        packageName: String,
        certSha256: String,
    ): List<FillLoginEntry> {
        val expected = "androidapp://${packageName.lowercase()}#sha256:${certSha256.lowercase()}"
        return items.filter { entry ->
            entry.urls.any { it.trim().lowercase() == expected }
        }
    }

    /**
     * Unpinned legacy `androidapp://<pkg>` matches (never auto-filled; shown only
     * as a manual confirm-and-pin option).
     */
    fun matchUnpinnedAndroidApp(items: List<FillLoginEntry>, packageName: String): List<FillLoginEntry> {
        val expected = "androidapp://${packageName.lowercase()}"
        return items.filter { entry ->
            entry.urls.any { it.trim().lowercase() == expected }
        }
    }

    fun searchLogins(items: List<FillLoginEntry>, query: String, limit: Int = 100, spaceId: String? = null): List<FillLoginEntry> {
        val q = query.trim().lowercase()
        return items.asSequence().filter { spaceId == null || it.spaceId == spaceId }.filter { entry ->
            q.isEmpty() || entry.name.lowercase().contains(q) || entry.username.lowercase().contains(q) ||
                entry.urls.any { it.lowercase().contains(q) }
        }.take(limit).toList()
    }

    fun sortedForDisplay(items: List<FillLoginEntry>): List<FillLoginEntry> =
        items.sortedWith(compareByDescending<FillLoginEntry> { it.pinned }.thenBy { it.name.lowercase() })
}
