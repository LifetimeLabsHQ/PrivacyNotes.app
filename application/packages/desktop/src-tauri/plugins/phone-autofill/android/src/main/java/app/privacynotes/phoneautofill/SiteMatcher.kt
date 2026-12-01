package app.privacynotes.phoneautofill

import java.net.URI

/**
 * Host, registrable domain, and cert-bound Android app matching aligned with
 * packages/extension/src/match.ts and SiteMatcher.swift.
 */
object SiteMatcher {
    private val multiLabelSuffixes = setOf(
        // Common public multi-label ccTLDs
        "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
        "com.au", "net.au", "org.au", "edu.au", "gov.au",
        "co.jp", "ne.jp", "or.jp", "go.jp", "ac.jp",
        "co.nz", "net.nz", "org.nz", "govt.nz", "ac.nz",
        "com.br", "net.br", "org.br", "gov.br", "edu.br",
        "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn",
        "co.in", "net.in", "org.in", "gov.in", "ac.in", "edu.in",
        "co.za", "org.za", "gov.za", "ac.za",
        "co.kr", "or.kr", "go.kr", "ac.kr", "ne.kr", "re.kr", "pe.kr",
        "com.mx", "org.mx", "gob.mx", "edu.mx",
        "com.sg", "org.sg", "gov.sg", "edu.sg",
        "com.hk", "org.hk", "gov.hk", "edu.hk",
        "com.tw", "org.tw", "gov.tw", "edu.tw",
        "com.tr", "org.tr", "gov.tr", "edu.tr",
        "com.ar", "org.ar", "gov.ar", "edu.ar",
        "com.co", "org.co", "gov.co", "edu.co",
        "com.pe", "org.pe", "gob.pe", "edu.pe",
        "com.vn", "net.vn", "org.vn", "gov.vn", "edu.vn",
        "com.my", "org.my", "gov.my", "edu.my",
        "com.ph", "org.ph", "gov.ph", "edu.ph",
        "co.id", "or.id", "go.id", "ac.id",
        "co.il", "org.il", "gov.il", "ac.il",
        "co.th", "or.th", "go.th", "ac.th",
        "com.ua", "org.ua", "gov.ua", "net.ua",
        "com.pl", "net.pl", "org.pl", "gov.pl", "edu.pl",
        "com.es", "org.es", "gob.es",
        "com.pk", "org.pk", "gov.pk", "com.eg", "com.ng", "com.bd",
        "com.ve", "co.ve", "com.ec", "com.uy", "com.py", "com.bo",
        "com.do", "com.gt", "com.sv", "com.hn", "com.ni", "com.cr", "co.cr",
        "com.pa", "com.pr", "com.sa", "com.ae", "com.qa", "com.kw",
        "com.bh", "com.om", "co.ke", "co.tz", "co.ug", "co.zw",
        "co.bw", "co.ma", "co.ao", "co.mz", "com.gr", "com.pt",
        "com.ro", "com.hr", "com.cy", "com.mt", "co.ck", "co.je",
        "co.gg", "co.im", "co.vi",
        // Private hosting & multi-tenant suffixes (allowPrivateDomains: true)
        "github.io", "gitlab.io", "bitbucket.io", "codeberg.page",
        "pages.dev", "workers.dev", "r2.dev", "trycloudflare.com",
        "vercel.app", "now.sh", "netlify.app", "netlify.com",
        "herokuapp.com", "herokudns.com", "appspot.com",
        "firebaseapp.com", "web.app", "cloudfunctions.net",
        "a.run.app", "run.app", "fly.dev", "onrender.com",
        "railway.app", "up.railway.app", "koyeb.app", "deno.dev",
        "val.run", "surge.sh", "glitch.me", "repl.co", "replit.dev",
        "replit.app", "adaptable.app", "cyclic.app", "deta.app", "deta.dev",
        "ngrok-free.app", "ngrok.io", "ngrok.app", "serveo.net",
        "loca.lt", "localtunnel.me", "tailscale.net", "ts.net",
        "cloudfront.net", "azurewebsites.net", "azurestaticapps.net",
        "blob.core.windows.net", "s3.amazonaws.com",
        "elasticbeanstalk.com", "amplifyapp.com", "b-cdn.net", "fastly.net",
        "pantheonsite.io", "wpengine.com", "wpenginepowered.com", "kinsta.cloud",
        "blogspot.com", "wordpress.com", "tumblr.com", "medium.com",
        "substack.com", "ghost.io", "notion.site", "myshopify.com",
        "squarespace.com", "wixsite.com", "webflow.io", "framer.website",
        "framer.app", "carrd.co", "bubbleapps.io", "pythonanywhere.com",
        "000webhostapp.com", "duckdns.org", "ddns.net", "no-ip.org",
        "no-ip.biz", "hopto.org", "zapto.org", "eu.org", "us.org",
        "uk.com", "us.com", "eu.com", "de.com", "cn.com", "jpn.com",
        "br.com", "za.com", "ru.com", "sa.com", "se.com", "gb.com",
        "gb.net", "uk.net", "se.net", "co.com", "com.de",
    )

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
            val host = URI(url).host?.lowercase()?.trimEnd('.')
            if (host.isNullOrEmpty()) null else host
        }.getOrNull()
    }

    fun registrableDomain(hostOrUrl: String): String? {
        val host = matchableHost(hostOrUrl) ?: return null
        if (host == "localhost" || isIpAddress(host)) return host
        val labels = host.split('.').filter { it.isNotEmpty() }
        if (labels.size < 2) return null
        if (labels.size >= 3) {
            val last3 = labels.takeLast(3).joinToString(".")
            if (multiLabelSuffixes.contains(last3)) {
                return if (labels.size >= 4) labels.takeLast(4).joinToString(".") else null
            }
        }
        val last2 = labels.takeLast(2).joinToString(".")
        if (multiLabelSuffixes.contains(last2)) {
            return if (labels.size >= 3) labels.takeLast(3).joinToString(".") else null
        }
        return last2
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

    fun searchLogins(items: List<FillLoginEntry>, query: String, limit: Int = 100): List<FillLoginEntry> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return items.take(limit)
        return items.filter { entry ->
            entry.name.lowercase().contains(q) ||
                entry.username.lowercase().contains(q) ||
                entry.urls.any { it.lowercase().contains(q) }
        }.take(limit)
    }

    fun sortedForDisplay(items: List<FillLoginEntry>): List<FillLoginEntry> =
        items.sortedWith(compareByDescending<FillLoginEntry> { it.pinned }.thenBy { it.name.lowercase() })
}
