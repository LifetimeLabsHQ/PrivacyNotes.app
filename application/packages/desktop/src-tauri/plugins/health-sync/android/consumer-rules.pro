# The Tauri plugin and @InvokeArg classes are kept by Tauri's runtime rules.
# Keep the Health Connect rationale activity referenced only from AndroidManifest.xml.
-keep class app.privacynotes.healthsync.HealthRationaleActivity { *; }
# Prevent R8 from inlining API 28+/34+ Health Connect references into lower-API code paths.
-keep class app.privacynotes.healthsync.HealthConnectBridge { *; }
-keep class app.privacynotes.healthsync.HealthConnectBridge$* { *; }
