param(
  [string]$Python = "python",
  [string]$Node = "node"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$PythonCommand = Get-Command $Python -ErrorAction SilentlyContinue
$PythonCandidates = @()
if ($PythonCommand) {
  $PythonCandidates += $PythonCommand.Source
}
$PythonCandidates += Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
$ResolvedPython = $PythonCandidates |
  Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
  Select-Object -First 1
if (-not $ResolvedPython) {
  throw "Python was not found. Install Python or use the bundled Codex runtime."
}
$Python = $ResolvedPython

$NodeCommand = Get-Command $Node -ErrorAction SilentlyContinue
$NodeCandidates = @()
if ($NodeCommand) {
  $NodeCandidates += $NodeCommand.Source
}
$NodeCandidates += Join-Path $env:USERPROFILE ".cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
$ResolvedNode = $NodeCandidates |
  Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } |
  Select-Object -First 1
if (-not $ResolvedNode) {
  throw "Node.js was not found. Install Node.js or use the bundled Codex runtime."
}
$Node = $ResolvedNode

$PythonVersionText = (& $Python -c "import sys; print('.'.join(map(str, sys.version_info[:3])))").Trim()
if ($LASTEXITCODE -ne 0) {
  throw "Could not read the Python version from $Python."
}
$NodeVersionText = (& $Node --version).Trim().TrimStart("v")
if ($LASTEXITCODE -ne 0) {
  throw "Could not read the Node.js version from $Node."
}
$PythonVersion = [version]$PythonVersionText
$NodeVersion = [version]$NodeVersionText
if ($PythonVersion -lt [version]"3.12.0") {
  throw "Python 3.12 or newer is required; found $PythonVersionText at $Python."
}
if ($NodeVersion -lt [version]"22.0.0") {
  throw "Node.js 22 or newer is required; found $NodeVersionText at $Node."
}
Write-Host "Quality runtimes: Python $PythonVersionText; Node.js $NodeVersionText"

function Invoke-QualityStep {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name,
    [Parameter(Mandatory = $true)]
    [scriptblock]$Command
  )

  Write-Host "== $Name =="
  & $Command
  if ($LASTEXITCODE -ne 0) {
    throw "$Name failed with exit code $LASTEXITCODE."
  }
}

$PythonSources = @(
  "app_uninstall.py",
  "blender_github_share.py",
  "console_update.py",
  "console_developer_update.py",
  "console_repository_publish.py",
  "console_repository_lfs.py",
  "console_repository_bindings.py",
  "console_repository_activity.py",
  "tools/console-repository-edit-scope.py",
  "console_repository_versions.py",
  "console_repository_catalog_cache.py",
  "console_window_session.py",
  "console_instance.py",
  "console_window_launcher.py",
  "desktop_layout.py",
  "document_library.py",
  "dev_room.py",
  "developer_space.py",
  "console_ai_voice.py",
  "dev_room_http.py",
  "dev_room_media.py",
  "dev_room_sync.py",
  "unity_dev_room_documents.py",
  "tools/check-dev-room-migration-v2.py",
  "resource_library.py",
  "resource_catalogs.py",
  "resource_sources.py",
  "resource_preview.py",
  "resource_http.py",
  "image_manager.py",
  "image_manager_http.py",
  "image_manager_notion.py",
  "image_manager_watch.py",
  "tools/check-image-manager.py",
  "tools/check-image-manager-http.py",
  "tools/check-image-manager-notion.py",
  "tools/check-image-manager-watch.py",
  "workspace_plan.py",
  "phone_companion.py",
  "phone_device_store.py",
  "phone_discovery.py",
  "phone_connection_qr.py",
  "transfer_store.py",
  "workflow_service.py",
  "workflow_mobile_dialogue.py",
  "workflow_guide_reply.py",
  "workflow_guide_input.py",
  "workflow_mobile_handoff.py",
  "workflow_chat_relay.py",
  "workflow_chat_relay_images.py",
  "workflow_subscription.py",
  "workflow_subscription_stream.py",
  "workflow_subscription_delivery.py",
  "workflow_script_proposals.py",
  "workflow_native_work.py",
  "workflow_codex_work.py",
  "workflow_codex_files.py",
  "workflow_codex_work_service.py",
  "workflow_process.py",
  "workflow_http.py",
  "workflow_models.py",
  "workflow_transcription.py",
  "phone_offline.py",
  "device_library.py",
  "download_map.py",
  "external_app_launcher.py",
  "feedback_service.py",
  "reference_views.py",
  "world_console.py",
  "world_update.py",
  "tools/thread-cache-import.py",
  "tools/build-update-manifest.py",
  "tools/console-chat-relay-host.py",
  "tools/prepare-console-chat-relay.py",
  "tools/install-console-chat-relay.py",
  "tools/configure-console-chat-relay.py",
  "tools/check-chat-relay-package.py"
)

$PythonChecks = @(
  "tools/check-release-security.py",
  "tools/check-feedback.py",
  "tools/check-release-defaults.py",
  "tools/check-console-lifecycle.py",
  "tools/check-console-instance.py",
  "tools/check-console-window-launcher.py",
  "tools/check-console-update.py",
  "tools/check-console-developer-update.py",
  "tools/check-console-developer-update-http.py",
  "tools/check-console-repository-publish.py",
  "tools/check-console-repository-lfs.py",
  "tools/check-console-repository-active-snapshot.py",
  "tools/check-console-repository-git-diagnostics.py",
  "tools/check-console-repository-bindings.py",
  "tools/check-console-repository-activity.py",
  "tools/check-console-repository-activity-continuation.py",
  "tools/check-console-repository-activity-diagnostics.py",
  "tools/check-console-repository-publish-http.py",
  "tools/check-console-repository-progress.py",
  "tools/check-console-repository-catalog-cache.py",
  "tools/check-console-repository-versions.py",
  "tools/check-update-manifest.py",
  "tools/check-world-update.py",
  "tools/check-clean-uninstall.py",
  "tools/check-wallpaper-style.py",
  "tools/check-built-in-media-sync.py",
  "tools/check-blender-github-share.py",
  "tools/check-reference-views.py",
  "tools/check-download-map.py",
  "tools/check-desktop-layout.py",
  "tools/check-document-library.py",
  "tools/check-dev-room.py",
  "tools/check-dev-room-locales.py",
  "tools/check-dev-room-content-http.py",
  "tools/check-developer-space.py",
  "tools/check-dev-room-sync-v2.py",
  "tools/check-dev-room-protocol-v2.py",
  "tools/check-dev-room-unity-bridge-v2.py",
  "tools/check-randomrealm-music-order-sync.py",
  "tools/check-resource-library.py",
  "tools/check-resource-catalogs.py",
  "tools/check-resource-http.py",
  "tools/check-document-images.py",
  "tools/check-document-references.py",
  "tools/check-workspace-plan.py",
  "tools/check-phone-companion.py",
  "tools/check-phone-devices.py",
  "tools/check-phone-discovery.py",
  "tools/check-phone-connection-qr.py",
  "tools/check-transfer.py",
  "tools/check-incubator.py",
  "tools/check-incubator-refinement.py",
  "tools/check-conversations.py",
  "tools/check-thread-cache-import.py",
  "tools/check-workflow.py",
  "tools/check-workflow-read-performance.py",
  "tools/check-music-library-scan.py",
  "tools/check-package-runtime.py",
  "tools/check-workflow-subscription.py",
  "tools/check-workflow-codex-work.py",
  "tools/check-workflow-codex-files.py",
  "tools/check-workflow-codex-work-service.py",
  "tools/check-workflow-codex-work-http.py",
  "tools/check-workflow-subscription-stream.py",
  "tools/check-workflow-subscription-delivery.py",
  "tools/check-mobile-dialogue.py",
  "tools/check-send-receipt.py",
  "tools/check-mobile-dialogue-events.py",
  "tools/check-guide-reply.py",
  "tools/check-guide-input.py",
  "tools/check-mobile-dialogue-http.py",
  "tools/check-console-chat-relay.py",
  "tools/check-console-chat-relay-integration.py",
  "tools/check-console-chat-relay-preparation.py",
  "tools/check-console-chat-relay-installation.py",
  "tools/check-console-chat-relay-configuration.py",
  "tools/check-mobile-handoff.py",
  "tools/check-workflow-app-bridge.py",
  "tools/check-chat-capture.py",
  "tools/check-workflow-app-scripts.py",
  "tools/check-workflow-native-work.py",
  "tools/check-workflow-app-actions.py",
  "tools/check-workflow-transcription.py",
  "tools/check-workflow-process.py",
  "tools/check-workflow-http.py",
  "tools/check-workflow-desktop.py",
  "tools/check-workflow-models.py",
  "tools/check-phone-offline.py",
  "tools/test_device_library.py",
  "tools/check-external-app-launcher.py",
  "tools/check-http-boundary.py",
  "tools/check-runtime-state.py",
  "tools/check-lyrics-alignment-sidecar.py",
  "tools/check-lyrics-sentence-marks.py"
)

Push-Location $ProjectRoot
try {
  $RequiredFiles = @($PythonSources + $PythonChecks + @(
    "app.js",
    "dev-room-editor.js",
    "dev-room-translations.json",
    "tools/check-dev-room-editor.mjs",
    "tools/check-dev-room-translations.mjs",
    "tools/check-dev-room-language-ui.mjs",
    "tools/check-dev-room-content-ui.mjs",
    "unity/Editor/DevRoomConsoleBridge.cs",
    "unity/Editor/DevRoomConsoleBridge.contract.json",
    "tools/check-randomrealm-music-order-ui.mjs",
    "console-developer-update.js",
    "console-developer-update.css",
    "tools/check-console-developer-update-ui.mjs",
    "reader.html",
    "image-manager.html",
    "image-manager.js",
    "image-manager-i18n.js",
    "image-manager.css",
    "tools/check-image-manager-ui.mjs",
    "document-reader.js",
    "document-reader.css",
    "phone-pairing.js",
    "phone-offline-export.js",
    "phone/index.html",
    "phone/app.js",
    "phone/store.js",
    "phone/dialogue-local.js",
    "phone/styles.css",
    "phone/sw.js",
    "phone/connection-qr.js",
    "phone/vendor/jsQR.js",
    "phone/vendor/jsQR.LICENSE",
    "tools/check-connection-qr-ui.mjs",
    "phone/manifest.webmanifest",
    "tools/build-phone-static.py",
    "tools/check-phone-offline-ui.mjs",
    "mobile.html",
    "mobile.js",
    "mobile.css",
    "mobile-dialogue.js",
    "codex-work-panel.js",
    "codex-work-panel.css",
    "tools/check-codex-work-panel-ui.mjs",
    "subscription.html",
    "subscription.css",
    "subscription.js",
    "tools/check-subscription-ui.mjs",
    "mobile-handoff.js",
    "mobile-dialogue.css",
    "tools/check-mobile-dialogue-ui.mjs",
    "tools/check-mobile-handoff-ui.mjs",
    "tools/check-mobile-dialogue-local.mjs",
    "mobile.webmanifest",
    "tools/check-mobile-ui.mjs",
    "tools/check-work-navigation.mjs",
    "tools/check-document-reader.mjs",
    "tools/check-document-reader-page.mjs",
    "tools/check-document-images.mjs",
    "tools/check-document-inbox-ui.mjs",
    "tools/check-document-guide-ui.mjs",
    "tools/check-device-overview-ui.mjs",
    "tools/check-blender-documents-ui.mjs",
    "tools/check-workspace-plan-ui.mjs",
    "tools/check-workspace-plan-persistence-ui.mjs",
    "tools/check-build-version.ps1",
    "tools/check-console-ui.mjs",
    "tools/check-lyrics-sentence-editor.mjs",
    "lyrics-sentence-timeline.js",
    "tools/check-lyrics-sentence-timeline.mjs",
    "tools/check-lyrics-timeline-integration.mjs",
    "tools/check-resource-ui.mjs",
    "services/feedback-relay/src/index.js",
    "services/feedback-relay/test/feedback.test.js"
  ))
  foreach ($relativePath in $RequiredFiles) {
    if (-not (Test-Path -LiteralPath $relativePath -PathType Leaf)) {
      throw "Required quality-check input is missing: $relativePath"
    }
  }

  Invoke-QualityStep "Python syntax" { & $Python -m py_compile @PythonSources @PythonChecks }
  Invoke-QualityStep "Build version contracts" { & ".\tools\check-build-version.ps1" }
  foreach ($check in $PythonChecks) {
    Invoke-QualityStep $check { & $Python $check }
  }

  # Exercise the dedicated read-only migration runner against disposable sources.
  # CI never discovers or imports a user's real library/Unity workspace.
  $DevRoomMigrationSmoke = @'
import json, runpy
from dev_room import DevRoomService
fixtures = runpy.run_path('tools/check-dev-room-sync-v2.py')
migration = runpy.run_path('tools/check-dev-room-migration-v2.py')
case = fixtures['SyncChecks']('test_v1_media_migration_preserves_catalog_language_and_original_hash')
case.setUp()
try:
    case.test_v1_media_migration_preserves_catalog_language_and_original_hash()
    migration['rehearse'].__globals__['DevRoomService'] = lambda library: DevRoomService(library, case.dev.translations_path)
    result = migration['rehearse'](case.root, case.workspace)
    assert result['existingDocumentsPreserved'] == 2
    assert result['englishAvailableBefore'] == result['englishAvailableAfter'] == 2
    assert result['allOriginalSourceHashesPreserved'] and result['originalLibraryUnmodified']
    print(json.dumps(result, ensure_ascii=False))
finally:
    case.tearDown()
'@
  Invoke-QualityStep "Dev Room isolated read-only migration rehearsal" { & $Python -c $DevRoomMigrationSmoke }

  if ($env:OS -eq "Windows_NT") {
    Invoke-QualityStep "Windows PowerShell sampler compatibility" {
      & powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/Test-DeviceSnapshotCheckpoint.ps1
    }
  }

  Invoke-QualityStep "Application JavaScript syntax" { & $Node --check app.js }
  Invoke-QualityStep "Voice chat JavaScript syntax" { & $Node --check console-ai-voice.js }
  Invoke-QualityStep "Music card clicks and lyric language switching" { & $Node tools/check-music-card-interactions.mjs }
  Invoke-QualityStep "RandomRealm music order synchronization UI" { & $Node tools/check-randomrealm-music-order-ui.mjs }
  Invoke-QualityStep "Developer Update JavaScript syntax" { & $Node --check console-developer-update.js }
  Invoke-QualityStep "Developer Update UI behavior" { & $Node tools/check-console-developer-update-ui.mjs }
  Invoke-QualityStep "Repository publish UI syntax" { & $Node --check console-repository-publish.js }
  Invoke-QualityStep "Repository publish UI behavior" { & $Node tools/check-console-repository-publish-ui.mjs }
  Invoke-QualityStep "Foreground data and Builder polling performance" { & $Node tools/check-console-foreground-performance.mjs }
  Invoke-QualityStep "Desktop Console header control policy" { & $Node tools/check-console-header-controls.mjs }
  Invoke-QualityStep "Whole-line lyric playback and vocal rests" { & $Node tools/check-lyrics-playback-timing.mjs }
  Invoke-QualityStep "Manual sentence marking editor" { & $Node tools/check-lyrics-sentence-editor.mjs }
  Invoke-QualityStep "Sentence timeline JavaScript syntax" { & $Node --check lyrics-sentence-timeline.js }
  Invoke-QualityStep "Sentence timeline drafts, markers and zoom" { & $Node tools/check-lyrics-sentence-timeline.mjs }
  Invoke-QualityStep "Sentence timeline CAS and song isolation" { & $Node tools/check-lyrics-timeline-integration.mjs }
  Invoke-QualityStep "Dev Room text fields syntax" { & $Node --check dev-room-editor.js }
  Invoke-QualityStep "Dev Room text preservation and presentation" { & $Node tools/check-dev-room-editor.mjs }
  Invoke-QualityStep "Dev Room bilingual document coverage" { & $Node tools/check-dev-room-translations.mjs }
  Invoke-QualityStep "Dev Room language switching and draft isolation" { & $Node tools/check-dev-room-language-ui.mjs }
  Invoke-QualityStep "Dev Room fixed-slot image content and receipt UI" { & $Node tools/check-dev-room-content-ui.mjs }
  Invoke-QualityStep "Readable display copy and interpolation" { & $Node tools/check-readable-copy.mjs }
  Invoke-QualityStep "Phone pairing JavaScript syntax" { & $Node --check phone-pairing.js }
  Invoke-QualityStep "Offline phone export JavaScript syntax" { & $Node --check phone-offline-export.js }
  Invoke-QualityStep "Offline phone JavaScript syntax" { & $Node --check phone/app.js }
  Invoke-QualityStep "Offline phone local storage syntax" { & $Node --check phone/store.js }
  Invoke-QualityStep "Mobile dialogue local storage syntax" { & $Node --check phone/dialogue-local.js }
  Invoke-QualityStep "Mobile dialogue local persistence" { & $Node tools/check-mobile-dialogue-local.mjs }
  Invoke-QualityStep "Offline phone service worker syntax" { & $Node --check phone/sw.js }
  Invoke-QualityStep "Phone QR scanner syntax" { & $Node --check phone/connection-qr.js }
  Invoke-QualityStep "Phone QR scanner behavior" { & $Node tools/check-connection-qr-ui.mjs }
  Invoke-QualityStep "Offline phone UI" { & $Node tools/check-phone-offline-ui.mjs }
  Invoke-QualityStep "Mobile JavaScript syntax" { & $Node --check mobile.js }
  Invoke-QualityStep "Mobile dialogue syntax" { & $Node --check mobile-dialogue.js }
  Invoke-QualityStep "ChatGPT subscription connection syntax" { & $Node --check subscription.js }
  Invoke-QualityStep "ChatGPT subscription connection behavior" { & $Node tools/check-subscription-ui.mjs }
  Invoke-QualityStep "Mobile dialogue behavior" { & $Node tools/check-mobile-dialogue-ui.mjs }
  Invoke-QualityStep "Optional ordinary Chat relay protocol and permissions" { & $Node extensions/console-chat-relay/tests/check-relay.mjs }
  Invoke-QualityStep "Mobile idea handoff syntax" { & $Node --check mobile-handoff.js }
  Invoke-QualityStep "Mobile idea handoff behavior" { & $Node tools/check-mobile-handoff-ui.mjs }
  Invoke-QualityStep "Mobile companion UI" { & $Node tools/check-mobile-ui.mjs }
  Invoke-QualityStep "Work view navigation and activation" { & $Node tools/check-work-navigation.mjs }
  Invoke-QualityStep "Transfer JavaScript syntax" { & $Node --check transfer-panel.js }
  Invoke-QualityStep "Task incubator JavaScript syntax" { & $Node --check incubator-panel.js }
  Invoke-QualityStep "Conversation browser syntax" { & $Node --check conversations-panel.js }
  Invoke-QualityStep "Resource library JavaScript syntax" { & $Node --check resources.js }
  Invoke-QualityStep "Resource library UI behavior" { & $Node tools/check-resource-ui.mjs }
  Invoke-QualityStep "Image manager imports and replacement recovery" { & $Python tools/check-image-manager.py }
  Invoke-QualityStep "Image manager local folder discovery" { & $Python tools/check-image-manager-watch.py }
  Invoke-QualityStep "Image manager JavaScript syntax" { & $Node --check image-manager.js }
  Invoke-QualityStep "Image manager language JavaScript syntax" { & $Node --check image-manager-i18n.js }
  Invoke-QualityStep "Image manager synchronization and review UI" { & $Node tools/check-image-manager-ui.mjs }
  Invoke-QualityStep "Image manager desktop HTTP boundaries" { & $Python tools/check-image-manager-http.py }
  Invoke-QualityStep "Image manager Notion original synchronization" { & $Python tools/check-image-manager-notion.py }
  Invoke-QualityStep "Conversation browser UI" { & $Node tools/check-conversations-ui.mjs }
  Invoke-QualityStep "Task incubator UI" { & $Node tools/check-incubator-ui.mjs }
  Invoke-QualityStep "Workflow JavaScript syntax" { & $Node --check workflow-panel.js }
  Invoke-QualityStep "Codex Work JavaScript syntax" { & $Node --check codex-work-panel.js }
  Invoke-QualityStep "Codex Work UI" { & $Node tools/check-codex-work-panel-ui.mjs }
  Invoke-QualityStep "Workflow UI" { & $Node tools/check-workflow-ui.mjs }
  Invoke-QualityStep "Bidirectional transfer UI" { & $Node tools/check-transfer-ui.mjs }
  Invoke-QualityStep "Document reader JavaScript syntax" { & $Node --check document-reader.js }
  Invoke-QualityStep "Document reader opening" { & $Node tools/check-document-reader.mjs }
  Invoke-QualityStep "Document reader page behavior" { & $Node tools/check-document-reader-page.mjs }
  Invoke-QualityStep "Local document images and reader boundaries" { & $Node tools/check-document-images.mjs }
  Invoke-QualityStep "Document inbox categories and archive actions" { & $Node tools/check-document-inbox-ui.mjs }
  Invoke-QualityStep "Document library entry and curated highlights" { & $Node tools/check-document-guide-ui.mjs }
  Invoke-QualityStep "Device overview hardware and memory" { & $Node tools/check-device-overview-ui.mjs }
  Invoke-QualityStep "Blender document references and language pairing" { & $Node tools/check-blender-documents-ui.mjs }
  Invoke-QualityStep "Personal workspace plan migration" { & $Node tools/check-workspace-plan-ui.mjs }
  Invoke-QualityStep "Workspace plan persistence and phone source state" { & $Node tools/check-workspace-plan-persistence-ui.mjs }
  Invoke-QualityStep "UI regression script syntax" { & $Node --check tools/check-console-ui.mjs }
  Invoke-QualityStep "UI static contracts" { & $Node tools/check-console-ui.mjs --static-only }
  Invoke-QualityStep "Relaunch UI state" { & $Node tools/check-console-relaunch-ui.mjs }
  Invoke-QualityStep "Console preference storage resilience" { & $Node tools/check-console-preferences.mjs }
  Invoke-QualityStep "Transfer schema cache and wallpaper storage" { & $Python tools/check-backend-storage.py }
  Invoke-QualityStep "Feedback Worker syntax" { & $Node --check services/feedback-relay/src/index.js }
  Invoke-QualityStep "Feedback Worker tests" { & $Node --test services/feedback-relay/test/feedback.test.js }
} finally {
  Pop-Location
}

Write-Host "PASS shared lightweight project quality checks"
