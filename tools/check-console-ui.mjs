#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDir, "..");
const commandArguments = process.argv.slice(2);
const baseUrl = new URL(
  commandArguments.find(argument => !argument.startsWith("--")) || "http://127.0.0.1:8898/"
);
const transitionOnly = commandArguments.includes("--transition-only");
const staticOnly = commandArguments.includes("--static-only");
const delay = milliseconds => new Promise(resolveDelay => setTimeout(resolveDelay, milliseconds));
const allowEmptyMedia = process.env.CONSOLE_UI_ALLOW_EMPTY_MEDIA === "true";
const allowAvailableUpdates = process.env.CONSOLE_UI_ALLOW_AVAILABLE_UPDATES === "true";
const allowCloudProjects = process.env.CONSOLE_UI_ALLOW_CLOUD_PROJECTS === "true";
const releaseDefaults = JSON.parse(readFileSync(join(projectRoot, "release-defaults.json"), "utf8"));
let expectedAppVersion = "";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function terminateBrowserTree(browser) {
  if (process.platform === "win32" && browser.pid) {
    const result = spawnSync(
      "taskkill.exe",
      ["/PID", String(browser.pid), "/T", "/F"],
      { stdio: "ignore", windowsHide: true }
    );
    if (!result.error && result.status === 0) return;
  }
  if (browser.exitCode === null) browser.kill("SIGKILL");
}

function staticChecks() {
  const htmlFiles = ["index.html", "music.html", "workspace.html"];
  const versions = new Set();
  for (const name of htmlFiles) {
    const source = readFileSync(join(projectRoot, name), "utf8");
    const cssVersion = source.match(/styles\.css\?v=([^"']+)/)?.[1];
    const appVersion = source.match(/app\.js\?v=([^"']+)/)?.[1];
    assert(cssVersion, `${name} is missing the stylesheet cache version`);
    assert(appVersion, `${name} is missing the app cache version`);
    assert(cssVersion === appVersion, `${name} uses different CSS and JS cache versions`);
    assert(source.includes('<script src="/api/release-defaults.js"></script>'), `${name} does not load release defaults`);
    versions.add(cssVersion);
  }
  assert(versions.size === 1, "HTML entry points do not share one cache version");

  const appSource = readFileSync(join(projectRoot, "app.js"), "utf8");
  new Function(appSource);
  assert(
    !appSource.includes("\u00c2\u00b7")
      && !appSource.includes("\u00c3\u00d7")
      && !appSource.includes("\u00e2\u2122\u00ab")
      && !appSource.includes("\u00e2\u2013\u00b6")
      && !appSource.includes("\u00e2\u20ac\u0153"),
    "known UTF-8 mojibake remains in the UI source"
  );
  assert(
    appSource.includes("function repairLegacyUiText(value)")
      && appSource.includes('return repairLegacyUiText(typeof value === "function" ? value(...args) : value);'),
    "legacy Chinese UI text repair is missing"
  );
  const loudnessProfile = JSON.parse(readFileSync(join(projectRoot, "music-loudness.json"), "utf8"));
  assert(Object.keys(loudnessProfile.tracks || {}).length === 16, "music loudness profile must cover all 16 tracks");
  assert(loudnessProfile.referenceTrack === "Luminescence", "Luminescence must remain the loudness reference");
  assert(loudnessProfile.tracks?.Luminescence?.gainDb === 0, "reference track must not receive calibration gain");
  assert(
    appSource.includes("playTrack(item, { restartIfCurrent: true })"),
    "track cards do not request replay for the current song"
  );
  const trackCardStart = appSource.indexOf("function createTrackCard");
  const trackCardEnd = appSource.indexOf("\nfunction ", trackCardStart + 1);
  const trackCardSource = appSource.slice(trackCardStart, trackCardEnd);
  assert(trackCardStart >= 0 && trackCardEnd > trackCardStart, "track card function is missing");
  assert(!trackCardSource.includes('"dblclick"'), "track cards still have a duplicate double-click handler");
  assert(existsSync(join(projectRoot, "blender_github_share.py")), "Blender GitHub Share backend is missing");
  assert(existsSync(join(projectRoot, "reference_views.py")), "Reference View Set backend is missing");
  const coopCatalog = JSON.parse(readFileSync(join(projectRoot, "github-coop.json"), "utf8"));
  assert(
    coopCatalog.repositories?.length === 1
      && coopCatalog.repositories[0]?.name === "Blender Projects"
      && coopCatalog.repositories[0]?.repositoryUrl === "https://github.com/tx74666/Blender-projects.git",
    "GitHub Coop catalog must contain only the unified Blender Projects repository"
  );
  assert(existsSync(join(projectRoot, "console_update.py")), "console updater backend is missing");
  assert(existsSync(join(projectRoot, "world_update.py")), "Codex World updater backend is missing");
  assert(existsSync(join(projectRoot, "app_uninstall.py")), "clean uninstall backend is missing");
  assert(existsSync(join(projectRoot, "tools", "apply_update.py")), "portable update helper is missing");
  assert(existsSync(join(projectRoot, "desktop_layout.py")), "desktop layout backend is missing");
  assert(existsSync(join(projectRoot, "feedback_service.py")), "feedback backend is missing");
  assert(existsSync(join(projectRoot, "console_window_session.py")), "window lifecycle backend is missing");
  assert(existsSync(join(projectRoot, "services", "feedback-relay", "src", "index.js")), "feedback relay is missing");
  assert(existsSync(join(projectRoot, "tools", "DesktopLayout.ps1")), "generic desktop layout helper is missing");
  const localUiRunner = readFileSync(join(projectRoot, "tools", "check-console-ui-local.ps1"), "utf8");
  assert(
    /\$env:CODEX_CONTROL_DESKTOP_LAYOUT_DATA_DIR\s*=\s*\$desktopLayoutData/.test(localUiRunner)
      && /\$env:CODEX_CONTROL_DESKTOP_LAYOUT_CURRENT\s*=\s*\$desktopLayoutCurrent/.test(localUiRunner)
      && /\$env:CODEX_CONTROL_DESKTOP_LAYOUT_SCRIPT\s*=\s*\$desktopLayoutHelper/.test(localUiRunner)
      && /\$env:CODEX_CONTROL_DESKTOP_LAYOUT_STARTUP_FILE\s*=\s*\$desktopLayoutStartup/.test(localUiRunner)
      && localUiRunner.includes("The isolated UI test helper only supports read-only desktop capture."),
    "Local browser checks can reach the real desktop-layout data or restore helper"
  );
  const manifest = JSON.parse(readFileSync(join(projectRoot, "app-manifest.json"), "utf8"));
  assert(/^\d+\.\d+\.\d+$/.test(manifest.version), `unexpected app version: ${manifest.version}`);
  assert(appSource.includes(`const consoleUiVersion = "${manifest.version}";`), "UI version differs from the packaged application");
  expectedAppVersion = manifest.version;
  assert(manifest.repository === "tx74666/CodexControlConsole", "update repository is not configured");
  const consoleHtml = readFileSync(join(projectRoot, "index.html"), "utf8");
  for (const id of ["referenceViewDisplaySize", "referenceViewDistance", "referenceViewOpacity"]) {
    assert(
      new RegExp(`id="${id}"[^>]+step="any"`).test(consoleHtml),
      `${id} must preserve arbitrary manifest precision`
    );
  }
  assert(
    /id="updateProductConsole"[^>]+href="https:\/\/github\.com\/tx74666\/CodexControlConsole\/releases\/latest"/.test(consoleHtml),
    "Codex Console download card is not linked to GitHub Releases"
  );
  assert(
    /id="updateProductWorld"[^>]+href="https:\/\/github\.com\/tx74666\/CodexWorldConsole\/releases\/latest"/.test(consoleHtml),
    "Codex World download card is not linked to GitHub Releases"
  );
  assert(!/id="feedbackTop"/.test(consoleHtml), "feedback must stay inside the collaboration view");
  assert(/id="consoleUninstall"/.test(consoleHtml), "product uninstall control is missing");
  assert(/id="builtinMediaMusicSync"/.test(consoleHtml), "built-in music sync control is missing");
  assert(/id="builtinMediaWallpapersSync"/.test(consoleHtml), "built-in wallpaper sync control is missing");
  const collaborationControls = [
    ["githubDownloadsCollapse", "githubDownloadsBody"],
    ["downloadMapCollapse", "downloadMapBody"],
    ["blenderHubCollapse", "blenderHubBody"],
    ["blenderGithubToggle", "blenderGithubBody"],
    ["feedbackPanelCollapse", "feedbackPanelBody"]
  ];
  assert(
    collaborationControls.every(([control, body]) => (
      new RegExp(`<button[^>]+id="${control}"[^>]+data-collaboration-collapse[^>]+aria-controls="${body}"`).test(consoleHtml)
        && new RegExp(`id="${body}"[^>]+collaboration-panel-body`).test(consoleHtml)
    )),
    "Collaboration panels must expose real buttons with controlled bodies"
  );
  const programmaticFileInputs = [
    "wallpaperFileInput",
    "musicFileInput",
    "musicCookieFileInput",
    "workzoneFileInput",
    "randomRealmTextureFileInput",
    "steamworkGameContentFileInput",
    "steamworkPublishToolFileInput",
    "desktopLayoutFileInput"
  ];
  assert(
    programmaticFileInputs.every(id => new RegExp(`id="${id}"[^>]+hidden`).test(consoleHtml)),
    "Programmatic Console file inputs must not remain in the keyboard tab order"
  );
  assert(
    ["steamworkAssetFileInput", "steamworkAssetList", "steamworkAssetRoot", "steamworkAssetSummary", "imageManagerOpen"]
      .every(id => !new RegExp(`id="${id}"`).test(consoleHtml))
      && !/class="[^"]*\bsteamwork-assets\b/.test(consoleHtml)
      && !/Steam asset checklist|ASSET LOG/.test(consoleHtml),
    "Retired Steamwork Asset Log controls and duplicate Image entries must not return"
  );
  const musicHtml = readFileSync(join(projectRoot, "music.html"), "utf8");
  assert(
    ["musicFileInput", "musicCookieFileInput"].every(id => new RegExp(`id="${id}"[^>]+hidden`).test(musicHtml)),
    "Programmatic Music file inputs must not remain in the keyboard tab order"
  );
  const workspaceHtml = readFileSync(join(projectRoot, "workspace.html"), "utf8");
  assert(
    ["workspaceTodoInput", "feedbackDescription", "feedbackAdminEndpoint", "feedbackAdminToken"]
      .every(id => id === "workspaceTodoInput"
        ? new RegExp(`id="${id}"[^>]+data-i18n-aria=`).test(consoleHtml)
          && new RegExp(`id="${id}"[^>]+data-i18n-aria=`).test(workspaceHtml)
        : new RegExp(`id="${id}"[^>]+data-i18n-aria=`).test(consoleHtml)),
    "Text-entry controls are missing stable accessible names"
  );
  assert(
    appSource.includes("function desktopLayoutHistoryRetryDelay(")
      && appSource.includes("function scheduleDesktopLayoutHistoryRetry()")
      && appSource.includes("desktopLayoutHistoryRetryMaxMs")
      && appSource.includes("if (!refreshSucceeded || desktopLayoutState?.history?.due)"),
    "Desktop layout history refresh does not use bounded retry backoff"
  );
  assert(
    appSource.includes("if (desktopLayoutState.rolledBack)")
      && appSource.includes('rollback.healthy ? "desktopLayoutRolledBack" : "desktopLayoutRollbackUnhealthy"')
      && appSource.includes('desktopLayoutNoticeTone = rollback.healthy ? "warning" : "danger"'),
    "Desktop restore rollback status is not surfaced"
  );
  assert(
    appSource.includes("const requestedPlanId = els.desktopLayoutPlan.value;")
      && appSource.includes("planId: requestedPlanId"),
    "Desktop layout selection can be reset to the previous plan before it is submitted"
  );
  assert(
    appSource.includes("const desktopLayoutRestoreTimeoutMs = 11 * 60_000;")
      && appSource.includes("{ timeoutMs: desktopLayoutRestoreTimeoutMs }")
      && appSource.includes("desktopLayoutSavedHistoryWarning")
      && appSource.includes("desktopLayoutState.historyWarning"),
    "Desktop layout long-running restore or degraded-save feedback is not protected"
  );
  const ensureModuleDataStart = appSource.indexOf("function ensureModuleDataLoaded(");
  const ensureModuleDataEnd = appSource.indexOf("\nfunction ", ensureModuleDataStart + 1);
  const ensureModuleDataSource = appSource.slice(ensureModuleDataStart, ensureModuleDataEnd);
  const consoleWorkspaceStart = appSource.indexOf("function setConsoleWorkspaceView(");
  const consoleWorkspaceEnd = appSource.indexOf("\nfunction ", consoleWorkspaceStart + 1);
  const consoleWorkspaceSource = appSource.slice(consoleWorkspaceStart, consoleWorkspaceEnd);
  const startupStart = appSource.lastIndexOf("\napplyConsoleEdition(consoleEdition, { activate: false, forceRender: true });");
  const startupSource = appSource.slice(startupStart);
  assert(
    ensureModuleDataStart >= 0
      && ensureModuleDataSource.indexOf("loadedModuleData.add(moduleId)") < ensureModuleDataSource.indexOf(".catch(() => {})")
      && ensureModuleDataSource.indexOf("loadedModuleData.add(moduleId)") > ensureModuleDataSource.indexOf(".then(succeeded =>")
      && ensureModuleDataSource.includes("if (succeeded !== false) loadedModuleData.add(moduleId);")
      && appSource.includes("function loadActiveConsoleWorkspaceViewData(")
      && consoleWorkspaceSource.includes('runtimeActivityReady && isModuleForeground("workspace")')
      && appSource.includes("function scheduleProductUpdateStatusCheck(options = {})")
      && appSource.includes('window.requestIdleCallback(run, { timeout: 1200 })')
      && startupStart >= 0
      && startupSource.includes("scheduleProductUpdateStatusCheck();")
      && !startupSource.includes("loadDesktopLayout({ quiet: true });")
      && !startupSource.includes("loadBuiltinMedia({ quiet: true });")
      && !startupSource.includes("loadFeedbackConfig({ quiet: true });"),
    "Workspace data still bypasses foreground lazy loading or failed loads cannot retry"
  );
  const texturePreviewStart = appSource.indexOf("function renderRandomRealmTexturePreview(");
  const texturePreviewEnd = appSource.indexOf("\nfunction ", texturePreviewStart + 1);
  const texturePreviewSource = appSource.slice(texturePreviewStart, texturePreviewEnd);
  assert(
    texturePreviewStart >= 0
      && !appSource.includes("preloadRandomRealmTextureDragFile")
      && appSource.includes("const randomRealmTextureDragCacheMaxEntries = 8;")
      && appSource.includes("const randomRealmTextureDragCacheMaxBytes = 64 * 1024 * 1024;")
      && appSource.includes("const controller = new AbortController();")
      && appSource.includes("function clearRandomRealmTextureDragFileCache()")
      && texturePreviewSource.includes("imageEl.src = randomRealmTexturePreviewUrl(path);")
      && texturePreviewSource.includes("imageEl.onpointerenter = () =>")
      && texturePreviewSource.includes("imageEl.onfocus = () =>")
      && texturePreviewSource.includes("imageEl.ondragstart = event => {")
      && !texturePreviewSource.includes("imageEl.tabIndex")
      && !/^\s*prepareRandomRealmTextureDragFile\(texture\);/m.test(texturePreviewSource)
      && appSource.includes('event.dataTransfer.setData("text/plain", path);'),
    "Texture drag files are not demand-loaded through a bounded abortable cache"
  );
  assert(
    appSource.includes("const randomRealmLiveSelectionSuccessDelayMs = 1600;")
      && appSource.includes("const randomRealmLiveSelectionFailureDelaysMs = [5000, 10000, 30000];")
      && appSource.includes("function randomRealmLiveSelectionPollDelay(succeeded)")
      && appSource.includes("randomRealmLiveSelectionPollDelay(succeeded)")
      && /if \(options\.immediate\) \{\r?\n\s+stopRandomRealmLiveSelectionPolling\(\);/.test(appSource),
    "Blender live selection polling does not back off or reset on foreground entry"
  );
  assert(
    consoleHtml.includes('id="consoleCollaborationView"')
      && consoleHtml.includes('id="collaborationFeedbackView"')
      && consoleHtml.includes('id="collaborationDownloadsView"')
      && !consoleHtml.includes('id="collaborationFeedbackTab"')
      && !consoleHtml.includes('id="collaborationDownloadsTab"')
      && !consoleHtml.includes('id="consoleDownloadsTab"')
      && !consoleHtml.includes('id="consoleDownloadsView"')
      && [...consoleHtml.matchAll(/data-console-view-target="([^"]+)"/g)].map(m => m[1]).join(",") === "work,document"
      && consoleHtml.includes('id="phoneCompanionOpen"')
      && consoleHtml.includes('id="consoleManagementOpen"')
      && !consoleHtml.includes('data-console-view="collaboration"')
      && !consoleHtml.includes('class="blender-hub-card')
      && [...consoleHtml.matchAll(/data-blender-view-jump="([^"]+)"/g)].map(m => m[1]).join(",") === "builder,character"
      && consoleHtml.includes('data-module-panel="chatgpt"')
      && !consoleHtml.includes('id="consoleAiTab"')
      && consoleHtml.includes('id="consoleWorkTab"')
      && consoleHtml.includes('id="desktopWorkflowPanel"')
      && consoleHtml.includes('src="workflow-panel.js?')
      && !consoleHtml.includes('id="consoleTransferTab"')
      && !consoleHtml.includes('id="desktopTransferPanel"')
      && !consoleHtml.includes('src="transfer-panel.js?')
      && appSource.includes("bindConsoleWorkPanels();")
      && consoleHtml.includes('id="consoleDocumentView"')
      && consoleHtml.includes('id="documentCollect"')
      && consoleHtml.indexOf('id="consoleWorkTab"') < consoleHtml.indexOf('id="consoleDocumentTab"')
      && consoleHtml.includes('id="desktopIncubatorPanel"')
      && !consoleHtml.includes('data-collaboration-view-target=')
      && !consoleHtml.includes('data-collaboration-view=')
      && !appSource.includes("setCollaborationWorkspaceView")
      && consoleHtml.includes('id="downloadMapPlugin"')
      && consoleHtml.includes('id="blenderHubPanel"')
      && consoleHtml.includes('id="blenderGithubSharePanel"')
      && ["githubDownloadsPanel", "downloadMapPanel", "blenderHubPanel", "blenderGithubSharePanel", "feedbackPanel"]
        .every(id => new RegExp(`id="${id}"[^>]+collaboration-collapsible`).test(consoleHtml))
      && appSource.includes("function bindCollaborationPanelCollapse()")
      && appSource.includes("function setFeedbackWorkspaceView(value)")
      && consoleHtml.includes('id="feedbackViewSelect"')
      && consoleHtml.includes('id="feedbackReviewPanel" class="feedback-review-view feedback-mode-view"')
      && consoleHtml.indexOf('<option value="report"') < consoleHtml.indexOf('<option value="received"')
      && !/<div class="section-label"[^>]*>Blender<\/div>\s*<h2 id="(?:downloadMapTitle|blenderHubTitle)"/.test(consoleHtml)
      && consoleHtml.includes('<option value="character-designer">Character Designer</option>')
      && consoleHtml.includes('<option value="rr-helper">RR Helper</option>')
      && consoleHtml.indexOf('id="consoleCollaborationView"') < consoleHtml.indexOf('id="collaborationDownloadsView"')
      && consoleHtml.indexOf('id="collaborationDownloadsView"') < consoleHtml.indexOf('id="blenderHubPanel"')
      && consoleHtml.indexOf('id="blenderHubPanel"') < consoleHtml.indexOf('id="blenderGithubSharePanel"')
      && consoleHtml.indexOf('id="blenderGithubSharePanel"') < consoleHtml.indexOf('id="collaborationFeedbackView"'),
    "Console settings or shortcuts are missing"
  );
  assert(
    consoleHtml.includes('id="documentUnreadBadge"')
      && consoleHtml.indexOf('id="consoleWorkTab"') < consoleHtml.indexOf('id="consoleDocumentTab"')
      && !consoleHtml.includes('id="consoleCollaborationTab"')
      && consoleHtml.indexOf('class="candidate-strip workspace-todos"') < consoleHtml.indexOf('class="panel desktop-layout-panel')
      && consoleHtml.includes('id="documentInboxTabs"')
      && consoleHtml.includes('id="documentInboxTabLater"')
      && consoleHtml.includes('id="documentInboxTabArchive"')
      && consoleHtml.includes('id="documentInboxClearAll"')
      && consoleHtml.includes('id="documentInboxUndo"')
      && !consoleHtml.includes('id="documentInboxHistory"')
      && /<details[^>]+desktop-layout-panel[^>]*>/.test(consoleHtml)
      && /<details[^>]+builtin-media-panel[^>]*>/.test(consoleHtml)
      && !/<details[^>]+(?:desktop-layout-panel|builtin-media-panel)[^>]+\bopen\b/.test(consoleHtml)
      && consoleHtml.indexOf('id="documentOverview"') < consoleHtml.indexOf('id="documentInbox"')
      && appSource.includes('normalizeConsoleWorkspaceView(requestedConsoleView ?? readConsolePreference(storageKeys.consoleView))'),
    "Document entry, report inbox, or collapsed Common panels are missing"
  );
  assert(
    !consoleHtml.includes('id="blenderHelperTab"')
      && !consoleHtml.includes('id="blenderHelperView"')
      && consoleHtml.match(/data-blender-view-target=/g)?.length === 3
      && appSource.includes('return ["builder", "document"].includes(value) ? value : "character";'),
    "Blender Helper was not fully migrated into Console Download Map"
  );
  assert(
    appSource.match(/blenderCharacterTab:\s*"Common"/g)?.length === 2
      && /id="blenderCharacterTab"[^>]*>Common<\/button>/.test(consoleHtml),
    "Blender Common tab label changed"
  );
  const backendSource = readFileSync(join(projectRoot, "world_console.py"), "utf8");
  assert(backendSource.includes('"/api/media/builtins/sync"'), "built-in media sync API is missing");
  assert(backendSource.includes('"/api/console/window-session"'), "window lifecycle API is missing");
  assert(
    existsSync(join(projectRoot, "download_map.py"))
      && backendSource.includes('"/api/workspace/download-map"')
      && backendSource.includes('"/api/workspace/download-map/open"'),
    "Download Map backend is incomplete"
  );
  assert(
    backendSource.includes('"/api/reference-views"')
      && backendSource.includes('"/api/reference-views/image"')
      && backendSource.includes('"/api/reference-views/upsert"')
      && backendSource.includes('"/api/reference-views/save"')
      && backendSource.includes('"/api/reference-views/delete"'),
    "Reference View Set API is incomplete"
  );
  assert(
    consoleHtml.includes('id="referenceViewPanel"')
      && consoleHtml.includes('id="blenderCharacterTab"')
      && consoleHtml.includes('id="blenderCharacterDesignerView"')
      && consoleHtml.includes('id="referenceViewProject"')
      && consoleHtml.indexOf('id="blenderCharacterDesignerView"') < consoleHtml.indexOf('id="referenceViewPanel"')
      && consoleHtml.match(/data-reference-direction=/g)?.length === 6
      && appSource.includes('els.referenceViewSave.addEventListener("click", saveReferenceViewSet)')
      && appSource.includes('fetch("/api/reference-views/upsert"')
      && !appSource.includes('postJson("/api/reference-views/save"')
      && !appSource.includes('postJson("/api/reference-views/remove-view"')
      && appSource.includes("requestToken !== referenceViewLoadToken || project !== referenceViewProjectPath()")
      && appSource.includes("referenceViewProjectPath() !== referenceViewLoadedProject")
      && appSource.includes("await loadReferenceViewSets({ quiet: true })"),
    "Reference View Set UI is not wired"
  );
  assert(
    !/prompt builder|blenderPrompt|blender-prompt/i.test(`${consoleHtml}\n${appSource}\n${readFileSync(join(projectRoot, "styles.css"), "utf8")}`),
    "Prompt Builder residue is still present"
  );
  assert(
    /steamworkGameContent:\s*"Ship"/.test(appSource)
      && /steamworkArtAssets:\s*"Promo Art"/.test(appSource)
      && consoleHtml.includes('data-i18n="steamworkGameContent">Ship</button>')
      && consoleHtml.includes('data-i18n="steamworkArtAssets">Promo Art</button>'),
    "Steamwork action labels must remain Ship and Promo Art"
  );
  assert(
    appSource.includes('const storeManagedInstall = String(deviceLayoutDefaults.installMode || "").toLowerCase() === "store"')
      && /if \(storeManagedInstall\) \{\r?\n\s+openAddMusicPicker\(\);/.test(appSource),
    "Store music add control does not open the local file picker directly"
  );
  assert(
    consoleHtml.includes('id="workspaceSourceLabel"')
      && appSource.includes('updateSourceLabel.textContent = "MICROSOFT STORE"'),
    "Store update panel still identifies itself as GitHub"
  );
  assert(
    backendSource.includes('device_layout["installMode"] = APP_INSTALL_MODE')
      && backendSource.includes('Microsoft Store edition supports local music and lyric files only'),
    "Store install policy is not exposed or enforced"
  );
  const styleSource = readFileSync(join(projectRoot, "styles.css"), "utf8");
  assert(/\[hidden\]\s*\{\s*display:\s*none\s*!important;/.test(styleSource), "hidden Store controls can remain visible");
  assert(
    styleSource.includes("--status-success: #08724c;")
      && styleSource.includes("--status-warning: #7a4b00;")
      && styleSource.includes("--status-danger: #b42318;")
      && /\.desktop-layout-summary span\s*\{[^}]*overflow-wrap:\s*anywhere;[^}]*white-space:\s*normal;/s.test(styleSource),
    "Desktop layout status text can be truncated or use low-contrast light-theme colors"
  );
  assert(
    appSource.includes('window.addEventListener("pagehide", closeConsoleWindowSession)'),
    "window close notification is missing"
  );
  return Array.from(versions)[0];
}

function edgeExecutable() {
  const candidates = [
    process.env.EDGE_PATH,
    join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    join(process.env.LOCALAPPDATA || "", "Microsoft", "Edge", "Application", "msedge.exe")
  ].filter(Boolean);
  return candidates.find(existsSync) || "";
}

async function documentStateChecks() {
  const source = readFileSync(join(projectRoot, "app.js"), "utf8");
  const start = source.indexOf("async function loadDocumentLibrary(");
  const end = source.indexOf("async function selectDocumentFolder(", start);
  const makeContext = (state, loaded = false) => {
    const nodes = new Map();
    const calls = [];
    const context = {
      calls, state, runtimeActivityReady: true, activeConsoleView: "document", foreground: true,
      documentLibrary: { loaded, busy: false, root: loaded ? "D:/library" : "", exists: loaded, path: "reports", file: "reports/reading.md" },
      documentInbox: { entries: [{ id: "old" }], busy: false }, documentOverviewResult: { model: "old" },
      documentResources: { guideLoaded: false, aiLoaded: false, view: "guide" },
      documentNode: id => {
        if (!nodes.has(id)) nodes.set(id, { value: id === "RootInput" && loaded ? "D:/library" : "", open: false, replaceChildren() { this.cleared = true; } });
        return nodes.get(id);
      },
      documentRequest: async endpoint => { calls.push(endpoint); return endpoint === "state" ? context.state : { status: "idle" }; },
      withDocumentAction: async action => { if (context.documentLibrary.busy || context.documentInbox.busy) return false; await action(); return true; },
      documentNotice: message => { context.notice = message; }, documentText: zh => zh,
      clearDocumentReader: () => { calls.push("clear-reader"); context.documentLibrary.file = ""; },
      renderDocumentInbox: () => {},
      resetDocumentResources: () => { calls.push("reset-resources"); },
      loadDocumentOverview: async () => { calls.push("overview"); },
      loadDocumentInbox: async () => { calls.push("inbox"); },
      showDocumentSampleStatus: () => {}, scheduleDocumentSamplePoll: () => {},
      browseDocumentFolder: async () => { calls.push("browse"); },
      readDocumentFile: async () => { calls.push("read"); },
      loadDocumentSnapshots: async () => { calls.push("snapshots"); },
      isModuleForeground: () => context.foreground
    };
    runInNewContext(source.slice(start, end), context);
    return context;
  };
  for (const loaded of [false, true]) {
    const context = makeContext({ root: loaded ? "D:/library" : "", exists: false }, loaded);
    await context.loadDocumentLibrary();
    assert(context.documentNode("FolderSettings").open && !context.documentLibrary.loaded
      && context.documentOverviewResult === null && context.documentInbox.entries.length === 0
      && !context.calls.some(call => ["overview", "inbox", "browse", "read"].includes(call)),
    `Unavailable ${loaded ? "cached" : "first-use"} library did not expose folder recovery safely`);
  }
  const context = makeContext({ root: "D:/library", exists: true }, true);
  context.documentNode("RootInput").value = "D:/unfinished-input";
  await context.loadDocumentLibrary();
  assert(context.calls.join(",") === "state,overview,inbox"
    && context.documentLibrary.file === "reports/reading.md"
    && context.documentNode("RootInput").value === "D:/unfinished-input",
  "Resume refresh reloaded the reader, skipped root validation, or discarded input");
  let resumed = 0;
  context.loadDocumentLibrary = () => { resumed += 1; };
  context.documentLibrary.busy = true; context.refreshDocumentOnFocus();
  context.documentLibrary.busy = false; context.activeConsoleView = "work"; context.refreshDocumentOnFocus();
  context.activeConsoleView = "document"; context.foreground = false; context.refreshDocumentOnFocus();
  context.foreground = true; context.refreshDocumentOnFocus();
  assert(resumed === 1, "Focus refresh ran while busy or outside the foreground Document view");
}

async function waitForValue(read, predicate, message, timeoutMs = 12000, intervalMs = 80) {
  const deadline = Date.now() + timeoutMs;
  let lastValue;
  while (Date.now() < deadline) {
    lastValue = await read();
    if (predicate(lastValue)) return lastValue;
    await delay(intervalMs);
  }
  throw new Error(`${message}; last value: ${JSON.stringify(lastValue)}`);
}

class CdpClient {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 1;
    this.pending = new Map();
  }

  async open() {
    await new Promise((resolveOpen, rejectOpen) => {
      this.socket.addEventListener("open", resolveOpen, { once: true });
      this.socket.addEventListener("error", rejectOpen, { once: true });
    });
    this.socket.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve: resolveCall, reject: rejectCall } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) rejectCall(new Error(message.error.message || "CDP command failed"));
      else resolveCall(message.result || {});
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveCall, rejectCall) => {
      this.pending.set(id, { resolve: resolveCall, reject: rejectCall });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.socket.close();
  }
}

async function createPageClient(port, url) {
  const target = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })
    .then(response => response.json());
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.open();
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  return client;
}

async function evaluate(client, expression, awaitPromise = false, userGesture = false) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise,
    userGesture,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || "Page evaluation failed");
  }
  return result.result?.value;
}

async function waitForDocument(client) {
  await waitForValue(
    () => evaluate(client, `document.readyState === 'complete'
      && window.location.origin === ${JSON.stringify(baseUrl.origin)}
      && typeof language === 'string' && typeof applyLanguage === 'function'`),
    value => value === true,
    "page did not finish loading"
  );
}

async function clickModule(client, id) {
  const clicked = await evaluate(client, `(() => {
    const link = document.querySelector('.module-link[data-module-id="${id}"]');
    if (link) {
      link.click();
      return true;
    }
    if (typeof activateModule === 'function' && document.querySelector('[data-module-panel="${id}"]')) {
      activateModule('${id}', true, { allowArchived: true });
      return true;
    }
    return false;
  })()`);
  assert(clicked, `module link not found: ${id}`);
  await waitForValue(
    () => evaluate(client, "document.querySelector('.module-link.active')?.dataset.moduleId || (typeof activeModuleId === 'string' ? activeModuleId : '')"),
    value => value === id,
    `module did not activate: ${id}`,
    3000,
    30
  );
}

const transitionSampleExpression = `(() => {
  const stage = document.querySelector('.blender-view-stage');
  const leaving = document.querySelector('.blender-subview.leaving');
  const active = document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || '';
  if (!stage) return { switching: false, active, visibleOldWidth: 0, residualCount: 0 };
  const switching = stage.classList.contains('switching');
  if (!leaving) return { switching, active, visibleOldWidth: 0, residualCount: 0 };
  const stageRect = stage.getBoundingClientRect();
  const leavingRect = leaving.getBoundingClientRect();
  let residualCount = 0;
  for (const element of leaving.querySelectorAll('*')) {
    const style = getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const overlapWidth = Math.max(0, Math.min(stageRect.right, rect.right) - Math.max(stageRect.left, rect.left));
    const overlapHeight = Math.max(0, Math.min(stageRect.bottom, rect.bottom) - Math.max(stageRect.top, rect.top));
    if (overlapWidth > 0 && overlapHeight > 0) residualCount += 1;
  }
  return {
    switching,
    active,
    visibleOldWidth: Math.max(0, Math.min(stageRect.right, leavingRect.right) - Math.max(stageRect.left, leavingRect.left)),
    residualCount
  };
})()`;

async function checkBlenderTransition(client, target) {
  const clicked = await evaluate(client, `(() => {
    const button = document.querySelector('[data-blender-view-target="${target}"]');
    if (!button) return false;
    button.click();
    return true;
  })()`);
  assert(clicked, `Blender view button not found: ${target}`);

  const samples = [];
  let sawSwitching = false;
  const deadline = Date.now() + 1800;
  while (Date.now() < deadline) {
    const sample = await evaluate(client, transitionSampleExpression);
    samples.push(sample);
    if (sample.switching) sawSwitching = true;
    if (sawSwitching && !sample.switching) break;
    await delay(10);
  }

  assert(sawSwitching, `Blender transition did not start: ${target}`);
  const switchingSamples = samples.filter(sample => sample.switching);
  const finalPaint = switchingSamples[switchingSamples.length - 1];
  const finalState = samples[samples.length - 1];
  assert(
    finalPaint?.visibleOldWidth === 0,
    `${target} transition hid the old view with ${finalPaint?.visibleOldWidth}px still visible: ${JSON.stringify(switchingSamples.slice(-8))}`
  );
  assert(finalPaint?.residualCount === 0, `${target} transition left ${finalPaint?.residualCount} child elements visible`);
  assert(finalState.active === target && !finalState.switching, `${target} transition did not settle cleanly`);
}

async function checkRapidBlenderTransitions(client) {
  const immediate = await evaluate(client, `(() => {
    setBlenderWorkspaceView('builder', { animate: false, persist: false });
    document.querySelector('[data-blender-view-target="character"]')?.click();
    document.querySelector('[data-blender-view-target="builder"]')?.click();
    document.querySelector('[data-blender-view-target="character"]')?.click();
    const views = Array.from(document.querySelectorAll('[data-blender-view]'));
    return {
      active: document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || '',
      switching: document.querySelector('.blender-view-stage')?.classList.contains('switching') || false,
      visible: views.filter(view => !view.hidden).map(view => view.dataset.blenderView),
      transient: views.filter(view => view.classList.contains('entering') || view.classList.contains('leaving')).map(view => view.dataset.blenderView)
    };
  })()`);
  assert(
    immediate.active === "character"
      && immediate.switching
      && immediate.visible.length === 2
      && immediate.visible.includes("builder")
      && immediate.visible.includes("character"),
    `rapid Blender switching stacked stale views: ${JSON.stringify(immediate)}`
  );

  const settled = await waitForValue(
    () => evaluate(client, `(() => {
      const stage = document.querySelector('.blender-view-stage');
      const views = Array.from(document.querySelectorAll('[data-blender-view]'));
      return {
        active: document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || '',
        switching: stage?.classList.contains('switching') || false,
        stageHeight: stage?.style.height || '',
        visible: views.filter(view => !view.hidden).map(view => view.dataset.blenderView),
        transient: views.filter(view => view.classList.contains('entering') || view.classList.contains('leaving')).length
      };
    })()`),
    state => state.active === "character"
      && !state.switching
      && state.stageHeight === ""
      && state.transient === 0
      && JSON.stringify(state.visible) === JSON.stringify(["character"]),
    "rapid Blender switching did not settle to one view",
    2200,
    10
  );
  assert(settled.visible.length === 1, `rapid Blender switching left overlapping views: ${JSON.stringify(settled)}`);
}

async function checkWorkspaceLoadingPolicies(client) {
  const state = await evaluate(client, `(async () => {
    const original = {
      activeModuleId,
      activeConsoleView,
      runtimeActivityReady,
      feedbackConfig,
      feedbackConfigBusy,
      feedbackConfigLoaded,
      downloadMapState,
      downloadMapBusy,
      downloadMapLoaded,
      blenderGithubShareState,
      blenderGithubBusy,
      productUpdateStates,
      productUpdateBusy,
      productUpdateStatusesLoaded,
      loadFeedbackConfig,
      loadDownloadMap,
      loadBlenderGithubShare,
      loadProductUpdateStatuses,
      loadModuleData,
      requestIdleCallback: window.requestIdleCallback,
      cancelIdleCallback: window.cancelIdleCallback
    };
    const calls = { feedback: 0, downloadMap: 0, github: 0, updates: 0, cancelledIdle: 0 };
    const originallyLoaded = loadedModuleData.has('unity');
    const originalLoading = loadingModuleData.get('unity');
    try {
      cancelScheduledProductUpdateStatusCheck();
      runtimeActivityReady = true;
      feedbackConfig = null;
      feedbackConfigBusy = false;
      feedbackConfigLoaded = false;
      downloadMapState = null;
      downloadMapBusy = false;
      downloadMapLoaded = false;
      blenderGithubShareState = null;
      blenderGithubBusy = false;
      loadFeedbackConfig = async () => { calls.feedback += 1; };
      loadDownloadMap = async () => { calls.downloadMap += 1; };
      loadBlenderGithubShare = async () => { calls.github += 1; };

      activeModuleId = 'music';
      setConsoleWorkspaceView('management', { persist: false });
      await Promise.resolve();
      const backgroundCalls = { ...calls };

      activeModuleId = 'workspace';
      setConsoleWorkspaceView('management', { persist: false });
      await Promise.resolve();
      const foregroundCalls = { ...calls };

      let idleCallback = null;
      window.requestIdleCallback = callback => {
        idleCallback = callback;
        return 41;
      };
      window.cancelIdleCallback = id => {
        if (id === 41) calls.cancelledIdle += 1;
      };
      productUpdateStates = { console: { currentVersion: '1.0.6' }, world: null };
      productUpdateBusy = false;
      productUpdateStatusesLoaded = false;
      loadProductUpdateStatuses = async () => { calls.updates += 1; };
      await scheduleProductUpdateStatusCheck();
      const idleScheduled = typeof idleCallback === 'function' && calls.updates === 0;
      await scheduleProductUpdateStatusCheck({ immediate: true });
      const workspaceImmediate = calls.updates === 1 && calls.cancelledIdle === 1;

      loadedModuleData.delete('unity');
      loadingModuleData.delete('unity');
      let attempts = 0;
      loadModuleData = async () => {
        attempts += 1;
        return attempts > 1;
      };
      await ensureModuleDataLoaded('unity');
      const failedLoadStayedRetryable = !loadedModuleData.has('unity') && !loadingModuleData.has('unity');
      await ensureModuleDataLoaded('unity');
      const retryLoaded = attempts === 2 && loadedModuleData.has('unity') && !loadingModuleData.has('unity');

      return {
        backgroundCalls,
        foregroundCalls,
        idleScheduled,
        workspaceImmediate,
        failedLoadStayedRetryable,
        retryLoaded
      };
    } finally {
      cancelScheduledProductUpdateStatusCheck();
      activeModuleId = original.activeModuleId;
      activeConsoleView = original.activeConsoleView;
      runtimeActivityReady = original.runtimeActivityReady;
      feedbackConfig = original.feedbackConfig;
      feedbackConfigBusy = original.feedbackConfigBusy;
      feedbackConfigLoaded = original.feedbackConfigLoaded;
      downloadMapState = original.downloadMapState;
      downloadMapBusy = original.downloadMapBusy;
      downloadMapLoaded = original.downloadMapLoaded;
      blenderGithubShareState = original.blenderGithubShareState;
      blenderGithubBusy = original.blenderGithubBusy;
      productUpdateStates = original.productUpdateStates;
      productUpdateBusy = original.productUpdateBusy;
      productUpdateStatusesLoaded = original.productUpdateStatusesLoaded;
      loadFeedbackConfig = original.loadFeedbackConfig;
      loadDownloadMap = original.loadDownloadMap;
      loadBlenderGithubShare = original.loadBlenderGithubShare;
      loadProductUpdateStatuses = original.loadProductUpdateStatuses;
      loadModuleData = original.loadModuleData;
      window.requestIdleCallback = original.requestIdleCallback;
      window.cancelIdleCallback = original.cancelIdleCallback;
      loadingModuleData.delete('unity');
      if (originalLoading) loadingModuleData.set('unity', originalLoading);
      if (originallyLoaded) loadedModuleData.add('unity');
      else loadedModuleData.delete('unity');
      setConsoleWorkspaceView(original.activeConsoleView, { persist: false });
      renderConsoleUpdate();
    }
  })()`, true);
  assert(
    state.backgroundCalls.feedback === 0
      && state.backgroundCalls.downloadMap === 0
      && state.backgroundCalls.github === 0
      && state.foregroundCalls.feedback === 1
      && state.foregroundCalls.downloadMap === 0
      && state.foregroundCalls.github === 0
      && state.idleScheduled
      && state.workspaceImmediate
      && state.failedLoadStayedRetryable
      && state.retryLoaded,
    `Workspace lazy loading policies regressed: ${JSON.stringify(state)}`
  );
}

async function checkBlenderPerformancePolicies(client) {
  const textureState = await evaluate(client, `(async () => {
    const originalFetch = window.fetch;
    const texture = { path: 'D:\\\\Textures\\\\policy-test.png', file: 'policy-test.png', exists: true };
    let requests = 0;
    try {
      clearRandomRealmTextureDragFileCache();
      window.fetch = async (input, init = {}) => {
        const url = String(input?.url || input || '');
        if (!url.includes('/api/randomrealm/blender/texture-file/')) return originalFetch(input, init);
        requests += 1;
        return new Response(new Blob(['texture'], { type: 'image/png' }), {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Content-Length': '7' }
        });
      };
      const image = document.createElement('img');
      const empty = document.createElement('small');
      renderRandomRealmTexturePreview(image, empty, texture);
      const renderRequests = requests;
      const previewOnly = image.src.includes('/api/randomrealm/blender/texture-preview?')
        && !image.src.includes('/api/randomrealm/blender/texture-file/');

      image.dispatchEvent(new PointerEvent('pointerenter'));
      await randomRealmTextureDragFileCache.get(texture.path)?.promise;
      const pointerRequests = requests;
      const pointerCached = cachedRandomRealmTextureDragFile(texture.path)?.size === 7;

      clearRandomRealmTextureDragFileCache();
      image.dispatchEvent(new FocusEvent('focus'));
      await randomRealmTextureDragFileCache.get(texture.path)?.promise;
      const focusRequests = requests;

      clearRandomRealmTextureDragFileCache();
      const dragData = {};
      image.ondragstart({
        dataTransfer: {
          effectAllowed: '',
          items: { add() {} },
          setData(type, value) { dragData[type] = value; }
        }
      });
      await randomRealmTextureDragFileCache.get(texture.path)?.promise;
      const dragRequests = requests;

      clearRandomRealmTextureDragFileCache();
      for (let index = 0; index < 10; index += 1) {
        const path = 'entry-' + index;
        const record = { file: null, size: 0, controller: null, promise: null };
        randomRealmTextureDragFileCache.set(path, record);
        storeRandomRealmTextureDragFile(path, record, { size: 1 });
      }
      const countBounded = randomRealmTextureDragFileCache.size === 8
        && !randomRealmTextureDragFileCache.has('entry-0')
        && randomRealmTextureDragFileCache.has('entry-9');

      clearRandomRealmTextureDragFileCache();
      for (let index = 0; index < 4; index += 1) {
        const path = 'large-' + index;
        const record = { file: null, size: 0, controller: null, promise: null };
        randomRealmTextureDragFileCache.set(path, record);
        storeRandomRealmTextureDragFile(path, record, { size: 20 * 1024 * 1024 });
      }
      const bytesBounded = randomRealmTextureDragFileCache.size === 3
        && randomRealmTextureDragCacheBytes === 60 * 1024 * 1024
        && !randomRealmTextureDragFileCache.has('large-0');

      clearRandomRealmTextureDragFileCache();
      const controller = new AbortController();
      let aborted = false;
      controller.signal.addEventListener('abort', () => { aborted = true; });
      randomRealmTextureDragFileCache.set('pending', { file: null, size: 0, controller, promise: null });
      clearRandomRealmTextureDragFileCache();

      return {
        renderRequests,
        previewOnly,
        pointerRequests,
        pointerCached,
        focusRequests,
        dragRequests,
        nativePath: dragData['text/plain'] || '',
        downloadUrl: dragData.DownloadURL || '',
        countBounded,
        bytesBounded,
        aborted,
        cleared: randomRealmTextureDragFileCache.size === 0 && randomRealmTextureDragCacheBytes === 0
      };
    } finally {
      window.fetch = originalFetch;
      clearRandomRealmTextureDragFileCache();
    }
  })()`, true);
  assert(
    textureState.renderRequests === 0
      && textureState.previewOnly
      && textureState.pointerRequests === 1
      && textureState.pointerCached
      && textureState.focusRequests === 2
      && textureState.dragRequests === 3
      && textureState.nativePath === 'D:\\Textures\\policy-test.png'
      && textureState.downloadUrl.includes('policy-test.png')
      && textureState.countBounded
      && textureState.bytesBounded
      && textureState.aborted
      && textureState.cleared,
    `Texture drag cache policy regressed: ${JSON.stringify(textureState)}`
  );

  const liveSelectionState = await evaluate(client, `(async () => {
    const originalSync = syncRandomRealmLiveSelection;
    const originalSetTimeout = window.setTimeout;
    const originalClearTimeout = window.clearTimeout;
    const originalView = activeBlenderView;
    const scheduled = [];
    let nextId = 100;
    try {
      activeBlenderView = "builder";
      stopRandomRealmLiveSelectionPolling();
      const outcomes = [false, false, false, false, true];
      syncRandomRealmLiveSelection = async () => outcomes.shift();
      window.setTimeout = (callback, delay) => {
        const timer = { id: nextId++, callback, delay, cancelled: false };
        scheduled.push(timer);
        return timer.id;
      };
      window.clearTimeout = id => {
        const timer = scheduled.find(item => item.id === id);
        if (timer) timer.cancelled = true;
      };
      randomRealmLiveSelectionFailureCount = 0;
      startRandomRealmLiveSelectionPolling({ immediate: true });
      for (let index = 0; index < outcomes.length + 5 && outcomes.length; index += 1) {
        const timer = scheduled.find(item => !item.cancelled && !item.ran);
        if (!timer) break;
        timer.ran = true;
        await timer.callback();
      }
      const adaptiveDelays = scheduled.filter(item => !item.cancelled).map(item => item.delay);
      randomRealmLiveSelectionFailureCount = 3;
      startRandomRealmLiveSelectionPolling({ immediate: true });
      const resetDelay = scheduled[scheduled.length - 1]?.delay;
      const resetFailures = randomRealmLiveSelectionFailureCount;
      stopRandomRealmLiveSelectionPolling();
      return { adaptiveDelays, resetDelay, resetFailures };
    } finally {
      stopRandomRealmLiveSelectionPolling();
      syncRandomRealmLiveSelection = originalSync;
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
      activeBlenderView = originalView;
      syncRandomRealmLiveSelectionActivity({ immediate: true });
    }
  })()`, true);
  assert(
    JSON.stringify(liveSelectionState.adaptiveDelays) === JSON.stringify([0, 5000, 10000, 30000, 30000, 1600])
      && liveSelectionState.resetDelay === 0
      && liveSelectionState.resetFailures === 0,
    `Live selection polling policy regressed: ${JSON.stringify(liveSelectionState)}`
  );
}

async function runBrowserChecks(client) {
  await waitForDocument(client);
  const languageToggleState = await evaluate(client, `(() => {
    const button = document.querySelector('#languageToggle');
    const originalLanguage = language;
    language = 'en';
    applyLanguage();
    const english = button?.textContent?.trim() || '';
    language = 'zh';
    applyLanguage();
    const chinese = button?.textContent?.trim() || '';
    language = originalLanguage;
    applyLanguage();
    return { english, chinese };
  })()`);
  assert(
    languageToggleState.english === "EN" && languageToggleState.chinese === "CN",
    `language indicator is reversed: ${JSON.stringify(languageToggleState)}`
  );
  await clickModule(client, "blender");
  await evaluate(client, `setBlenderWorkspaceView('character', { animate: false, persist: false })`);
  await checkBlenderTransition(client, "builder");
  await checkRapidBlenderTransitions(client);

  await waitForValue(
    () => evaluate(client, "document.querySelectorAll('#randomRealmBlenderProject option').length"),
    value => value > 0,
    "Blender projects did not load",
    20000,
    120
  );
  await waitForValue(
    () => evaluate(client, "document.querySelector('#consoleUpdateCurrent')?.textContent?.trim() || ''"),
    value => value === `v${expectedAppVersion}`,
    "update status did not load the current version",
    25000,
    120
  );
  await waitForValue(
    () => evaluate(client, "!productUpdateBusy && Boolean(productUpdateStates.console) && Boolean(productUpdateStates.world)"),
    Boolean,
    "product update checks did not settle",
    60000,
    150
  );
  await checkWorkspaceLoadingPolicies(client);
  await checkBlenderPerformancePolicies(client);
  const updateState = await evaluate(client, `({
    current: document.querySelector('#consoleUpdateCurrent')?.textContent?.trim() || '',
    auto: document.querySelector('#consoleUpdateAuto')?.checked,
    controls: Boolean(document.querySelector('#consoleUpdateRefresh') && document.querySelector('#consoleUpdateInstall') && document.querySelector('#consoleUninstall')),
    products: document.querySelectorAll('[data-update-product]').length,
    badges: Array.from(document.querySelectorAll('.update-product-badge')).map(item => item.textContent?.trim() || ''),
    topVisible: document.querySelector('#consoleUpdateTop')?.getBoundingClientRect().width > 0,
    consoleDownload: document.querySelector('#updateProductConsole')?.href || '',
    worldDownload: document.querySelector('#updateProductWorld')?.href || ''
  })`);
  assert(
    updateState.current === `v${expectedAppVersion}`
      && typeof updateState.auto === "boolean"
      && updateState.controls
      && updateState.products === 2
      && updateState.badges.every(Boolean)
      && updateState.consoleDownload.includes('/tx74666/CodexControlConsole/releases/')
      && updateState.worldDownload.includes('/tx74666/CodexWorldConsole/releases/'),
    `update controls are incomplete: ${JSON.stringify(updateState)}`
  );
  assert(!updateState.topVisible, `update shortcut still occupies the top bar: ${JSON.stringify(updateState)}`);

  const updateBannerState = await evaluate(client, `(() => {
    const originalStates = productUpdateStates;
    const originalProduct = selectedUpdateProduct;
    productUpdateStates = {
      console: {
        currentVersion: '0.3.4', latestVersion: '0.3.5', available: true,
        autoCheck: true, canInstall: true,
        releaseUrl: 'https://github.com/tx74666/CodexControlConsole/releases/tag/v0.3.5'
      },
      world: {
        currentVersion: '0.1.6', latestVersion: '0.1.7', available: true,
        installed: true, autoCheck: true, canInstall: true,
        releaseUrl: 'https://github.com/tx74666/CodexWorldConsole/releases/tag/v0.1.7'
      }
    };
    selectUpdateProduct('console', { persist: false });
    renderConsoleUpdate();
    const button = document.querySelector('#consoleUpdateTop');
    const bothAvailable = {
      visible: !button?.hidden && button?.getBoundingClientRect().width > 0,
      text: button?.textContent?.trim() || '',
      width: button?.getBoundingClientRect().width || 0,
      availableBadges: document.querySelectorAll('.update-product-badge.available').length
    };
    productUpdateStates.world = { ...productUpdateStates.world, latestVersion: '0.1.6', available: false };
    renderConsoleUpdate();
    const oneAvailable = { visible: Boolean(button && !button.hidden), availableBadges: document.querySelectorAll('.update-product-badge.available').length };
    productUpdateStates.console = {
      ...productUpdateStates.console,
      selfPublished: true,
      notifyAvailable: false
    };
    renderConsoleUpdate();
    const hiddenWhenSelfPublished = !button || button.hidden;
    productUpdateStates.console = { ...productUpdateStates.console, latestVersion: '0.3.4', available: false };
    renderConsoleUpdate();
    const hiddenWhenCurrent = !button || button.hidden;
    productUpdateStates = originalStates;
    selectedUpdateProduct = originalProduct;
    renderConsoleUpdate();
    return { bothAvailable, oneAvailable, hiddenWhenSelfPublished, hiddenWhenCurrent };
  })()`);
  assert(
    !updateBannerState.bothAvailable.visible
      && updateBannerState.bothAvailable.width === 0
      && updateBannerState.bothAvailable.availableBadges === 2
      && !updateBannerState.oneAvailable.visible
      && updateBannerState.oneAvailable.availableBadges === 1
      && updateBannerState.hiddenWhenSelfPublished
      && updateBannerState.hiddenWhenCurrent,
    `folded update controls do not preserve version availability: ${JSON.stringify(updateBannerState)}`
  );

  const oneClickUpdate = await evaluate(client, `(async () => {
    const originalStates = productUpdateStates;
    const originalProduct = selectedUpdateProduct;
    const originalFetch = window.fetch;
    const originalConfirm = window.confirm;
    let request = null;
    productUpdateStates = {
      console: { currentVersion: '0.3.5', latestVersion: '0.3.5', available: false, autoCheck: true },
      world: {
        currentVersion: '', latestVersion: '0.1.7', available: true, installed: false,
        autoCheck: true, canInstall: true,
        releaseUrl: 'https://github.com/tx74666/CodexWorldConsole/releases/tag/v0.1.7'
      }
    };
    window.confirm = () => true;
    window.fetch = async (input, init = {}) => {
      const url = String(input || '');
      if (url.endsWith('/api/world/update/install')) {
        request = { url, method: init.method || 'GET' };
        return new Response(JSON.stringify({
          currentVersion: '0.1.7', latestVersion: '0.1.7', available: false,
          installed: true, autoCheck: true, canInstall: false, canOpen: true
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return originalFetch(input, init);
    };
    try {
      selectUpdateProduct('world', { persist: false });
      renderConsoleUpdate();
      document.querySelector('#consoleUpdateInstall')?.click();
      for (let attempt = 0; attempt < 20 && !request; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      return request;
    } finally {
      window.fetch = originalFetch;
      window.confirm = originalConfirm;
      productUpdateStates = originalStates;
      selectedUpdateProduct = originalProduct;
      productUpdateBusy = false;
      renderConsoleUpdate();
    }
  })()`, true);
  assert(
    oneClickUpdate?.url.endsWith('/api/world/update/install') && oneClickUpdate.method === 'POST',
    `existing update action targeted the wrong product: ${JSON.stringify(oneClickUpdate)}`
  );

  const updateCompletionState = await evaluate(client, `(async () => {
    const originalStates = productUpdateStates;
    const originalProduct = selectedUpdateProduct;
    const originalBusy = productUpdateBusy;
    const originalPoll = waitForUpdatePoll;
    const originalFetchStatus = fetchProductUpdateStatus;
    try {
      productUpdateStates = {
        console: { currentVersion: '1.0.2', latestVersion: '1.0.2', available: false, autoCheck: true },
        world: {
          currentVersion: '0.3.1', latestVersion: '0.3.2', available: true,
          installed: true, autoCheck: true, canInstall: true
        }
      };
      selectedUpdateProduct = 'world';
      productUpdateBusy = true;
      waitForUpdatePoll = async () => {};
      fetchProductUpdateStatus = async product => ({
        currentVersion: product === 'world' ? '0.3.2' : '1.0.2',
        latestVersion: product === 'world' ? '0.3.2' : '1.0.2',
        available: false,
        installed: true,
        autoCheck: true,
        canInstall: false
      });
      const completed = await waitForProductUpdateCompletion('world', '0.3.2', 1000);
      const button = document.querySelector('#consoleUpdateTop');
      return {
        completed,
        busy: productUpdateBusy,
        current: productUpdateStates.world?.currentVersion,
        available: productUpdateStates.world?.available,
        topHidden: !button || button.hidden
      };
    } finally {
      waitForUpdatePoll = originalPoll;
      fetchProductUpdateStatus = originalFetchStatus;
      productUpdateStates = originalStates;
      selectedUpdateProduct = originalProduct;
      productUpdateBusy = originalBusy;
      renderConsoleUpdate();
    }
  })()`, true);
  assert(
    updateCompletionState.completed
      && !updateCompletionState.busy
      && updateCompletionState.current === '0.3.2'
      && !updateCompletionState.available
      && updateCompletionState.topHidden,
    `completed update did not clear the update state: ${JSON.stringify(updateCompletionState)}`
  );

  const cleanUninstallAction = await evaluate(client, `(async () => {
    const originalStates = productUpdateStates;
    const originalProduct = selectedUpdateProduct;
    const originalFetch = window.fetch;
    const originalConfirm = window.confirm;
    let request = null;
    productUpdateStates = {
      console: { currentVersion: '0.6.0', latestVersion: '0.6.0', available: false, canUninstall: true },
      world: { currentVersion: '0.3.0', latestVersion: '0.3.0', available: false, installed: true, canUninstall: true }
    };
    window.confirm = () => true;
    window.fetch = async (input, init = {}) => {
      const url = String(input || '');
      if (url.endsWith('/api/world/uninstall')) {
        request = { url, method: init.method || 'GET' };
        return new Response(JSON.stringify({ ok: true, cleanLocalData: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return originalFetch(input, init);
    };
    try {
      selectUpdateProduct('world', { persist: false });
      renderConsoleUpdate();
      const button = document.querySelector('#consoleUninstall');
      const visible = !button?.hidden;
      button?.click();
      for (let attempt = 0; attempt < 20 && !request; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      return { visible, request };
    } finally {
      window.fetch = originalFetch;
      window.confirm = originalConfirm;
      productUpdateStates = originalStates;
      selectedUpdateProduct = originalProduct;
      productUpdateBusy = false;
      renderConsoleUpdate();
    }
  })()`, true);
  assert(
    cleanUninstallAction.visible
      && cleanUninstallAction.request?.url.endsWith('/api/world/uninstall')
      && cleanUninstallAction.request?.method === 'POST',
    `clean uninstall action is not connected: ${JSON.stringify(cleanUninstallAction)}`
  );

  await clickModule(client, "workspace");
  const consoleWorkEntryState = await evaluate(client, `({
    active: document.querySelector('.console-subtab.active')?.dataset.consoleViewTarget || '',
    workVisible: !document.querySelector('#consoleWorkView')?.hidden,
    documentHidden: Boolean(document.querySelector('#consoleDocumentView')?.hidden),
    commonHidden: Boolean(document.querySelector('#consoleCommonView')?.closest('[hidden]')),
    collaborationHidden: Boolean(document.querySelector('#consoleCollaborationView')?.hidden)
  })`);
  assert(
    consoleWorkEntryState.active === "work"
      && consoleWorkEntryState.workVisible
      && consoleWorkEntryState.documentHidden
      && consoleWorkEntryState.commonHidden
      && consoleWorkEntryState.collaborationHidden,
    `Console task workspace is not the default entry: ${JSON.stringify(consoleWorkEntryState)}`
  );
  await evaluate(client, `document.querySelector('[data-console-view-target="document"]')?.click()`);
  const consoleCommonState = await evaluate(client, `({
    active: document.querySelector('.console-subtab.active')?.dataset.consoleViewTarget || '',
    documentVisible: !document.querySelector('#consoleDocumentView')?.hidden,
    commonVisible: Boolean(document.querySelector('#consoleDocumentView #consoleCommonView')?.getClientRects().length),
    collaborationHidden: Boolean(document.querySelector('#consoleCollaborationView')?.hidden),
    tabs: document.querySelectorAll('[data-console-view-target]').length,
    collaborationTabs: document.querySelectorAll('[data-collaboration-view-target]').length
  })`);
  assert(
    consoleCommonState.active === "document"
      && consoleCommonState.documentVisible
      && consoleCommonState.commonVisible
      && consoleCommonState.collaborationHidden
      && consoleCommonState.tabs === 2
      && consoleCommonState.collaborationTabs === 0,
    `Console device overview did not open from its tab: ${JSON.stringify(consoleCommonState)}`
  );
  await evaluate(client, `document.getElementById('consoleManagementOpen').click()`);
  await waitForValue(
    () => evaluate(client, "Boolean(feedbackConfig)"),
    Boolean,
    "feedback collaboration view did not initialize",
    10000,
    100
  );
  const consoleCollaborationState = await evaluate(client, `({
    active: document.querySelector('.console-subtab.active')?.dataset.consoleViewTarget || '',
    commonHidden: Boolean(document.querySelector('#consoleCommonView')?.closest('[hidden]')),
    collaborationVisible: !document.querySelector('#consoleCollaborationView')?.hidden,
    feedbackSubviewVisible: !document.querySelector('#collaborationFeedbackView')?.hidden,
    downloadsSubviewVisible: !document.querySelector('#collaborationDownloadsView')?.hidden,
    nestedTabs: document.querySelectorAll('[data-collaboration-view-target]').length,
    feedbackVisible: document.querySelector('#feedbackPanel')?.getBoundingClientRect().height > 0,
    quotaHidden: Boolean(document.querySelector('#feedbackQuota')?.hidden),
    quotaRendered: document.querySelector('#feedbackQuota')?.getClientRects().length > 0,
    selectedFeedbackView: document.querySelector('#feedbackViewSelect')?.value || '',
    reportVisible: !document.querySelector('#feedbackForm')?.hidden,
    reviewHidden: Boolean(document.querySelector('#feedbackReviewPanel')?.hidden),
    receivedOptionAvailable: !document.querySelector('#feedbackViewSelect option[value="received"]')?.hidden
      && !document.querySelector('#feedbackViewSelect option[value="received"]')?.disabled,
    adminSetupAvailable: Boolean(feedbackConfig?.adminSetupAvailable || feedbackConfig?.adminEnabled)
  })`);
  assert(
    consoleCollaborationState.active === "document"
      && consoleCollaborationState.commonHidden
      && consoleCollaborationState.collaborationVisible
      && consoleCollaborationState.feedbackSubviewVisible
      && consoleCollaborationState.downloadsSubviewVisible
      && consoleCollaborationState.nestedTabs === 0
      && consoleCollaborationState.feedbackVisible
      && consoleCollaborationState.quotaHidden
      && !consoleCollaborationState.quotaRendered
      && consoleCollaborationState.selectedFeedbackView === "report"
      && consoleCollaborationState.reportVisible
      && consoleCollaborationState.reviewHidden
      && consoleCollaborationState.receivedOptionAvailable === consoleCollaborationState.adminSetupAvailable,
    `Console collaboration view is incomplete: ${JSON.stringify(consoleCollaborationState)}`
  );
  const feedbackViewState = await evaluate(client, `(() => {
    const select = document.querySelector('#feedbackViewSelect');
    const received = select?.querySelector('option[value="received"]');
    const available = Boolean(received && !received.hidden && !received.disabled);
    if (available) {
      select.value = 'received';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const receivedState = {
      selected: select?.value || '',
      reportHidden: Boolean(document.querySelector('#feedbackForm')?.hidden),
      receivedVisible: !document.querySelector('#feedbackReviewPanel')?.hidden
    };
    select.value = 'report';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      available,
      receivedState,
      restored: select?.value === 'report'
        && !document.querySelector('#feedbackForm')?.hidden
        && Boolean(document.querySelector('#feedbackReviewPanel')?.hidden)
    };
  })()`);
  assert(
    feedbackViewState.restored
      && (!feedbackViewState.available || (
        feedbackViewState.receivedState.selected === "received"
          && feedbackViewState.receivedState.reportHidden
          && feedbackViewState.receivedState.receivedVisible
      )),
    `Feedback dropdown view switching is incomplete: ${JSON.stringify(feedbackViewState)}`
  );
  const foldedPanels = await evaluate(client, `(() => {
    document.getElementById("consolePluginTools").open = true;
    const toggles = Array.from(document.querySelectorAll('#consoleCollaborationView [data-collaboration-collapse][aria-expanded="false"]'));
    const folded = toggles.filter(t => document.getElementById(t.getAttribute("aria-controls"))?.hidden).map(t => t.id);
    for (const toggle of toggles) toggle.click();
    return folded;
  })()`);
  assert(foldedPanels.join(",") === "downloadMapCollapse,blenderHubCollapse,blenderGithubToggle,feedbackPanelCollapse",
    "Low-frequency panels should start collapsed");
  const feedbackPollingVisibility = await evaluate(client, `(() => {
    const originalConfig = feedbackConfig;
    const originalModule = activeModuleId;
    const originalConsoleView = activeConsoleView;
    const originalFeedbackView = activeFeedbackView;
    const body = document.querySelector('#feedbackPanelBody');
    const originalBodyHidden = Boolean(body?.hidden);
    try {
      feedbackConfig = { ...(feedbackConfig || {}), adminEnabled: true };
      activeModuleId = 'workspace';
      activeConsoleView = 'management';
      activeFeedbackView = 'report';
      if (body) body.hidden = false;
      const report = feedbackInboxPollingAllowed();
      activeFeedbackView = 'received';
      const received = feedbackInboxPollingAllowed();
      if (body) body.hidden = true;
      const collapsed = feedbackInboxPollingAllowed();
      if (body) body.hidden = false;
      activeConsoleView = 'document';
      const common = feedbackInboxPollingAllowed();
      return { report, received, collapsed, common };
    } finally {
      feedbackConfig = originalConfig;
      activeModuleId = originalModule;
      activeConsoleView = originalConsoleView;
      activeFeedbackView = originalFeedbackView;
      if (body) body.hidden = originalBodyHidden;
      renderFeedback();
    }
  })()`);
  assert(
    !feedbackPollingVisibility.report
      && feedbackPollingVisibility.received
      && !feedbackPollingVisibility.collapsed
      && !feedbackPollingVisibility.common,
    `Feedback inbox polling ignores hidden state: ${JSON.stringify(feedbackPollingVisibility)}`
  );
  const collaborationCollapseState = await evaluate(client, `(() => {
    const results = [];
    for (const id of ['githubDownloadsPanel', 'downloadMapPanel', 'blenderHubPanel', 'blenderGithubSharePanel', 'feedbackPanel']) {
      const panel = document.getElementById(id);
      const header = panel?.querySelector(':scope > .panel-head');
      const toggle = panel?.querySelector('[data-collaboration-collapse]');
      const body = toggle?.getAttribute('aria-controls')
        ? document.getElementById(toggle.getAttribute('aria-controls'))
        : null;
      toggle?.click();
      const clickCollapsed = Boolean(
        panel?.classList.contains('collaboration-panel-collapsed')
          && toggle?.getAttribute('aria-expanded') === 'false'
          && body?.hidden
      );
      toggle?.click();
      const clickExpanded = Boolean(
        !panel?.classList.contains('collaboration-panel-collapsed')
          && toggle?.getAttribute('aria-expanded') === 'true'
          && !body?.hidden
      );
      header?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const blankCollapsed = Boolean(
        panel?.classList.contains('collaboration-panel-collapsed')
          && toggle?.getAttribute('aria-expanded') === 'false'
          && body?.hidden
      );
      header?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const blankExpanded = Boolean(
        !panel?.classList.contains('collaboration-panel-collapsed')
          && toggle?.getAttribute('aria-expanded') === 'true'
          && !body?.hidden
      );
      results.push({
        id,
        button: toggle?.tagName === 'BUTTON' && toggle.tabIndex === 0,
        controls: Boolean(body && toggle?.getAttribute('aria-controls') === body.id),
        clickCollapsed,
        clickExpanded,
        blankCollapsed,
        blankExpanded
      });
    }
    const mapPanel = document.querySelector('#downloadMapPanel');
    const selector = document.querySelector('#downloadMapPlugin');
    selector?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    return {
      results,
      controlSafe: !mapPanel?.classList.contains('collaboration-panel-collapsed')
    };
  })()`);
  assert(
    collaborationCollapseState.results.every(result => (
      result.button
        && result.controls
        && result.clickCollapsed
        && result.clickExpanded
        && result.blankCollapsed
        && result.blankExpanded
    ))
      && collaborationCollapseState.controlSafe,
    `Collaboration collapse controls are incomplete: ${JSON.stringify(collaborationCollapseState)}`
  );

  await evaluate(client, `document.querySelector('#githubDownloadsCollapse')?.focus()`);
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13
  });
  const keyboardCollapsed = await evaluate(client, `(() => {
    const toggle = document.querySelector('#githubDownloadsCollapse');
    const body = document.querySelector('#githubDownloadsBody');
    return document.activeElement === toggle && toggle?.getAttribute('aria-expanded') === 'false' && Boolean(body?.hidden);
  })()`);
  await client.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: " ",
    code: "Space",
    windowsVirtualKeyCode: 32,
    nativeVirtualKeyCode: 32
  });
  await client.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: " ",
    code: "Space",
    windowsVirtualKeyCode: 32,
    nativeVirtualKeyCode: 32
  });
  const keyboardExpanded = await evaluate(client, `(() => {
    const toggle = document.querySelector('#githubDownloadsCollapse');
    return toggle?.getAttribute('aria-expanded') === 'true' && !document.querySelector('#githubDownloadsBody')?.hidden;
  })()`);
  assert(keyboardCollapsed && keyboardExpanded, "Collaboration collapse button is not keyboard operable");

  const touchPoint = await evaluate(client, `(() => {
    const toggle = document.querySelector('#downloadMapCollapse');
    toggle?.scrollIntoView({ block: 'center' });
    const rect = toggle?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : null;
  })()`);
  assert(touchPoint, "Collaboration touch target is missing");
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ ...touchPoint, id: 1, radiusX: 1, radiusY: 1, force: 1 }]
  });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await delay(100);
  const touchCollapsed = await evaluate(client, `(() => {
    const toggle = document.querySelector('#downloadMapCollapse');
    return toggle?.getAttribute('aria-expanded') === 'false' && Boolean(document.querySelector('#downloadMapBody')?.hidden);
  })()`);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await evaluate(client, `document.querySelector('#downloadMapCollapse')?.click()`);
  assert(touchCollapsed, "Collaboration collapse button is not touch operable");
  const feedbackImagesState = await evaluate(client, `(() => {
    const originalConfig = feedbackConfig;
    try {
      feedbackConfig = {
        ...(originalConfig || {}),
        maxImages: 4,
        maxImageBytes: 5 * 1024 * 1024,
        maxTotalImageBytes: 12 * 1024 * 1024
      };
      const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      selectFeedbackImages([
        new File([bytes], 'one.png', { type: 'image/png', lastModified: 1 }),
        new File([bytes], 'two.png', { type: 'image/png', lastModified: 2 }),
        new File([bytes], 'three.png', { type: 'image/png', lastModified: 3 })
      ]);
      const before = {
        selected: feedbackImages.length,
        previews: document.querySelectorAll('.feedback-preview-item').length,
        multiple: Boolean(document.querySelector('#feedbackScreenshotInput')?.multiple)
      };
      document.querySelectorAll('.feedback-preview-item .icon-button')[1]?.click();
      return {
        before,
        after: feedbackImages.length,
        remaining: feedbackImages.map(entry => entry.file.name)
      };
    } finally {
      clearFeedbackImages();
      feedbackConfig = originalConfig;
      renderFeedback();
    }
  })()`);
  assert(
    feedbackImagesState.before.selected === 3
      && feedbackImagesState.before.previews === 3
      && feedbackImagesState.before.multiple
      && feedbackImagesState.after === 2
      && feedbackImagesState.remaining.join(',') === 'one.png,three.png',
    `feedback multi-image selection is incomplete: ${JSON.stringify(feedbackImagesState)}`
  );
  const feedbackLimitState = await evaluate(client, `(async () => {
    const originalFetch = window.fetch;
    const originalConfig = feedbackConfig;
    const originalDescription = document.querySelector('#feedbackDescription')?.value || '';
    const originalNotice = feedbackNotice;
    const originalNoticeTone = feedbackNoticeTone;
    const runLimitedSubmit = async payload => {
      setFeedbackLimit(false);
      feedbackConfig = { ...(originalConfig || {}), configured: true, siteKey: '' };
      document.querySelector('#feedbackDescription').value = 'A complete feedback limit behavior test.';
      window.fetch = async input => {
        if (String(input) === '/api/feedback/submit') {
          return new Response(JSON.stringify(payload), {
            status: 429,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return originalFetch(input);
      };
      await submitFeedback({ preventDefault() {} });
      const quota = document.querySelector('#feedbackQuota');
      return {
        visible: !quota?.hidden,
        rendered: quota?.getClientRects().length > 0,
        text: quota?.textContent?.trim() || '',
        sendDisabled: Boolean(document.querySelector('#feedbackSubmit')?.disabled)
      };
    };
    try {
      const burst = await runLimitedSubmit({
        error: 'Too many reports. Please wait a minute.',
        code: 'burst_limit',
        retryAfter: 60,
        limitReached: false
      });
      const daily = await runLimitedSubmit({
        error: 'This device has reached its daily report limit.',
        code: 'daily_limit',
        retryAfter: 3600,
        limitReached: true
      });
      setFeedbackLimit(false);
      renderFeedback();
      const quota = document.querySelector('#feedbackQuota');
      return {
        burst,
        daily,
        hiddenAfterReset: Boolean(quota?.hidden),
        renderedAfterReset: quota?.getClientRects().length > 0
      };
    } finally {
      window.fetch = originalFetch;
      feedbackConfig = originalConfig;
      document.querySelector('#feedbackDescription').value = originalDescription;
      feedbackNotice = originalNotice;
      feedbackNoticeTone = originalNoticeTone;
      setFeedbackLimit(false);
      renderFeedback();
    }
  })()`, true);
  assert(
    !feedbackLimitState.burst.visible
      && !feedbackLimitState.burst.rendered
      && !feedbackLimitState.burst.sendDisabled
      && feedbackLimitState.daily.visible
      && feedbackLimitState.daily.rendered
      && feedbackLimitState.daily.text === "Hit Limit"
      && feedbackLimitState.daily.sendDisabled
      && feedbackLimitState.hiddenAfterReset
      && !feedbackLimitState.renderedAfterReset,
    `feedback daily and burst limits are confused: ${JSON.stringify(feedbackLimitState)}`
  );
  await waitForValue(
    () => evaluate(client, `({
      plugins: downloadMapState?.plugins?.length || 0,
      rows: document.querySelectorAll('#downloadMapEntries .download-map-row').length,
      busy: downloadMapBusy,
      coopReady: Boolean(blenderGithubShareState),
      coopBusy: blenderGithubBusy
    })`),
    value => value.plugins === 2 && value.rows === 4 && !value.busy && value.coopReady && !value.coopBusy,
    "Console Download Map did not initialize",
    30000,
    100
  );
  const consoleDownloadMapState = await evaluate(client, `(async () => {
    const api = await fetch('/api/workspace/download-map', { cache: 'no-store' }).then(response => response.json());
    const selector = document.querySelector('#downloadMapPlugin');
    selector.value = 'rr-helper';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      active: document.querySelector('.console-subtab.active')?.dataset.consoleViewTarget || '',
      commonHidden: Boolean(document.querySelector('#consoleCommonView')?.closest('[hidden]')),
      collaborationVisible: !document.querySelector('#consoleCollaborationView')?.hidden,
      feedbackVisible: !document.querySelector('#collaborationFeedbackView')?.hidden,
      downloadsVisible: !document.querySelector('#collaborationDownloadsView')?.hidden,
      options: Array.from(selector.options).map(option => option.value),
      selected: selector.value,
      name: document.querySelector('#downloadMapPluginName')?.textContent?.trim() || '',
      rows: Array.from(document.querySelectorAll('#downloadMapEntries .download-map-row')).map(row => ({
        target: row.dataset.target,
        unavailable: row.classList.contains('unavailable'),
        buttonDisabled: Boolean(row.querySelector('button')?.disabled),
        value: row.querySelector('.download-map-value')?.textContent?.trim() || ''
      })),
      apiPlugins: api.plugins?.map(plugin => plugin.id) || [],
      hubInsideDownloads: document.querySelector('#blenderHubPanel')?.closest('#collaborationDownloadsView')?.id === 'collaborationDownloadsView',
      coopInsideDownloads: document.querySelector('#blenderGithubSharePanel')?.closest('#collaborationDownloadsView')?.id === 'collaborationDownloadsView',
      coopVisible: document.querySelector('#blenderGithubSharePanel')?.getBoundingClientRect().height > 0,
      blenderTabs: Array.from(document.querySelectorAll('[data-blender-view-target]'), tab => tab.dataset.blenderViewTarget),
      helperViewCount: document.querySelectorAll('#blenderHelperTab, #blenderHelperView').length,
      translatedTitle: document.querySelector('#workspaceTitle')?.textContent?.trim() || '',
      translatedMusicNav: text('musicNav'),
      mojibake: document.body.innerText.match(/[ÃÂâäåæçèï][^\\s]*/g) || []
    };
  })()`, true);
  assert(
    consoleDownloadMapState.active === "document"
      && consoleDownloadMapState.commonHidden
      && consoleDownloadMapState.collaborationVisible
      && consoleDownloadMapState.feedbackVisible
      && consoleDownloadMapState.downloadsVisible
      && consoleDownloadMapState.options.join(",") === "character-designer,rr-helper"
      && consoleDownloadMapState.selected === "rr-helper"
      && consoleDownloadMapState.name === "RR Helper"
      && consoleDownloadMapState.rows.map(row => row.target).join(",") === "repository,source,installed,package"
      && consoleDownloadMapState.rows.every(row => row.unavailable === row.buttonDisabled)
      && consoleDownloadMapState.apiPlugins.join(",") === "character-designer,rr-helper"
      && consoleDownloadMapState.hubInsideDownloads
      && consoleDownloadMapState.coopInsideDownloads
      && consoleDownloadMapState.coopVisible
      && consoleDownloadMapState.blenderTabs.join(",") === "character,builder,document"
      && consoleDownloadMapState.helperViewCount === 0
      && consoleDownloadMapState.translatedTitle === "GitHub 下载"
      && consoleDownloadMapState.translatedMusicNav === "音乐"
      && consoleDownloadMapState.mojibake.length === 0,
    `Console Download Map is incomplete: ${JSON.stringify(consoleDownloadMapState)}`
  );
  const blenderMapJump = await evaluate(client, `(() => {
    document.querySelector('#blenderHubPanel [data-blender-view-jump="builder"]')?.click();
    return {
      module: document.querySelector('.module-link.active')?.dataset.moduleId || '',
      view: document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || '',
      visible: !document.querySelector('#blenderBuilderView')?.hidden
    };
  })()`);
  assert(
    blenderMapJump.module === "blender" && blenderMapJump.view === "builder" && blenderMapJump.visible,
    `Blender Hub map did not open Builder: ${JSON.stringify(blenderMapJump)}`
  );
  await evaluate(client, `(() => {
    activateModule('workspace', false);
    setConsoleWorkspaceView('management', { persist: false });
  })()`);
  await evaluate(client, `(() => {
    document.querySelector('#consoleLocalTools .desktop-layout-panel').open = true;
  })()`);
  await waitForValue(
    () => evaluate(client, `({
      plans: document.querySelectorAll('#desktopLayoutPlan option').length,
      busy: document.querySelector('#desktopLayoutImport')?.disabled || false
    })`),
    value => value.plans > 0 && !value.busy,
    "device-local desktop layout plan did not load",
    10000,
    100
  );
  const desktopHistoryBackoff = await evaluate(client, `(() => {
    const originalSetTimeout = window.setTimeout;
    const originalClearTimeout = window.clearTimeout;
    const originalTimer = desktopLayoutHistoryTimer;
    const originalAttempted = desktopLayoutHistoryRefreshAttempted;
    const originalRetryCount = desktopLayoutHistoryRetryCount;
    const delays = [];
    try {
      window.setTimeout = (_callback, delay) => {
        delays.push(delay);
        return 9000 + delays.length;
      };
      window.clearTimeout = () => {};
      desktopLayoutHistoryTimer = 0;
      desktopLayoutHistoryRefreshAttempted = true;
      desktopLayoutHistoryRetryCount = 0;
      scheduleDesktopLayoutHistoryRetry();
      scheduleDesktopLayoutHistoryRetry();
      desktopLayoutHistoryRetryCount = 100;
      scheduleDesktopLayoutHistoryRetry();
      return {
        delays,
        base: desktopLayoutHistoryRetryBaseMs,
        maximum: desktopLayoutHistoryRetryMaxMs
      };
    } finally {
      window.setTimeout = originalSetTimeout;
      window.clearTimeout = originalClearTimeout;
      desktopLayoutHistoryTimer = originalTimer;
      desktopLayoutHistoryRefreshAttempted = originalAttempted;
      desktopLayoutHistoryRetryCount = originalRetryCount;
    }
  })()`);
  assert(
    desktopHistoryBackoff.delays[0] === desktopHistoryBackoff.base
      && desktopHistoryBackoff.delays[1] === desktopHistoryBackoff.base * 2
      && desktopHistoryBackoff.delays[2] === desktopHistoryBackoff.maximum
      && desktopHistoryBackoff.maximum <= 15 * 60 * 1000,
    `Desktop history retry backoff is unbounded or can hot-loop: ${JSON.stringify(desktopHistoryBackoff)}`
  );
  const desktopLayoutUi = await evaluate(client, `(async () => {
    const response = await fetch('/api/console/desktop-layout', { cache: 'no-store' });
    const api = await response.json();
    const panel = document.querySelector('.desktop-layout-panel');
    desktopLayoutState = api;
    const current = api.plans?.find(plan => plan.source === 'remembered' || plan.source === 'device');
    const history = api.plans?.find(plan => plan.source === 'history');
    if (current) {
      desktopLayoutState.selectedPlan = current.id;
      renderDesktopLayout();
    }
    const currentSaveDisabled = document.querySelector('#desktopLayoutSave')?.disabled;
    if (history) {
      desktopLayoutState.selectedPlan = history.id;
      renderDesktopLayout();
    }
    const historySaveDisabled = document.querySelector('#desktopLayoutSave')?.disabled;
    if (current) {
      desktopLayoutState.selectedPlan = current.id;
      renderDesktopLayout();
    }
    return {
      visible: Boolean(panel && !panel.closest('[data-module-panel]')?.hidden && panel.getBoundingClientRect().height > 0),
      localOnly: api.localOnly,
      plans: api.plans?.length || 0,
      historyPlan: Boolean(history),
      automaticRestore: api.history?.automaticRestore,
      nativeWindowsLayout: api.startup?.nativeWindowsLayout,
      selected: document.querySelector('#desktopLayoutPlan')?.value || '',
      currentSaveDisabled,
      historySaveDisabled,
      importDisabled: document.querySelector('#desktopLayoutImport')?.disabled,
      controls: ['desktopLayoutRestore', 'desktopLayoutSave', 'desktopLayoutImport'].every(id => Boolean(document.getElementById(id))),
      localLabel: document.querySelector('#desktopLayoutLocalOnly')?.textContent?.trim() || '',
      dataDirectory: api.dataDirectory || ''
    };
  })()`, true);
  assert(
    desktopLayoutUi.visible
      && desktopLayoutUi.localOnly
      && desktopLayoutUi.plans >= 2
      && desktopLayoutUi.historyPlan
      && desktopLayoutUi.automaticRestore === false
      && desktopLayoutUi.nativeWindowsLayout
      && desktopLayoutUi.selected
      && !desktopLayoutUi.currentSaveDisabled
      && desktopLayoutUi.historySaveDisabled
      && !desktopLayoutUi.importDisabled
      && desktopLayoutUi.controls
      && desktopLayoutUi.localLabel
      && /CodexControlConsole[\\/]desktop-layout/i.test(desktopLayoutUi.dataDirectory),
    `desktop layout UI is incomplete or not device-local: ${JSON.stringify(desktopLayoutUi)}`
  );
  const requestBodyTimeout = await evaluate(client, `(async () => {
    const originalFetch = window.fetch;
    try {
      window.fetch = async (_path, options = {}) => ({
        ok: true,
        status: 200,
        json: () => new Promise((_resolve, reject) => {
          options.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
        })
      });
      try {
        await requestJson('/api/test-stalled-body', {}, { timeoutMs: 20 });
        return 'completed unexpectedly';
      } catch (error) {
        return error?.message || String(error);
      }
    } finally {
      window.fetch = originalFetch;
    }
  })()`, true);
  assert(requestBodyTimeout === 'request timed out', `JSON response body bypassed request timeout: ${requestBodyTimeout}`);
  const desktopLayoutSelection = await evaluate(client, `(async () => {
    const originalPostJson = postJson;
    const originalState = desktopLayoutState;
    const originalNotice = desktopLayoutNotice;
    const originalTone = desktopLayoutNoticeTone;
    const select = document.querySelector('#desktopLayoutPlan');
    const plans = Array.isArray(originalState?.plans) ? originalState.plans : [];
    const originalId = originalState?.selectedPlan || plans[0]?.id || '';
    const target = plans.find(plan => plan.id !== originalId);
    let requested = '';
    try {
      if (!select || !target) return { originalId, target: '', requested: '', selected: '' };
      desktopLayoutState = { ...originalState, selectedPlan: originalId };
      renderDesktopLayout();
      select.value = target.id;
      postJson = async (path, payload) => {
        if (path !== '/api/console/desktop-layout/select') throw new Error('unexpected endpoint');
        requested = payload?.planId || '';
        return {
          ...desktopLayoutState,
          selectedPlan: requested,
          plans: plans.map(plan => ({ ...plan, selected: plan.id === requested }))
        };
      };
      await selectDesktopLayoutPlan();
      return {
        originalId,
        target: target.id,
        requested,
        selected: desktopLayoutState?.selectedPlan || '',
        rendered: select.value
      };
    } finally {
      postJson = originalPostJson;
      desktopLayoutState = originalState;
      desktopLayoutNotice = originalNotice;
      desktopLayoutNoticeTone = originalTone;
      desktopLayoutBusy = false;
      renderDesktopLayout();
    }
  })()`, true);
  assert(
    desktopLayoutSelection.target
      && desktopLayoutSelection.target !== desktopLayoutSelection.originalId
      && desktopLayoutSelection.requested === desktopLayoutSelection.target
      && desktopLayoutSelection.selected === desktopLayoutSelection.target
      && desktopLayoutSelection.rendered === desktopLayoutSelection.target,
    `Desktop layout selection submitted the stale plan: ${JSON.stringify(desktopLayoutSelection)}`
  );
  const desktopLayoutSaveWarning = await evaluate(client, `(async () => {
    const originalPostJson = postJson;
    const originalConfirm = window.confirm;
    const originalState = desktopLayoutState;
    const originalNotice = desktopLayoutNotice;
    const originalTone = desktopLayoutNoticeTone;
    const originalDetail = desktopLayoutDetail;
    const plan = originalState?.plans?.find(item => item.source !== 'history');
    try {
      if (!plan) return { available: false };
      window.confirm = () => true;
      desktopLayoutState = { ...originalState, selectedPlan: plan.id };
      renderDesktopLayout();
      postJson = async path => {
        if (path !== '/api/console/desktop-layout/save') throw new Error('unexpected endpoint');
        return {
          ...desktopLayoutState,
          historyWarning: 'simulated history storage failure',
          saved: 'saved-layout.json',
          backup: 'backup-layout.json'
        };
      };
      await saveDesktopLayout();
      const status = document.querySelector('#desktopLayoutStatus');
      return {
        available: true,
        notice: desktopLayoutNotice,
        tone: desktopLayoutNoticeTone,
        warning: status?.classList.contains('warning'),
        role: status?.getAttribute('role') || '',
        title: status?.title || ''
      };
    } finally {
      postJson = originalPostJson;
      window.confirm = originalConfirm;
      desktopLayoutState = originalState;
      desktopLayoutNotice = originalNotice;
      desktopLayoutNoticeTone = originalTone;
      desktopLayoutDetail = originalDetail;
      desktopLayoutBusy = false;
      renderDesktopLayout();
    }
  })()`, true);
  assert(
    desktopLayoutSaveWarning.available
      && desktopLayoutSaveWarning.notice.includes('simulated history storage failure')
      && desktopLayoutSaveWarning.tone === 'warning'
      && desktopLayoutSaveWarning.warning
      && desktopLayoutSaveWarning.role === 'status'
      && desktopLayoutSaveWarning.title === desktopLayoutSaveWarning.notice,
    `Desktop layout degraded save was reported as fully successful: ${JSON.stringify(desktopLayoutSaveWarning)}`
  );
  const desktopRollbackUi = await evaluate(client, `(async () => {
    const originalPostJson = postJson;
    const originalConfirm = window.confirm;
    const originalState = desktopLayoutState;
    const originalNotice = desktopLayoutNotice;
    const originalTone = desktopLayoutNoticeTone;
    const originalDetail = desktopLayoutDetail;
    const plan = selectedDesktopLayoutPlan();
    try {
      window.confirm = () => true;
      const run = async healthy => {
        postJson = async path => {
          if (path !== '/api/console/desktop-layout/restore') throw new Error('unexpected endpoint');
          return {
            ...originalState,
            selectedPlan: plan.id,
            rolledBack: true,
            verification: { healthy: false, snapshot: 'failed-snapshot.json' },
            rollback: {
              healthy,
              verification: { snapshot: healthy ? 'rollback-ok.json' : 'rollback-failed.json' }
            }
          };
        };
        desktopLayoutState = { ...originalState, selectedPlan: plan.id };
        desktopLayoutNotice = '';
        desktopLayoutNoticeTone = '';
        desktopLayoutBusy = false;
        renderDesktopLayout();
        await restoreDesktopLayout();
        return {
          notice: desktopLayoutNotice,
          tone: desktopLayoutNoticeTone,
          detail: desktopLayoutDetail,
          warning: document.querySelector('#desktopLayoutStatus')?.classList.contains('warning'),
          danger: document.querySelector('#desktopLayoutStatus')?.classList.contains('danger'),
          role: document.querySelector('#desktopLayoutStatus')?.getAttribute('role') || '',
          title: document.querySelector('#desktopLayoutStatus')?.title || ''
        };
      };
      return {
        healthy: await run(true),
        unhealthy: await run(false),
        healthyText: text('desktopLayoutRolledBack'),
        unhealthyText: text('desktopLayoutRollbackUnhealthy')
      };
    } finally {
      postJson = originalPostJson;
      window.confirm = originalConfirm;
      desktopLayoutState = originalState;
      desktopLayoutNotice = originalNotice;
      desktopLayoutNoticeTone = originalTone;
      desktopLayoutDetail = originalDetail;
      desktopLayoutBusy = false;
      renderDesktopLayout();
    }
  })()`, true);
  assert(
    desktopRollbackUi.healthy.notice === desktopRollbackUi.healthyText
      && desktopRollbackUi.healthy.tone === 'warning'
      && desktopRollbackUi.healthy.warning
      && !desktopRollbackUi.healthy.danger
      && desktopRollbackUi.healthy.role === 'status'
      && desktopRollbackUi.healthy.title === desktopRollbackUi.healthy.notice
      && /rollback-ok\.json$/.test(desktopRollbackUi.healthy.detail)
      && desktopRollbackUi.unhealthy.notice === desktopRollbackUi.unhealthyText
      && desktopRollbackUi.unhealthy.tone === 'danger'
      && desktopRollbackUi.unhealthy.danger
      && desktopRollbackUi.unhealthy.role === 'alert'
      && desktopRollbackUi.unhealthy.title === desktopRollbackUi.unhealthy.notice
      && /rollback-failed\.json$/.test(desktopRollbackUi.unhealthy.detail),
    `Desktop restore rollback status is not clear: ${JSON.stringify(desktopRollbackUi)}`
  );
  await clickModule(client, "workspace");
  await evaluate(client, `(() => {
    setConsoleWorkspaceView('management', { persist: false });
  })()`);

  await waitForValue(
    () => evaluate(client, `({
      count: Array.from(document.querySelectorAll('#blenderGithubProject option')).filter(option => option.value).length,
      busy: document.querySelector('#blenderGithubSharePanel')?.classList.contains('busy') || false
    })`),
    value => value.count > 0 && !value.busy,
    "Pinned Blender projects did not load",
    30000,
    120
  );

  const selectedPinned = await evaluate(client, `(() => {
    const select = document.querySelector('#blenderGithubProject');
    if (!select) return { found: false, values: [] };
    const options = Array.from(select.options);
    const target = options.find(option => option.value);
    if (!target) return { found: false, values: options.map(option => option.value) };
    select.value = target.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return { found: true, value: target.value };
  })()`);
  assert(selectedPinned.found, `No pinned Blender project was listed: ${JSON.stringify(selectedPinned.values)}`);
  await waitForValue(
    () => evaluate(client, `({
      project: document.querySelector('#blenderGithubProject')?.value || '',
      state: document.querySelector('#blenderGithubState')?.dataset.state || '',
      busy: document.querySelector('#blenderGithubSharePanel')?.classList.contains('busy') || false
    })`),
    value => value.project === selectedPinned.value
      && ["cloud", "uninitialized", "initialized", "dirty", "committed", "pendingPush", "behind", "synced", "gitUnavailable"].includes(value.state)
      && !value.busy,
    "Blender GitHub Coop did not load the pinned project",
    20000,
    120
  );
  const shareState = await evaluate(client, `({
    visible: document.querySelector('#blenderGithubSharePanel')?.getBoundingClientRect().height > 0,
    title: document.querySelector('#blenderGithubSharePanel h2')?.textContent?.trim() || '',
    state: document.querySelector('#blenderGithubState')?.dataset.state || '',
    cards: document.querySelectorAll('#blenderGithubBlendCards .blender-github-blend-card').length,
    selectedCards: document.querySelectorAll('#blenderGithubBlendCards .blender-github-blend-card[aria-selected="true"]').length,
    currentFile: document.querySelector('#blenderGithubBlendCards .blender-github-blend-card[aria-selected="true"] strong')?.textContent?.trim() || '',
    currentFileTitle: document.querySelector('#blenderGithubBlendCards .blender-github-blend-card[aria-selected="true"] strong')?.title || '',
    repositoryMarks: Array.from(document.querySelectorAll('#blenderGithubBlendCards .blender-github-file-mark')).map(mark => mark.textContent?.trim() || ''),
    version: document.querySelector('#blenderGithubBlendCards .blender-github-blend-card[aria-selected="true"] .blender-github-version')?.textContent?.trim() || '',
    optionCount: document.querySelectorAll('#blenderGithubProject option[value]').length,
    collectionCount: blenderGithubShareState?.collection?.projects?.length || 0,
    generatedOptions: Array.from(document.querySelectorAll('#blenderGithubProject option')).filter(option => /[\\/](?:assets|records|blend_backups|roundtrip|unityexports)[\\/]/i.test(option.value)).map(option => option.value),
    addVisible: document.querySelector('#blenderGithubAdd')?.getBoundingClientRect().width > 0,
    allDraggable: Array.from(document.querySelectorAll('#blenderGithubBlendCards .blender-github-blend-card')).every(card => card.draggable),
    doubleClickHint: document.querySelector('#blenderGithubBlendCards .blender-github-blend-card')?.title || '',
    refreshText: document.querySelector('#blenderGithubRefresh')?.textContent?.trim() || '',
    refreshFontSize: parseFloat(getComputedStyle(document.querySelector('#blenderGithubRefresh')).fontSize) || 0,
    desktopDisabled: document.querySelector('#blenderGithubDesktop')?.disabled,
    folderDisabled: document.querySelector('#blenderGithubFolder')?.disabled,
    openDisabled: document.querySelector('#blenderGithubOpen')?.disabled,
    workflow: document.querySelector('#blenderGithubWorkflow')?.textContent?.trim() || '',
    workflowState: document.querySelector('#blenderGithubWorkflow')?.dataset.state || '',
    noticeHidden: document.querySelector('#blenderGithubStatus')?.hidden,
    removedControls: ['blenderGithubBranch', 'blenderGithubRemote', 'blenderGithubRepository', 'blenderGithubInitialize', 'blenderGithubCommit', 'blenderGithubPush', 'blenderGithubChanges'].filter(id => document.getElementById(id)).length
  })`);
  assert(shareState.visible, "Blender GitHub Share panel is hidden");
  assert(shareState.title === "GitHub Coop", `GitHub Coop title is missing: ${JSON.stringify(shareState)}`);
  assert(shareState.cards >= 1 && shareState.selectedCards === 1, `blend cards are not ready: ${JSON.stringify(shareState)}`);
  assert(shareState.currentFile && /^https:\/\/github\.com\//i.test(shareState.currentFileTitle), `repository card does not point to GitHub: ${JSON.stringify(shareState)}`);
  assert(shareState.repositoryMarks.length === shareState.cards && shareState.repositoryMarks.every(mark => mark === "GH"), `repository cards have the wrong marker: ${JSON.stringify(shareState)}`);
  assert(shareState.optionCount === shareState.collectionCount, `project picker contains projects outside the saved collection: ${JSON.stringify(shareState)}`);
  assert(shareState.generatedOptions.length === 0, `generated Blender folders entered the project picker: ${JSON.stringify(shareState.generatedOptions)}`);
  assert(shareState.addVisible && shareState.allDraggable && /double-click|双击/i.test(shareState.doubleClickHint), `GitHub Coop project shelf interactions are incomplete: ${JSON.stringify(shareState)}`);
  assert(/^V(?:\d|--)/.test(shareState.version), `compact version is invalid: ${JSON.stringify(shareState)}`);
  assert(shareState.refreshText && shareState.refreshFontSize >= 16, `refresh control is not visible: ${JSON.stringify(shareState)}`);
  assert(shareState.workflow && shareState.workflowState, `collaboration guidance is missing: ${JSON.stringify(shareState)}`);
  const cloudOnlyProject = allowCloudProjects && shareState.state === "cloud";
  assert(
    !shareState.desktopDisabled
      && !shareState.openDisabled
      && (cloudOnlyProject ? shareState.folderDisabled : !shareState.folderDisabled),
    `project links are unavailable: ${JSON.stringify(shareState)}`
  );
  assert(shareState.noticeHidden, `passive Ready text is still visible: ${JSON.stringify(shareState)}`);
  assert(shareState.removedControls === 0, `verbose Git controls are still mounted: ${JSON.stringify(shareState)}`);

  const doubleClickOpen = await evaluate(client, `(async () => {
    const card = document.querySelector('#blenderGithubBlendCards .blender-github-blend-card');
    if (!card) return { found: false };
    const originalFetch = window.fetch;
    let request = null;
    window.fetch = async (input, init = {}) => {
      const url = String(input || '');
      if (url.includes('/api/randomrealm/blender/github-share/desktop')) {
        request = { url, body: JSON.parse(init.body || '{}') };
        return new Response(JSON.stringify({ ok: true, url: card.dataset.repositoryUrl }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return originalFetch(input, init);
    };
    try {
      card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 80));
      return {
        found: true,
        request,
        path: card.dataset.projectPath || '',
        repositoryUrl: card.dataset.repositoryUrl || ''
      };
    } finally {
      window.fetch = originalFetch;
    }
  })()`, true);
  if (!cloudOnlyProject) {
    assert(
      doubleClickOpen.found
        && doubleClickOpen.request?.url.endsWith('/api/randomrealm/blender/github-share/desktop')
        && doubleClickOpen.request?.body?.project === doubleClickOpen.path
        && doubleClickOpen.request?.body?.repositoryUrl === doubleClickOpen.repositoryUrl
        && /^https:\/\/github\.com\//i.test(doubleClickOpen.repositoryUrl),
      `repository card double-click is not wired to GitHub Desktop: ${JSON.stringify(doubleClickOpen)}`
    );
  }

  const cloudCardState = await evaluate(client, `(async () => {
    const originalState = blenderGithubShareState;
    const originalRepository = originalState?.collection?.projects?.[0];
    if (!originalRepository?.repositoryUrl) return { found: false };
    const cloudRepository = {
      ...originalRepository,
      path: '',
      directory: '',
      downloaded: false,
      state: 'cloud'
    };
    const cloudState = {
      ...originalState,
      collection: { projects: [cloudRepository] },
      project: {
        ...originalState.project,
        name: cloudRepository.name,
        path: '',
        directory: '',
        repositoryUrl: cloudRepository.repositoryUrl,
        downloaded: false
      },
      git: {
        ...originalState.git,
        state: 'cloud',
        repositoryWebUrl: cloudRepository.repositoryUrl,
        remoteUrl: cloudRepository.remoteUrl || cloudRepository.repositoryUrl
      }
    };
    const originalFetch = window.fetch;
    let request = null;
    try {
      renderBlenderGithubShare(cloudState);
      const card = document.querySelector('#blenderGithubBlendCards .blender-github-blend-card');
      window.fetch = async (input, init = {}) => {
        const url = String(input || '');
        if (url.includes('/api/randomrealm/blender/github-share/desktop')) {
          request = { url, body: JSON.parse(init.body || '{}') };
          return new Response(JSON.stringify({ ok: true, action: 'clone' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return originalFetch(input, init);
      };
      card?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 80));
      return {
        found: Boolean(card),
        cloud: card?.dataset.downloaded === 'false' && card?.classList.contains('cloud'),
        cloudLabel: card?.querySelector('small')?.textContent?.trim() || '',
        folderDisabled: document.querySelector('#blenderGithubFolder')?.disabled,
        desktopText: document.querySelector('#blenderGithubDesktop')?.textContent?.trim() || '',
        workflowState: document.querySelector('#blenderGithubWorkflow')?.dataset.state || '',
        workflowText: document.querySelector('#blenderGithubWorkflow')?.textContent?.trim() || '',
        request,
        repositoryUrl: cloudRepository.repositoryUrl,
        guideMounted: Boolean(document.querySelector('.blender-github-guide.tutorial-only'))
      };
    } finally {
      window.fetch = originalFetch;
      renderBlenderGithubShare(originalState);
    }
  })()`, true);
  assert(
    cloudCardState.found
      && cloudCardState.cloud
      && cloudCardState.cloudLabel
      && cloudCardState.folderDisabled
      && /download|下载/i.test(cloudCardState.desktopText)
      && cloudCardState.workflowState === 'cloud'
      && cloudCardState.workflowText
      && cloudCardState.guideMounted
      && cloudCardState.request?.url.endsWith('/api/randomrealm/blender/github-share/desktop')
      && cloudCardState.request?.body?.project === cloudCardState.repositoryUrl,
    `cloud repository card is not clone-ready: ${JSON.stringify(cloudCardState)}`
  );

  const behindState = await evaluate(client, `(() => {
    const originalState = blenderGithubShareState;
    const simulated = {
      ...originalState,
      project: {
        ...originalState.project,
        path: originalState.project.path || "D:/Blender/Projects/Blender Projects",
        directory: originalState.project.directory || "D:/Blender/Projects/Blender Projects",
        downloaded: true
      },
      git: {
        ...originalState.git,
        state: 'behind',
        behind: 2,
        ahead: 0,
        dirty: false,
        changedCount: 0,
        remoteCheck: { attempted: true, ok: true, error: '' }
      }
    };
    try {
      renderBlenderGithubShare(simulated);
      return {
        workflowState: document.querySelector('#blenderGithubWorkflow')?.dataset.state || '',
        workflowText: document.querySelector('#blenderGithubWorkflow')?.textContent?.trim() || '',
        desktopText: document.querySelector('#blenderGithubDesktop')?.textContent?.trim() || '',
        desktopTitle: document.querySelector('#blenderGithubDesktop')?.title || ''
      };
    } finally {
      renderBlenderGithubShare(originalState);
    }
  })()`);
  assert(
    behindState.workflowState === 'behind'
      && /2/.test(behindState.workflowText)
      && /update|更新/i.test(behindState.desktopText)
      && /pull/i.test(behindState.desktopTitle),
    `remote update guidance is incomplete: ${JSON.stringify(behindState)}`
  );

  const collapseState = await evaluate(client, `(() => {
    const panel = document.querySelector('#blenderGithubSharePanel');
    const header = panel?.querySelector(':scope > .panel-head');
    const toggle = document.querySelector('#blenderGithubToggle');
    const body = document.querySelector('#blenderGithubBody');
    header?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const blankCollapsed = Boolean(body?.hidden) && toggle?.getAttribute('aria-expanded') === 'false';
    header?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const blankExpanded = !body?.hidden && toggle?.getAttribute('aria-expanded') === 'true';
    toggle?.click();
    const collapsed = Boolean(body?.hidden) && toggle?.getAttribute('aria-expanded') === 'false';
    toggle?.click();
    return {
      blankCollapsed,
      blankExpanded,
      collapsed,
      expanded: !body?.hidden && toggle?.getAttribute('aria-expanded') === 'true'
    };
  })()`);
  assert(
    collapseState.blankCollapsed && collapseState.blankExpanded && collapseState.collapsed && collapseState.expanded,
    `GitHub Coop collapse behavior is broken: ${JSON.stringify(collapseState)}`
  );

  const lazyState = await evaluate(client, `({
    musicCards: document.querySelectorAll('.music-dock .track-card').length,
    wallpaperCards: document.querySelectorAll('.wallpaper-card').length,
    imageSource: document.querySelector('#steamworkImageFrame')?.getAttribute('src') || ''
  })`);
  assert(lazyState.musicCards === 0, "music data loaded before the Music module was opened");
  assert(lazyState.wallpaperCards === 0, "wallpaper data loaded before the Wallpaper module was opened");
  assert(lazyState.imageSource === "", "Image data loaded before the Steamwork module was opened");

  if (process.env.CONSOLE_UI_SCREENSHOT) {
    if (["light", "dark"].includes(process.env.CONSOLE_UI_THEME || "")) {
      await evaluate(client, `setTheme(${JSON.stringify(process.env.CONSOLE_UI_THEME)}, { record: false })`);
    }
    const screenshotModule = process.env.CONSOLE_UI_SCREENSHOT_MODULE || "workspace";
    await clickModule(client, screenshotModule);
    if (screenshotModule === "workspace") {
      await evaluate(client, `(() => {
        setConsoleWorkspaceView('management', { persist: false });
      })()`);
    }
    const screenshotBlenderView = process.env.CONSOLE_UI_SCREENSHOT_BLENDER_VIEW || "";
    if (screenshotModule === "blender" && ["character", "builder"].includes(screenshotBlenderView)) {
      await checkBlenderTransition(client, screenshotBlenderView);
    }
    if (process.env.CONSOLE_UI_THEME) {
      await evaluate(client, `(() => {
        const target = ${JSON.stringify(process.env.CONSOLE_UI_THEME)};
        if (document.documentElement.dataset.theme !== target) document.querySelector('#themeToggle')?.click();
      })()`);
      await delay(120);
    }
    if (process.env.CONSOLE_UI_TUTORIAL === "true") {
      await evaluate(client, `(() => {
        if (!document.documentElement.classList.contains('tutorial-mode')) {
          document.querySelector('#tutorialModeToggle')?.click();
        }
      })()`);
    }
    if (process.env.CONSOLE_UI_SCREENSHOT_CLOUD === "true") {
      await evaluate(client, `(() => {
        const repository = blenderGithubShareState?.collection?.projects?.[0];
        if (!repository) return;
        const cloudRepository = { ...repository, path: '', directory: '', downloaded: false, state: 'cloud' };
        renderBlenderGithubShare({
          ...blenderGithubShareState,
          collection: { projects: [cloudRepository] },
          project: {
            ...blenderGithubShareState.project,
            name: cloudRepository.name,
            path: '',
            directory: '',
            repositoryUrl: cloudRepository.repositoryUrl,
            downloaded: false
          },
          git: {
            ...blenderGithubShareState.git,
            state: 'cloud',
            repositoryWebUrl: cloudRepository.repositoryUrl,
            remoteUrl: cloudRepository.remoteUrl || cloudRepository.repositoryUrl
          }
        });
      })()`);
    }
    const screenshotSelector = process.env.CONSOLE_UI_SCREENSHOT_SELECTOR || "#blenderGithubSharePanel";
    await evaluate(client, `document.querySelector(${JSON.stringify(screenshotSelector)})?.scrollIntoView({ block: 'start' })`);
    await delay(180);
    const screenshot = await client.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false
    });
    writeFileSync(process.env.CONSOLE_UI_SCREENSHOT, Buffer.from(screenshot.data, "base64"));
  }

  await clickModule(client, "blender");
  await evaluate(client, `setBlenderWorkspaceView('character', { animate: false, persist: false })`);

  const cleanMusicTitles = await evaluate(client, `[
    displayTrackName("Airborne"),
    displayTrackName("A8 - Airborne"),
    displayTrackName("Asphalt 8 Airborne - Airborne - Official Soundtrack")
  ]`);
  assert(
    JSON.stringify(cleanMusicTitles) === JSON.stringify(["Airborne", "Airborne", "Airborne"]),
    `legacy A8 branding remains in music titles: ${JSON.stringify(cleanMusicTitles)}`
  );

  const characterBackground = await evaluate(client, `(() => {
    const style = getComputedStyle(document.body, '::before');
    return [style.position, style.width, style.height, style.backgroundImage, style.backgroundSize];
  })()`);

  await checkBlenderTransition(client, "builder");
  const builderBackground = await evaluate(client, `(() => {
    const style = getComputedStyle(document.body, '::before');
    return [style.position, style.width, style.height, style.backgroundImage, style.backgroundSize];
  })()`);
  assert(JSON.stringify(characterBackground) === JSON.stringify(builderBackground), "Blender views use different page backgrounds");
  await checkBlenderTransition(client, "character");
  const characterViewState = await evaluate(client, `({
    active: document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || '',
    panelVisible: !document.querySelector('#referenceViewPanel')?.closest('[data-blender-view]')?.hidden,
    promptBuilderCount: document.querySelectorAll('.blender-prompt-panel').length,
    projectOptions: document.querySelectorAll('#referenceViewProject option').length,
    project: document.querySelector('#referenceViewProject')?.value || '',
    builderProject: document.querySelector('#randomRealmBlenderProject')?.value || '',
    projectPath: document.querySelector('#referenceViewProjectPath')?.textContent?.trim() || ''
  })`);
  assert(
    characterViewState.active === "character"
      && characterViewState.panelVisible
      && characterViewState.promptBuilderCount === 0,
    `Character Designer view is incomplete: ${JSON.stringify(characterViewState)}`
  );
  assert(
    characterViewState.projectOptions > 0
      && characterViewState.project
      && characterViewState.project === characterViewState.builderProject
      && characterViewState.projectPath === characterViewState.project,
    `Character Designer project selection is not synchronized: ${JSON.stringify(characterViewState)}`
  );
  await clickModule(client, "music");
  await waitForValue(
    () => evaluate(client, `({
      cards: document.querySelectorAll('.music-dock .track-card').length,
      empty: document.querySelectorAll('.music-dock .music-tier-empty').length
    })`),
    value => value.cards > 0 || (allowEmptyMedia && value.empty > 0),
    "Music did not load on first open",
    10000
  );
  const musicCardTitles = await evaluate(client, `
    Array.from(document.querySelectorAll('.music-dock .track-card .track-body strong'), node => node.textContent.trim())
  `);
  assert(musicCardTitles.includes("Airborne"), "Airborne card title is missing");
  assert(musicCardTitles.includes("Ma rose éternelle"), "Ma rose éternelle card title is missing");
  assert(!musicCardTitles.some(title => /^A8\s*-/i.test(title)), `legacy A8 card title remains: ${JSON.stringify(musicCardTitles)}`);
  const musicGlyphState = await evaluate(client, `(() => {
    renderMusic();
    const markers = Array.from(document.querySelectorAll('.music-dock .track-marker'), node => node.textContent);
    const metadata = Array.from(document.querySelectorAll('.music-dock .track-body span'), node => node.textContent);
    const workspaceText = document.querySelector('.music-workspace')?.textContent || '';
    return {
      markers,
      metadata,
      art: document.querySelector('#nowPlayingArt')?.textContent || '',
      playPause: document.querySelector('#playPauseTrack')?.textContent || '',
      hasMojibake: workspaceText.includes('\u00c2\u00b7')
        || workspaceText.includes('\u00c3\u00d7')
        || workspaceText.includes('\u00e2')
    };
  })()`);
  assert(
    musicGlyphState.markers.length > 0
      && musicGlyphState.markers.every(glyph => glyph === '\u25b6' || glyph === '\u266b')
      && musicGlyphState.metadata.every(value => value.includes('\u00b7'))
      && musicGlyphState.art === '\u266b'
      && (musicGlyphState.playPause === '\u25b6' || musicGlyphState.playPause === '\u275a\u275a')
      && !musicGlyphState.hasMojibake,
    `music glyph encoding is broken: ${JSON.stringify(musicGlyphState)}`
  );
  const expectedMusicCalibrations = JSON.parse(readFileSync(join(projectRoot, "music-loudness.json"), "utf8")).tracks;
  const musicLoudnessState = await evaluate(client, `(() => {
    const expectedCalibrations = ${JSON.stringify(expectedMusicCalibrations)};
    const reference = tracks.find(track => track.name === "Luminescence");
    const quiet = tracks.find(track => track.name === "Liquid Roller");
    const gentle = tracks.find(track => track.name === "Ma rose éternelle");
    setTrackVolume(1 / 3, { persist: false, immediate: true });
    applyTrackLoudnessCalibration(quiet, { immediate: true });
    const graphReady = ensureMusicAudioGraph();
    return {
      trackCount: tracks.length,
      calibratedCount: tracks.filter(track => Number.isFinite(Number(track.loudnessGainDb))).length,
      builtInCalibrations: Object.keys(expectedCalibrations).map(name => {
        const matches = tracks.filter(track => track.name === name);
        return { name, matches: matches.length, gainDb: matches[0]?.loudnessGainDb ?? null };
      }),
      referenceGainDb: trackLoudnessGainDb(reference),
      quietGainDb: trackLoudnessGainDb(quiet),
      gentleGainDb: trackLoudnessGainDb(gentle),
      graphReady,
      userGain: musicUserGainNode?.gain?.value ?? null,
      calibrationGain: musicCalibrationGainNode?.gain?.value ?? null,
      limiterThreshold: musicLimiterNode?.threshold?.value ?? null,
      elementVolume: els.audioPlayer.volume
    };
  })()`);
  assert(
    musicLoudnessState.builtInCalibrations.length === Object.keys(expectedMusicCalibrations).length
      && musicLoudnessState.builtInCalibrations.every(row => row.matches === 1
        && typeof row.gainDb === "number"
        && Number.isFinite(row.gainDb)
        && row.gainDb === expectedMusicCalibrations[row.name].gainDb),
    `not every built-in track is calibrated: ${JSON.stringify(musicLoudnessState)}`
  );
  assert(
    musicLoudnessState.referenceGainDb === 0
      && musicLoudnessState.quietGainDb === 10.41
      && musicLoudnessState.gentleGainDb === 4.62,
    `track calibration values are wrong: ${JSON.stringify(musicLoudnessState)}`
  );
  assert(
    musicLoudnessState.graphReady
      && Math.abs(musicLoudnessState.userGain - (1 / 3)) < 0.001
      && Math.abs(musicLoudnessState.calibrationGain - (10 ** (10.41 / 20))) < 0.01
      && musicLoudnessState.limiterThreshold === -1
      && musicLoudnessState.elementVolume === 1,
    `Web Audio loudness chain is not configured correctly: ${JSON.stringify(musicLoudnessState)}`
  );
  const nativePlaybackState = await evaluate(client, `(async () => {
    const item = tracks.find(track => track.name === "Liquid Roller");
    if (!item) return { error: "missing track" };
    musicNotice = "";
    await playTrack(item, { restartIfCurrent: true });
    for (let attempt = 0; attempt < 40 && els.audioPlayer.paused && !musicNotice; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const state = {
      paused: els.audioPlayer.paused,
      duration: els.audioPlayer.duration,
      readyState: els.audioPlayer.readyState,
      networkState: els.audioPlayer.networkState,
      source: els.audioPlayer.currentSrc,
      mediaError: els.audioPlayer.error?.message || "",
      notice: musicNotice
    };
    musicPlaybackRequestId += 1;
    els.audioPlayer.pause();
    return state;
  })()`, true, true);
  assert(
    !nativePlaybackState.error
      && !nativePlaybackState.paused
      && nativePlaybackState.duration > 120
      && nativePlaybackState.readyState >= 2
      && nativePlaybackState.source.includes("/music/")
      && !nativePlaybackState.mediaError
      && !nativePlaybackState.notice,
    `native Liquid Roller playback failed: ${JSON.stringify(nativePlaybackState)}`
  );
  const currentTrackReplayState = await evaluate(client, `(async () => {
    const item = tracks.find(track => track.name === "Luminescence");
    if (!item) return { error: "missing track" };
    const url = new URL(item.url, window.location.href).href;
    if (els.audioPlayer.src !== url) {
      els.audioPlayer.src = item.url;
      els.audioPlayer.load();
    }
    if (els.audioPlayer.readyState < 1) {
      await new Promise(resolve => {
        const finish = () => resolve();
        els.audioPlayer.addEventListener("loadedmetadata", finish, { once: true });
        els.audioPlayer.addEventListener("error", finish, { once: true });
        setTimeout(finish, 5000);
      });
    }
    if (!(els.audioPlayer.duration > 4)) return { error: "metadata unavailable" };
    const nativePlay = els.audioPlayer.play;
    els.audioPlayer.play = () => Promise.resolve();
    try {
      els.audioPlayer.currentTime = 2;
      await playTrack(item);
      const resumedAt = els.audioPlayer.currentTime;
      els.audioPlayer.currentTime = 2;
      await playTrack(item, { restartIfCurrent: true });
      return { resumedAt, restartedAt: els.audioPlayer.currentTime };
    } finally {
      els.audioPlayer.play = nativePlay;
    }
  })()`, true);
  assert(
    !currentTrackReplayState.error
      && currentTrackReplayState.resumedAt > 1.5
      && currentTrackReplayState.restartedAt < 0.1,
    `current track click does not restart cleanly: ${JSON.stringify(currentTrackReplayState)}`
  );
  const playbackInterruptionState = await evaluate(client, `(async () => {
    const item = tracks.find(track => track.name === "Luminescence");
    if (!item) return { error: "missing track" };
    const nativePlay = els.audioPlayer.play;
    try {
      musicNotice = "";
      els.audioPlayer.play = () => Promise.reject(new DOMException(
        "The play() request was interrupted by a call to pause().",
        "AbortError"
      ));
      await playTrack(item);
      const interruptionNotice = musicNotice;

      musicNotice = "";
      els.audioPlayer.play = () => Promise.reject(new DOMException(
        "The audio resource could not be decoded.",
        "NotSupportedError"
      ));
      await playTrack(item);
      return { interruptionNotice, genuineNotice: musicNotice };
    } finally {
      els.audioPlayer.play = nativePlay;
    }
  })()`, true);
  assert(
    !playbackInterruptionState.error
      && playbackInterruptionState.interruptionNotice === ""
      && playbackInterruptionState.genuineNotice.includes("could not be decoded"),
    `playback interruption handling is wrong: ${JSON.stringify(playbackInterruptionState)}`
  );
  const unavailableSourceRecovery = await evaluate(client, `(async () => {
    const item = tracks.find(track => track.name === "Liquid Roller");
    if (!item) return { error: "missing track" };
    const nativeLoad = els.audioPlayer.load;
    const nativePlay = els.audioPlayer.play;
    let loadCount = 0;
    els.audioPlayer.src = item.url;
    Object.defineProperty(els.audioPlayer, "networkState", {
      configurable: true,
      value: HTMLMediaElement.NETWORK_NO_SOURCE
    });
    els.audioPlayer.load = () => { loadCount += 1; };
    els.audioPlayer.play = () => Promise.resolve();
    try {
      await playTrack(item);
      return { loadCount, notice: musicNotice };
    } finally {
      delete els.audioPlayer.networkState;
      els.audioPlayer.load = nativeLoad;
      els.audioPlayer.play = nativePlay;
    }
  })()`, true);
  assert(
    !unavailableSourceRecovery.error
      && unavailableSourceRecovery.loadCount === 1
      && unavailableSourceRecovery.notice === "",
    `an unavailable current source is not reloaded: ${JSON.stringify(unavailableSourceRecovery)}`
  );
  const roseLyrics = await evaluate(client, `(async () => {
    const item = tracks.find(track => track.name === "Ma rose éternelle");
    if (!item) return null;
    const variants = {};
    for (const option of item.lyricsLanguages || []) {
      const response = await fetch(option.lyricsUrl, { cache: "no-store" });
      if (!response.ok) return { error: "HTTP " + response.status + " for " + option.code };
      const parsed = parseLyricsText(await response.text(), option.lyricsType || "lrc");
      const textLines = parsed.lines.filter(line => line.text);
      variants[option.code] = {
        synced: parsed.synced,
        count: textLines.length,
        first: textLines[0]?.text || "",
        last: textLines.at(-1)?.text || ""
      };
    }

    musicLyricsLanguagePreferences = {};
    localStorage.removeItem(storageKeys.lyricsLanguages);
    setSelectedTrackPath(item.path, { preload: false });
    renderMusic();
    await loadLyricsForTrack(selectedTrack());
    const art = document.querySelector("#nowPlayingArt");
    const card = document.querySelector("#nowPlayingCard");
    if (!card || !art || !card.contains(art)) throw new Error("current playing card does not contain its artwork button");
    const snapshot = () => ({
      language: art?.dataset.lyricsLanguage || "",
      first: musicLyricsLines.find(line => line.text)?.text || "",
      last: [...musicLyricsLines].reverse().find(line => line.text)?.text || ""
    });
    const waitForLanguage = async code => {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const state = snapshot();
        if (state.language === code && state.first === variants[code]?.first && state.last === variants[code]?.last) return state;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      return snapshot();
    };
    const originalCycle = cycleNowPlayingLyricsLanguage;
    const originalLanguages = item.lyricsLanguages;
    const originalArtChildren = Array.from(art.childNodes);
    const originalTimingContext = {
      lineIndex: lyricsTimingContextLineIndex,
      clickCount: lyricsTimingContextClickCount,
      lastAt: lyricsTimingContextLastAt
    };
    const cover = document.createElement("span");
    const image = document.createElement("img");
    image.alt = "Isolated test cover";
    image.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
    cover.append(image);
    const targets = [
      { name: "note button", node: art, cover: false },
      { name: "cover button", node: art, cover: true },
      { name: "nested cover image", node: image, cover: true },
      { name: "song title", node: document.querySelector("#currentTrackName") },
      { name: "metadata", node: document.querySelector("#currentTrackMeta") },
      { name: "card blank", node: card }
    ];
    const prepareTarget = target => {
      if (target.cover === true) art.replaceChildren(cover);
      if (target.cover === false) art.replaceChildren(...originalArtChildren);
      if (!target.node || !card.contains(target.node)) throw new Error("missing card target: " + target.name);
      return target.node;
    };
    let cycleCalls = 0;
    const bubbling = [], nativeMenus = [], adjacent = [];
    // Count real calls while keeping the actual language loading and preference logic.
    // This catches duplicate listeners on the artwork child and its card parent.
    cycleNowPlayingLyricsLanguage = (...args) => { cycleCalls += 1; return originalCycle(...args); };
    const cycle = async (expectedLanguage, target = targets[0], shiftKey = false) => {
      const before = snapshot(), beforeCalls = cycleCalls;
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, shiftKey });
      const nativeMenuAllowed = prepareTarget(target).dispatchEvent(event);
      const after = await waitForLanguage(expectedLanguage);
      bubbling.push({ target: target.name, shiftKey, before: before.language, expectedLanguage, ...after,
        cycleCalls: cycleCalls - beforeCalls, defaultPrevented: event.defaultPrevented, nativeMenuAllowed });
      return after;
    };
    try {
      const sequence = [snapshot(), await cycle("en"), await cycle("zh"), await cycle("fr"), await cycle("zh", targets[0], true)];
      const languages = ["fr", "en", "zh"];
      for (const shiftKey of [false, true]) for (const target of targets) {
        const index = languages.indexOf(snapshot().language);
        const expected = languages[(index + (shiftKey ? -1 : 1) + languages.length) % languages.length];
        await cycle(expected, target, shiftKey);
      }
      for (const options of [[], originalLanguages.slice(0, 1)]) {
        item.lyricsLanguages = options;
        for (const shiftKey of [false, true]) for (const target of targets) {
          const before = snapshot(), beforeCalls = cycleCalls;
          const preferenceBefore = localStorage.getItem(storageKeys.lyricsLanguages);
          const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, shiftKey });
          const nativeMenuAllowed = prepareTarget(target).dispatchEvent(event);
          nativeMenus.push({ target: target.name, optionCount: options.length, shiftKey,
            cycleCalls: cycleCalls - beforeCalls, defaultPrevented: event.defaultPrevented, nativeMenuAllowed,
            lyricsUnchanged: JSON.stringify(before) === JSON.stringify(snapshot()),
            preferenceUnchanged: preferenceBefore === localStorage.getItem(storageKeys.lyricsLanguages) });
        }
      }
      item.lyricsLanguages = originalLanguages;
      for (const selector of ["#playPauseTrack", "#trackSeek", "#trackVolume", "#nowPlayingLyricsList", "#nowPlayingLyricsList .music-lyrics-line:not(.rest)", "#nowPlayingLyricsList .lyric-sentence-text"]) {
        const node = document.querySelector(selector);
        if (!node || card.contains(node)) throw new Error("adjacent control is missing or inside the language card: " + selector);
        const before = snapshot(), beforeCalls = cycleCalls;
        const preferenceBefore = localStorage.getItem(storageKeys.lyricsLanguages);
        node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
        adjacent.push({ selector, cycleCalls: cycleCalls - beforeCalls,
          lyricsUnchanged: JSON.stringify(before) === JSON.stringify(snapshot()),
          preferenceUnchanged: preferenceBefore === localStorage.getItem(storageKeys.lyricsLanguages) });
      }
      return {
        order: originalLanguages.map(option => option.code), variants, sequence, bubbling, nativeMenus, adjacent,
        saved: JSON.parse(localStorage.getItem(storageKeys.lyricsLanguages) || "{}")?.[item.path] || ""
      };
    } finally {
      cycleNowPlayingLyricsLanguage = originalCycle;
      item.lyricsLanguages = originalLanguages;
      art.replaceChildren(...originalArtChildren);
      lyricsTimingContextLineIndex = originalTimingContext.lineIndex;
      lyricsTimingContextClickCount = originalTimingContext.clickCount;
      lyricsTimingContextLastAt = originalTimingContext.lastAt;
    }
  })()`, true);
  assert(JSON.stringify(roseLyrics?.order) === JSON.stringify(["fr", "en", "zh"]), `lyric language order is incorrect: ${JSON.stringify(roseLyrics)}`);
  assert(Object.values(roseLyrics.variants).every(item => item.synced && item.count === 37), `multilingual lyrics are incomplete: ${JSON.stringify(roseLyrics.variants)}`);
  assert(roseLyrics.variants.fr.first === "Sous la lune pâle de Montmartre,", "French lyrics are incorrect");
  assert(roseLyrics.variants.en.first === "Beneath the pale moon of Montmartre,", "English lyrics are incorrect");
  assert(roseLyrics.variants.zh.first === "在蒙马特高地苍白的月光之下，", "Chinese lyrics are incorrect");
  assert(
    JSON.stringify(roseLyrics.sequence.map(item => item.language)) === JSON.stringify(["fr", "en", "zh", "fr", "zh"]),
    `right-click lyric language cycle is incorrect: ${JSON.stringify(roseLyrics.sequence)}`
  );
  assert(
    roseLyrics.bubbling.length === 16
      && roseLyrics.bubbling.every(sample => sample.cycleCalls === 1 && sample.defaultPrevented && !sample.nativeMenuAllowed
        && sample.language === sample.expectedLanguage && sample.language !== sample.before
        && sample.first === roseLyrics.variants[sample.language]?.first && sample.last === roseLyrics.variants[sample.language]?.last),
    `card right-click must bubble and switch exactly once to the matching lyrics: ${JSON.stringify(roseLyrics.bubbling)}`
  );
  for (const target of ["note button", "cover button", "nested cover image", "song title", "metadata", "card blank"]) {
    assert(
      [false, true].every(shiftKey => roseLyrics.bubbling.some(sample => sample.target === target && sample.shiftKey === shiftKey)),
      `card language cycle did not cover forward/Shift reverse on ${target}`
    );
  }
  assert(
    roseLyrics.nativeMenus.length === 24
      && roseLyrics.nativeMenus.every(sample => sample.cycleCalls === 0 && !sample.defaultPrevented && sample.nativeMenuAllowed
        && sample.lyricsUnchanged && sample.preferenceUnchanged),
    `zero/single-language cards must preserve the native context menu: ${JSON.stringify(roseLyrics.nativeMenus)}`
  );
  assert(
    roseLyrics.adjacent.length === 6
      && roseLyrics.adjacent.every(sample => sample.cycleCalls === 0 && sample.lyricsUnchanged && sample.preferenceUnchanged),
    `playback controls and lyric timing targets must not cycle languages: ${JSON.stringify(roseLyrics.adjacent)}`
  );
  assert(roseLyrics.saved === "zh", `lyric language preference was not saved: ${JSON.stringify(roseLyrics)}`);
  const lyricPanelClick = await evaluate(client, `(async () => {
    const item = selectedTrack();
    await loadLyricsForTrack(item);
    const art = document.querySelector("#nowPlayingArt");
    const panel = document.querySelector("#nowPlayingLyricsPanel");
    const isOpen = () => Boolean(panel && !panel.hidden);
    const before = isOpen();
    art.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
    const afterSingleClick = isOpen();
    art.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 2 }));
    const afterDoubleClickTail = isOpen();
    art.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 1 }));
    for (let attempt = 0; attempt < 80 && !isOpen(); attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    return { before, afterSingleClick, afterDoubleClickTail, afterReopen: isOpen() };
  })()`, true);
  assert(
    lyricPanelClick.before && !lyricPanelClick.afterSingleClick && !lyricPanelClick.afterDoubleClickTail && lyricPanelClick.afterReopen,
    `single-click lyric panel toggle is incorrect: ${JSON.stringify(lyricPanelClick)}`
  );

  await clickModule(client, "wallpaper");
  await waitForValue(
    () => evaluate(client, "document.querySelectorAll('.wallpaper-card').length"),
    value => value > 0,
    "wallpapers did not load on first open",
    10000
  );

  await clickModule(client, "steamwork");
  await waitForValue(
    () => evaluate(client, `(() => {
      const frame = document.querySelector('#steamworkImageFrame');
      return { ready: frame?.dataset.ready || '', connected: frame?.contentDocument?.querySelector('#rootSummary')?.dataset.connected || '' };
    })()`),
    value => value?.ready === "true" && ["true", "false"].includes(value?.connected),
    "Steamwork Image catalogue did not load in its inline panel on first open",
    30000
  );

  const layoutState = await evaluate(client, `({
    viewportWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    errors: window.__consoleCheckErrors || []
  })`);
  assert(layoutState.scrollWidth <= layoutState.viewportWidth, "page has horizontal overflow");
  assert(layoutState.errors.length === 0, `page reported errors: ${layoutState.errors.join("; ")}`);

  await clickModule(client, "blender");
  await waitForValue(
    () => evaluate(client, "document.querySelector('#blenderGithubState')?.dataset.state || ''"),
    value => ["cloud", "uninitialized", "initialized", "dirty", "committed", "pendingPush", "behind", "synced", "gitUnavailable"].includes(value),
    "Blender GitHub Share did not restore after returning to Blender",
    10000
  );

  await client.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: false
  });
  await delay(120);
  const narrowLayout = await evaluate(client, `({
    viewportWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    shellWidth: document.querySelector('.app-shell')?.getBoundingClientRect().width || 0,
    subnavWidth: document.querySelector('.blender-subnav')?.getBoundingClientRect().width || 0,
    verticalNavLabels: Array.from(document.querySelectorAll('.module-link')).filter(element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.writingMode !== 'horizontal-tb'
        || style.whiteSpace !== 'nowrap'
        || style.wordBreak !== 'keep-all'
        || rect.height > 40;
    }).map(element => element.textContent?.trim() || element.dataset.moduleId),
    overflowers: Array.from(document.querySelectorAll('body *')).map(element => {
      const rect = element.getBoundingClientRect();
      return {
        tag: element.tagName,
        id: element.id || '',
        className: String(element.className || '').slice(0, 120),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        scrollWidth: element.scrollWidth
      };
    }).filter(item => item.left < -1 || item.right > document.documentElement.clientWidth + 1).slice(0, 20)
  })`);
  assert(narrowLayout.scrollWidth <= narrowLayout.viewportWidth, `narrow layout has horizontal overflow: ${JSON.stringify(narrowLayout)}`);
  assert(narrowLayout.shellWidth <= narrowLayout.viewportWidth, `app shell exceeds the narrow viewport: ${JSON.stringify(narrowLayout)}`);
  assert(narrowLayout.verticalNavLabels.length === 0, `module labels turned vertical: ${JSON.stringify(narrowLayout)}`);

  await evaluate(client, `(async () => {
    const defaults = ${JSON.stringify(releaseDefaults.modules)};
    activeModuleId = defaults.lastModule;
    localStorage.clear();
    localStorage.setItem('codexControl.moduleOrder.v1', JSON.stringify(defaults.order));
    localStorage.setItem('codexControl.moduleArchive.v1', JSON.stringify(defaults.archive));
    localStorage.setItem('codexControl.moduleDeepArchive.v1', JSON.stringify(defaults.deepArchive));
    localStorage.setItem('codexControl.moduleDeleted.v1', JSON.stringify(defaults.deleted));
    localStorage.setItem('codexControl.lastModule.v1', defaults.lastModule);
    await fetch('/api/console/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(defaults)
    });
  })()`, true);
  await client.send("Page.navigate", { url: new URL("index.html?edition=public", baseUrl).href });
  await waitForDocument(client);
  await waitForValue(
    () => evaluate(client, "document.body?.dataset.consoleEdition || ''"),
    value => value === "public",
    "public edition did not initialize"
  );
  const publicState = await evaluate(client, `({
    active: document.querySelector('.module-link.active')?.dataset.moduleId || '',
    visible: Array.from(document.querySelectorAll('.module-link')).map(item => item.dataset.moduleId),
    order: JSON.parse(localStorage.getItem('codexControl.moduleOrder.v1') || '[]'),
    archived: JSON.parse(localStorage.getItem('codexControl.moduleArchive.v1') || '[]'),
    deepArchived: JSON.parse(localStorage.getItem('codexControl.moduleDeepArchive.v1') || '[]'),
    deleted: JSON.parse(localStorage.getItem('codexControl.moduleDeleted.v1') || '[]'),
    lastModule: localStorage.getItem('codexControl.lastModule.v1') || '',
    feedbackPanel: Boolean(document.querySelector('#feedbackPanel')),
    feedbackStatus: document.querySelector('#feedbackStatus')?.textContent?.trim() || '',
    viewportWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth
  })`);
  const expectedModules = releaseDefaults.modules;
  const hiddenModules = new Set([
    ...(expectedModules.archive || []),
    ...(expectedModules.deepArchive || []),
    ...(expectedModules.deleted || [])
  ]);
  const expectedVisibleModules = expectedModules.order.filter(id => !hiddenModules.has(id));
  assert(publicState.active === expectedModules.lastModule, `public edition did not open the publisher's default page: ${JSON.stringify(publicState)}`);
  assert(
    JSON.stringify(publicState.visible) === JSON.stringify(expectedVisibleModules),
    `public edition exposed the wrong first-level tabs: ${JSON.stringify(publicState)}`
  );
  assert(
    JSON.stringify(publicState.order) === JSON.stringify(expectedModules.order),
    `public edition module order is wrong: ${JSON.stringify(publicState)}`
  );
  assert(
    JSON.stringify(publicState.archived) === JSON.stringify(expectedModules.archive),
    `public edition Archive defaults are wrong: ${JSON.stringify(publicState)}`
  );
  assert(
    JSON.stringify(publicState.deepArchived) === JSON.stringify(expectedModules.deepArchive),
    `public edition deep Archive defaults are wrong: ${JSON.stringify(publicState)}`
  );
  assert(JSON.stringify(publicState.deleted) === JSON.stringify(expectedModules.deleted), "public deleted modules are wrong");
  assert(publicState.lastModule === expectedModules.lastModule, "public default page is not the publisher's page");
  assert(publicState.feedbackPanel && publicState.feedbackStatus, "feedback panel did not initialize");
  assert(publicState.scrollWidth <= publicState.viewportWidth, `public workspace overflows: ${JSON.stringify(publicState)}`);

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1024, height: 768 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 }
  ]) {
    await client.send("Emulation.setDeviceMetricsOverride", {
      ...viewport,
      deviceScaleFactor: 1,
      mobile: false
    });
    await delay(100);
    const responsiveState = await evaluate(client, `({
      viewportWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      shellWidth: Math.ceil(document.querySelector('.app-shell')?.getBoundingClientRect().width || 0),
      downloadsWidth: Math.ceil(document.querySelector('.github-download-panel')?.getBoundingClientRect().width || 0),
      clippedControls: Array.from(document.querySelectorAll('.github-download-link, .console-update-controls button')).filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.id || item.textContent?.trim() || item.tagName)
    })`);
    assert(
      responsiveState.scrollWidth <= responsiveState.viewportWidth
        && responsiveState.shellWidth <= responsiveState.viewportWidth
        && responsiveState.downloadsWidth <= responsiveState.viewportWidth
        && responsiveState.clippedControls.length === 0,
      `workspace layout is not responsive at ${viewport.width}x${viewport.height}: ${JSON.stringify(responsiveState)}`
    );
  }
}

async function main() {
  const cacheVersion = staticChecks();
  await documentStateChecks();
  if (staticOnly) {
    console.log(`PASS Control Console UI static checks (${cacheVersion})`);
    return;
  }
  assert(typeof WebSocket === "function", "Node.js 22 or newer is required for the browser check");
  await fetch(baseUrl, { cache: "no-store" }).then(response => {
    assert(response.ok, `console server returned HTTP ${response.status}`);
  }).catch(error => {
    throw new Error(`cannot reach ${baseUrl.href}; start Control Console first (${error.message})`);
  });

  const edge = edgeExecutable();
  assert(edge, "Microsoft Edge was not found; set EDGE_PATH to msedge.exe");
  const profileDir = await mkdtemp(join(tmpdir(), "codex-console-check-"));
  const port = 9300 + Math.floor(Math.random() * 500);
  const browser = spawn(edge, [
    "--headless=new",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-extensions",
    "--no-first-run",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "about:blank"
  ], { stdio: "ignore", windowsHide: true });

  let client;
  let browserClient;
  try {
    await waitForValue(
      async () => fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.ok).catch(() => false),
      Boolean,
      "Edge debugging endpoint did not start",
      10000,
      100
    );
    const browserTarget = await fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.json());
    browserClient = new CdpClient(browserTarget.webSocketDebuggerUrl);
    await browserClient.open();
    client = await createPageClient(port, "about:blank");
    await client.send("Page.bringToFront");
    await client.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    await client.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.addEventListener('error', event => {
        window.__consoleCheckErrors = window.__consoleCheckErrors || [];
        window.__consoleCheckErrors.push(event.message || 'unknown error');
      })`
    });
    await client.send("Page.navigate", { url: new URL("workspace.html", baseUrl).href });
    if (transitionOnly) {
      await waitForDocument(client);
      await delay(120);
      const initialView = await evaluate(
        client,
        "document.querySelector('.blender-subtab.active')?.dataset.blenderViewTarget || 'character'"
      );
      const alternateView = initialView === "builder" ? "character" : "builder";
      await checkBlenderTransition(client, alternateView);
      await checkBlenderTransition(client, initialView);
      console.log(`PASS Blender transitions (${cacheVersion})`);
    } else {
      await runBrowserChecks(client);
      console.log(`PASS Control Console UI (${cacheVersion})`);
    }
  } finally {
    client?.close();
    if (browserClient) {
      await Promise.race([
        browserClient.send("Browser.close").catch(() => {}),
        delay(1000)
      ]);
      browserClient.close();
    }
    const browserExit = browser.exitCode === null
      ? new Promise(resolveExit => browser.once("exit", resolveExit))
      : Promise.resolve();
    terminateBrowserTree(browser);
    await Promise.race([browserExit, delay(3000)]);
    await waitForValue(
      async () => fetch(`http://127.0.0.1:${port}/json/version`).then(() => true).catch(() => false),
      value => !value,
      "Edge debugging endpoint did not stop",
      3000,
      100
    ).catch(() => {});
    await delay(1500);
    try {
      const resolvedProfile = resolve(profileDir);
      assert(dirname(resolvedProfile) === resolve(tmpdir()) && /^codex-console-check-[A-Za-z0-9_-]+$/.test(resolvedProfile.slice(dirname(resolvedProfile).length + 1)), "browser cleanup target escaped its temporary directory");
      rmSync(resolvedProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 120 });
    } catch (error) {
      console.warn(`WARN temporary browser profile cleanup was deferred: ${error.message}`);
    }
  }
}

main().catch(error => {
  console.error(`FAIL ${error.message}`);
  process.exitCode = 1;
});
