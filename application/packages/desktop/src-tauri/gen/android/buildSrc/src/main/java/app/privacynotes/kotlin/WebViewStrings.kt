import groovy.json.JsonSlurper
import groovy.xml.XmlUtil
import org.gradle.api.DefaultTask
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.file.DirectoryProperty
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.OutputDirectory
import org.gradle.api.tasks.TaskAction

// The web catalog is unavailable at runtime until the WebView can run JavaScript.
abstract class WebViewStrings : DefaultTask() {
    @get:InputFiles abstract val catalogs: ConfigurableFileCollection
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction
    fun generate() {
        val output = outputDir.get().asFile
        output.deleteRecursively()
        for (file in catalogs.filter { it.name == "common.json" }) {
            val locale = file.parentFile.name
            val common = JsonSlurper().parse(file) as Map<*, *>
            val update = common["webViewUpdate"] as? Map<*, *>
            if (update == null && locale != "en") continue
            val auth = JsonSlurper().parse(file.resolveSibling("auth.json")) as Map<*, *>
            val retry = (auth["signIn"] as Map<*, *>)["tryAgain"]
            val values = mapOf(
                "title" to update?.get("title"), "body" to update?.get("body"),
                "system" to update?.get("system"), "update" to update?.get("update"),
                "still_old" to update?.get("stillOld"), "retry" to retry,
            )
            val folder = if (locale == "en") "values" else "values-b+${locale.replace('-', '+')}"
            val xml = values.entries.joinToString("\n") { (key, value) ->
                require(value is String && value.isNotBlank()) { "Missing WebView text: $locale/$key" }
                val text = XmlUtil.escapeXml(value.replace("\\", "\\\\").replace("\"", "\\\""))
                """<string name="webview_$key" formatted="false">"$text"</string>"""
            }
            output.resolve(folder).mkdirs()
            output.resolve("$folder/webview.xml").writeText("<resources>\n$xml\n</resources>\n")
        }
    }
}
