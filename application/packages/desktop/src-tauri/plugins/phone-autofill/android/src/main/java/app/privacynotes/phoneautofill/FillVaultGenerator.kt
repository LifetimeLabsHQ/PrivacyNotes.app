package app.privacynotes.phoneautofill

import app.privacynotes.phoneautofill.FillPasswordGenerator.Options
import app.privacynotes.phoneautofill.VaultGeneratorContract as Contract
import java.net.IDN
import java.net.URI
import java.security.SecureRandom
import kotlin.math.log2
import kotlin.math.pow

internal enum class FillStrength { WEAK, FAIR, STRONG, VERY_STRONG }

internal object FillVaultGenerator {
    enum class Capitalize { NONE, ONE, ALL, UPPER, RANDOM }
    enum class AliasStyle { PLUS, CATCHALL }

    data class Phrase(
        val words: Int = Contract.DEFAULT_PASSPHRASE_WORDS,
        val separator: String = Contract.DEFAULT_PASSPHRASE_SEPARATOR,
        val capitalize: Capitalize = Capitalize.ONE,
        val digits: Int = 1,
        val symbols: Int = 0,
    ) {
        val count get() = words.coerceIn(Contract.PASSPHRASE_WORDS_MIN, Contract.PASSPHRASE_WORDS_MAX)
    }

    data class Username(
        val words: Int = 2,
        val separator: String = "",
        val capitalize: Boolean = true,
        val number: Boolean = true,
        val symbol: Boolean = false,
    )

    private val random = SecureRandom()
    val wordList by lazy {
        val stream = checkNotNull(FillVaultGenerator::class.java.getResourceAsStream("/bip39-en.txt"))
        stream.bufferedReader().use { it.readLines() }.also { require(it.size == 2048) }
    }

    private fun pick(chars: String) = chars[random.nextInt(chars.length)]
    private fun word() = wordList[random.nextInt(wordList.size)]
    private fun Int.normalized() = coerceIn(0, Contract.EXACT_COUNT_MAX)
    private fun String.title() = replaceFirstChar { it.uppercaseChar() }

    fun strengthOf(bits: Double) = when {
        bits < Contract.STRENGTH_WEAK_MAX -> FillStrength.WEAK
        bits < Contract.STRENGTH_FAIR_MAX -> FillStrength.FAIR
        bits < Contract.STRENGTH_STRONG_MAX -> FillStrength.STRONG
        else -> FillStrength.VERY_STRONG
    }

    private fun Options.groups() = buildList {
        val lower = if (avoidAmbiguous) Contract.LOWERCASE else Contract.FULL_LOWERCASE
        if (includeUppercase) add(if (avoidAmbiguous) Contract.UPPERCASE else Contract.FULL_UPPERCASE)
        if (includeLowercase) add(lower)
        if (includeDigits) add(if (avoidAmbiguous && (isNotEmpty() || includeSymbols)) Contract.DIGITS else Contract.FULL_DIGITS)
        if (includeSymbols) add(Contract.SYMBOLS)
        if (isEmpty()) add(lower)
    }

    private fun Options.size() = length.coerceIn(Contract.PASSWORD_LENGTH_MIN, Contract.PASSWORD_LENGTH_MAX)

    fun generatePassword(options: Options): String {
        val groups = options.groups()
        if (groups.size == 1) return FillPasswordGenerator.generate(options)
        // Reject incomplete uniform draws. Forcing one draw per group before
        // shuffling would favor some combinations and invalidate passwordBits.
        val pool = groups.joinToString("")
        while (true) {
            val draw = String(CharArray(options.size()) { pick(pool) })
            if (groups.all { group -> draw.any { it in group } }) return draw
        }
    }

    fun passwordBits(options: Options): Double {
        val groups = options.groups()
        val size = groups.sumOf { it.length }.toDouble()
        val n = options.size()
        var ratio = 1.0
        for (mask in 1 until (1 shl groups.size)) {
            var omitted = 0
            for (i in groups.indices) if (mask and (1 shl i) != 0) omitted += groups[i].length
            val term = ((size - omitted) / size).pow(n)
            ratio += if (Integer.bitCount(mask) % 2 == 0) term else -term
        }
        return n * log2(size) + log2(ratio)
    }

    // Each placement of the separators in the remaining slots is equally likely.
    private fun distribute(count: Int, words: Int): IntArray {
        val amounts = IntArray(words)
        var stars = count.normalized()
        var index = 0
        while (stars > 0) {
            if (random.nextInt(stars + words - index - 1) < stars) {
                amounts[index]++
                stars--
            } else index++
        }
        return amounts
    }

    fun generatePassphrase(o: Phrase): String {
        require(o.separator in Contract.PASSPHRASE_SEPARATORS)
        val digits = distribute(o.digits, o.count)
        val symbols = distribute(o.symbols, o.count)
        val one = random.nextInt(o.count)
        return (0 until o.count).joinToString(o.separator) { i ->
            val raw = word()
            val style = when (o.capitalize) {
                Capitalize.ONE -> if (i == one) Capitalize.ALL else Capitalize.NONE
                Capitalize.RANDOM -> when (random.nextInt(3)) {
                    0 -> Capitalize.NONE
                    1 -> Capitalize.ALL
                    else -> Capitalize.UPPER
                }
                else -> o.capitalize
            }
            buildString {
                append(when (style) {
                    Capitalize.ALL -> raw.title()
                    Capitalize.UPPER -> raw.uppercase()
                    else -> raw
                })
                repeat(digits[i]) { append(pick(Contract.DIGITS)) }
                repeat(symbols[i]) { append(pick(Contract.SYMBOLS)) }
            }
        }
    }

    fun passphraseBits(o: Phrase): Double {
        fun extra(count: Int, chars: String) = (1..count.normalized()).sumOf { k ->
            log2((o.count + k - 1).toDouble() / k) + log2(chars.length.toDouble())
        }
        val caps = when (o.capitalize) {
            Capitalize.ONE -> log2(o.count.toDouble())
            Capitalize.RANDOM -> o.count * log2(3.0)
            else -> 0.0
        }
        return o.count * log2(wordList.size.toDouble()) + caps +
            extra(o.digits, Contract.DIGITS) + extra(o.symbols, Contract.SYMBOLS)
    }

    fun generateUsername(o: Username): String = buildString {
        require(o.separator in Contract.USERNAME_SEPARATORS)
        repeat(o.words.coerceIn(Contract.USERNAME_WORDS_MIN, Contract.USERNAME_WORDS_MAX)) {
            if (it > 0) append(o.separator)
            val raw = word()
            append(if (o.capitalize) raw.title() else raw)
        }
        if (o.number) append(100 + random.nextInt(900))
        if (o.symbol) append(pick(Contract.SYMBOLS))
    }

    private val multipart = setOf("co", "com", "org", "net", "gov", "edu", "ac", "ne", "or")
    private val label = Regex("""[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?""")

    fun extractSiteTag(hint: String?): String {
        val raw = hint.orEmpty().trim().lowercase()
        val host = runCatching {
            val uri = URI(if ("://" in raw) raw else "https://$raw")
            uri.host ?: IDN.toASCII(uri.authority.substringAfterLast('@').substringBefore(':'))
        }.getOrDefault(raw)
        if (host == "localhost" || ':' in host || host.matches(Regex("""\d+(?:\.\d+)+"""))) return ""
        val parts = host.removePrefix("www.").split('.').filter(String::isNotBlank)
        if (parts.isEmpty()) return ""
        val multi = parts.size >= 3 && parts.last().length == 2 && parts[parts.size - 2] in multipart
        val site = parts[(parts.size - if (multi) 3 else 2).coerceAtLeast(0)]
        return site.replace(Regex("[^a-z0-9]"), "").take(20)
    }

    private fun validDomain(s: String) =
        s.length <= Contract.USERNAME_ALIAS_MAX && '.' in s && s.split('.').all(label::matches)

    data class Email(val local: String, val domain: String)

    fun parseAliasEmail(raw: String): Email? {
        val s = raw.trim()
        if (s.length > Contract.USERNAME_ALIAS_MAX || s.any(Char::isWhitespace) || s.count { it == '@' } != 1) return null
        val local = s.substringBefore('@').substringBefore('+')
        val domain = s.substringAfter('@').lowercase()
        return if (local.isNotEmpty() && validDomain(domain)) Email(local, domain) else null
    }

    fun parseAliasDomain(raw: String): String? = raw.trim().trimStart('@').lowercase()
        .replaceFirst(Regex("^https?://"), "").substringBefore('/').takeIf(::validDomain)

    fun generateAlias(config: FillAliasConfig, siteHint: String?): String {
        val base = (if (config.useSite) extractSiteTag(siteHint) else "").ifEmpty { word() }
        val tag = if (config.random) base + "." + String(CharArray(4) { pick(Contract.ALIAS_TAG_CHARS) }) else base
        return when (config.style) {
            "plus" -> parseAliasEmail(config.email)?.let { it.local + "+" + tag + "@" + it.domain }.orEmpty()
            "catchall" -> parseAliasDomain(config.domain)?.let { "$tag@$it" }.orEmpty()
            else -> ""
        }
    }
}
