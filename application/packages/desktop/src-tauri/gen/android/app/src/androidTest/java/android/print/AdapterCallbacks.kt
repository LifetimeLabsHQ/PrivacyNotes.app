package android.print

// SDK stubs give these framework callbacks package-private constructors.
// Keep the bridge in the test APK so the WebView can write directly to a file.
abstract class LayoutCallback : PrintDocumentAdapter.LayoutResultCallback()
abstract class WriteCallback : PrintDocumentAdapter.WriteResultCallback()
