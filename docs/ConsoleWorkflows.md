# Console 功能規則

## 應用交付

預設桌面，手機另提才改，共用程式只同步必要版本並驗相容性。保留既有用法，低頻功能收起。先查在途工作、備份，沿用安裝身分與資料目錄，自主建置、校驗、正式安裝、實測，勿中斷任務、繞過審批或要求重下載。

發布前核對分支、暫存、並行修改與安裝版本。隔離驗證後安全同步完整提交到 D:/Codex/ControlConsole 的 main，同源發布後核對遠端。勿混入其他工作、只複製版本、硬重置或隱藏暫存。

## 桌面 UI

更新與設定僅在 `data-module-panel="workspace"`。全域標頭、更多及其他模組不放 Update 或齒輪。從 DOM 移除 consoleDeveloperModeTop、consoleDeveloperSettingsTop、consoleUpdateTop，勿隱藏或按版本恢復。新入口用 data-console-management 和 enforceDesktopConsoleControls。保留語言、主題和模組導覽。

改桌面 UI 或發布必跑 `node tools/check-console-header-controls.mjs`，打包後用 `--app-dir` 再驗正式安裝，失敗不得發布。涵蓋桌面 HTML、共用路由、動態插入、分頁內外及頁面恢復。

## Chat 與 Work

- 原文、圖片、回答、修改和下一輪評價保留同一任務來源與版本，結果回到原任務 Output。Console 自身需求也選 Console Workspace，沿用任務庫。保留工作記錄、互傳、星標、音樂分類、圖標和未發送草稿。
- 模式切換、保存、排序、導入均不發送。只執行本輪確認的內容與目標。Chat 由電腦已登入 App 討論整合。Work 在明確選中的電腦 Workspace 實際修改並帶回成果，準備方案或固定檢查不能當修改完成。
- 確認消息提交後即通知常駐轉發器，操作已登入 ChatGPT 的普通新 Chat，有實際選項時用 Instant。每條只發一次，送達不明保留待核對。驗收以真實回答回到原 Output 為準，說明未接通環節。
- 禁用 heartbeat、定時掃描、空閒喚醒或恢復 automation `console`。勿以 Work、Cloud、模型 API 或 API key 代替普通 Chat，手機無需開 ChatGPT。

## 手機對話與想法

僅在要求手機改動時參考 [整合稿](Codex_Console_Mobile_Update_Plan.txt)。舊 Goal 未完成不得假標完成。

- 進入當前對話，保留輸入、發送、檔位和想法入口。列表與詳情分頁，低頻入口收進更多。發送只確認一輪。長期想法保存與臨時對話恢復分開。
- 清空時更換討論身份和上下文，保留想法、要點、附件和執行稿。拒絕錯配的舊頁請求或遲到回答。
- 极速／高／Pro 首次預設高，之後記住選擇。极速只在實際支持時映射 Instant。用真實回執核驗檔位，明示未接通或未核實狀態。
- 交給 Codex 前核對已保存執行稿、工作區與範圍。保護中文輸入、聽寫、草稿、鍵盤安全區與返回位置。

## 歌詞來源與句界編輯

- 先找匹配錄音的本機 LRC／字幕及來源，再查同版本同步 LRC 或同一官方影片字幕，缺口才局部對齊。保留滿意成果。依 [來源核對](C:/Users/Randy/.codex/skills/console-lyrics-timing/references/line-sources.md) 記 URL／ID、原始雜湊、音訊版本、時間基準和偏移證據。時長僅篩選，勿重扣片頭。
- 保留原文、換行、重複副歌次序、翻譯、人工點和詞／聲學資料。區分起點、推導換句、實測句末及來源。分開記格式、模型分析、播放顯示和實聽，勿以靜音或合成測試宣稱對齊。
- 可縮放時間軸顯示現有句界，預設約 10 秒。拖點預覽，支持撤回及取消，Save 才寫拖動修正。保留 Insert 立即打句末、推進下一句及整行高亮。精確輸入、刪除按需展開。
- 顯示舊點不算新校準。保存前核對原時間，只交本次修改。保存失敗、切歌、換語言、重載保留各自草稿，拒絕跨曲遲到回覆。
