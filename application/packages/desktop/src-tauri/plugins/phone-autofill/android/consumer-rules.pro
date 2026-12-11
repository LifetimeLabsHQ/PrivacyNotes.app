# Keep Tauri plugin bridge, AutofillService, Credential Manager components,
# and Tink raw subtle crypto primitives intact under R8 minification.
-keep class app.privacynotes.phoneautofill.PhoneAutofillPlugin { *; }
-keep class app.privacynotes.phoneautofill.*Args { *; }
-keep class app.privacynotes.phoneautofill.PnAutofillService { *; }
-keep class app.privacynotes.phoneautofill.UnlockActivity { *; }
-keep class app.privacynotes.phoneautofill.SaveActivity { *; }
-keep class app.privacynotes.phoneautofill.PnCredentialProviderService { *; }
-keep class app.privacynotes.phoneautofill.PasskeyActivity { *; }
-keep class app.privacynotes.phoneautofill.CredentialExportActivity { *; }
# providerevents finds its Play services provider by class name from manifest
# metadata and builds it by reflection.
-keep class androidx.credentials.providerevents.** { *; }
-keep class com.google.crypto.tink.subtle.** { *; }
-keep class com.google.crypto.tink.aead.internal.** { *; }
