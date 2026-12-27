; tauri.windows.conf.json disables Tauri's APP_ASSOCIATE, which changes
; extension defaults on install and restores stale defaults on uninstall.
; Register candidates only. The user chooses the handler in Windows Settings.

!macro PN_PROGID PROGID TYPENAME
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${TYPENAME}"
  ; Explorer shows this on every associated document. The executable's icon
  ; would reveal the app even with a discreet launcher.
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "$SYSDIR\shell32.dll,0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open" "" "Open with ${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro PN_ASSOCIATION EXT PROGID
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}" ""
  WriteRegStr SHCTX "Software\${PRODUCTNAME}\Capabilities\FileAssociations" "${EXT}" "${PROGID}"
!macroend

!macro PN_REMOVE EXT PROGID
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "${PROGID}"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}\OpenWithProgids"
  DeleteRegKey /ifempty SHCTX "Software\Classes\${EXT}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro PN_PROGID "PrivacyNotes.Markdown" "Markdown document"
  !insertmacro PN_PROGID "PrivacyNotes.Text" "Plain text document"
  !insertmacro PN_PROGID "PrivacyNotes.PDF" "PDF document"
  !insertmacro PN_PROGID "PrivacyNotes.DOCX" "Word document"
  !insertmacro PN_PROGID "PrivacyNotes.ODT" "OpenDocument text"
  !insertmacro PN_PROGID "PrivacyNotes.RTF" "Rich text document"
  !insertmacro PN_PROGID "PrivacyNotes.EML" "Email message"
  !insertmacro PN_PROGID "PrivacyNotes.CSV" "Comma-separated values"
  !insertmacro PN_PROGID "PrivacyNotes.TSV" "Tab-separated values"
  !insertmacro PN_PROGID "PrivacyNotes.LOG" "Log file"
  !insertmacro PN_PROGID "PrivacyNotes.JSON" "JSON document"
  !insertmacro PN_PROGID "PrivacyNotes.YAML" "YAML document"
  !insertmacro PN_PROGID "PrivacyNotes.XML" "XML document"
  !insertmacro PN_PROGID "PrivacyNotes.EXCALIDRAW" "Excalidraw drawing"
  !insertmacro PN_PROGID "PrivacyNotes.CANVAS" "JSON Canvas document"
  !insertmacro PN_PROGID "PrivacyNotes.ICS" "Calendar file"
  !insertmacro PN_PROGID "PrivacyNotes.VCF" "Contact card"
  !insertmacro PN_PROGID "PrivacyNotes.PNBACKUP" "PrivacyNotes backup"
  !insertmacro PN_PROGID "PrivacyNotes.PNBACKUPZ" "PrivacyNotes compressed backup"

  !insertmacro PN_ASSOCIATION ".md" "PrivacyNotes.Markdown"
  !insertmacro PN_ASSOCIATION ".markdown" "PrivacyNotes.Markdown"
  !insertmacro PN_ASSOCIATION ".mdown" "PrivacyNotes.Markdown"
  !insertmacro PN_ASSOCIATION ".mkd" "PrivacyNotes.Markdown"
  !insertmacro PN_ASSOCIATION ".txt" "PrivacyNotes.Text"
  !insertmacro PN_ASSOCIATION ".pdf" "PrivacyNotes.PDF"
  !insertmacro PN_ASSOCIATION ".docx" "PrivacyNotes.DOCX"
  !insertmacro PN_ASSOCIATION ".odt" "PrivacyNotes.ODT"
  !insertmacro PN_ASSOCIATION ".rtf" "PrivacyNotes.RTF"
  !insertmacro PN_ASSOCIATION ".eml" "PrivacyNotes.EML"
  !insertmacro PN_ASSOCIATION ".csv" "PrivacyNotes.CSV"
  !insertmacro PN_ASSOCIATION ".tsv" "PrivacyNotes.TSV"
  !insertmacro PN_ASSOCIATION ".log" "PrivacyNotes.LOG"
  !insertmacro PN_ASSOCIATION ".json" "PrivacyNotes.JSON"
  !insertmacro PN_ASSOCIATION ".yaml" "PrivacyNotes.YAML"
  !insertmacro PN_ASSOCIATION ".yml" "PrivacyNotes.YAML"
  !insertmacro PN_ASSOCIATION ".xml" "PrivacyNotes.XML"
  !insertmacro PN_ASSOCIATION ".excalidraw" "PrivacyNotes.EXCALIDRAW"
  !insertmacro PN_ASSOCIATION ".canvas" "PrivacyNotes.CANVAS"
  !insertmacro PN_ASSOCIATION ".ics" "PrivacyNotes.ICS"
  !insertmacro PN_ASSOCIATION ".vcf" "PrivacyNotes.VCF"
  !insertmacro PN_ASSOCIATION ".pnbackup" "PrivacyNotes.PNBACKUP"
  !insertmacro PN_ASSOCIATION ".pnbackupz" "PrivacyNotes.PNBACKUPZ"

  ; RegisteredApplications is the target of DEFAULT_APPS_URI in file_assoc.rs.
  WriteRegStr SHCTX "Software\${PRODUCTNAME}\Capabilities" "ApplicationName" "${PRODUCTNAME}"
  WriteRegStr SHCTX "Software\${PRODUCTNAME}\Capabilities" "ApplicationDescription" "End-to-end encrypted notes, with a Markdown editor and PDF viewer for your own files."
  WriteRegStr SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}" "Software\${PRODUCTNAME}\Capabilities"
  !insertmacro UPDATEFILEASSOC
!macroend

; PREUNINSTALL runs before the user can still cancel the uninstall.
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.Markdown"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.Text"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.PDF"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.DOCX"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.ODT"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.RTF"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.EML"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.CSV"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.TSV"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.LOG"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.JSON"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.YAML"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.XML"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.EXCALIDRAW"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.CANVAS"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.ICS"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.VCF"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.PNBACKUP"
  DeleteRegKey SHCTX "Software\Classes\PrivacyNotes.PNBACKUPZ"
  !insertmacro PN_REMOVE ".md" "PrivacyNotes.Markdown"
  !insertmacro PN_REMOVE ".markdown" "PrivacyNotes.Markdown"
  !insertmacro PN_REMOVE ".mdown" "PrivacyNotes.Markdown"
  !insertmacro PN_REMOVE ".mkd" "PrivacyNotes.Markdown"
  !insertmacro PN_REMOVE ".txt" "PrivacyNotes.Text"
  !insertmacro PN_REMOVE ".pdf" "PrivacyNotes.PDF"
  !insertmacro PN_REMOVE ".docx" "PrivacyNotes.DOCX"
  !insertmacro PN_REMOVE ".odt" "PrivacyNotes.ODT"
  !insertmacro PN_REMOVE ".rtf" "PrivacyNotes.RTF"
  !insertmacro PN_REMOVE ".eml" "PrivacyNotes.EML"
  !insertmacro PN_REMOVE ".csv" "PrivacyNotes.CSV"
  !insertmacro PN_REMOVE ".tsv" "PrivacyNotes.TSV"
  !insertmacro PN_REMOVE ".log" "PrivacyNotes.LOG"
  !insertmacro PN_REMOVE ".json" "PrivacyNotes.JSON"
  !insertmacro PN_REMOVE ".yaml" "PrivacyNotes.YAML"
  !insertmacro PN_REMOVE ".yml" "PrivacyNotes.YAML"
  !insertmacro PN_REMOVE ".xml" "PrivacyNotes.XML"
  !insertmacro PN_REMOVE ".excalidraw" "PrivacyNotes.EXCALIDRAW"
  !insertmacro PN_REMOVE ".canvas" "PrivacyNotes.CANVAS"
  !insertmacro PN_REMOVE ".ics" "PrivacyNotes.ICS"
  !insertmacro PN_REMOVE ".vcf" "PrivacyNotes.VCF"
  !insertmacro PN_REMOVE ".pnbackup" "PrivacyNotes.PNBACKUP"
  !insertmacro PN_REMOVE ".pnbackupz" "PrivacyNotes.PNBACKUPZ"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "${PRODUCTNAME}"
  DeleteRegKey SHCTX "Software\${PRODUCTNAME}\Capabilities"
  DeleteRegKey /ifempty SHCTX "Software\${PRODUCTNAME}"
  !insertmacro UPDATEFILEASSOC
!macroend
