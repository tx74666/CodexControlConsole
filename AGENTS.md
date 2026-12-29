# ControlConsole

## 編輯與交付

各代理每輪寫庫前執行 `python tools/console-repository-edit-scope.py declare --mode edit --repo <Git根>`，多庫重複 `--repo`。只讀或收尾等 CI 用 `declare --mode read-only`。新消息、範圍變動、失效或恢復寫入重核。未知保持保護，勿改活動記錄解鎖。

預設只做桌面。更新及設定只放 Console 分頁。保留功能、資料與草稿。先本機正式安裝實測，再按授權發布。只發送明確確認的內容，保存不發送。

按任務先讀對應章節。

- [應用交付、桌面 UI、Chat／Work、手機、歌詞](docs/ConsoleWorkflows.md)
- [圖片與 3D 候選投遞、手機評審、按作品 ID 讀回評分和語音](docs/ModelReview.md)
- [Git、活動、版本、同步、倉庫 UI](docs/RepositoryPush.md)。測試勿真上傳。

## 僅保留必要的上傳阻擋

已授權上傳遇鎖先依 [遺留鎖](docs/RepositoryPush.md#遺留鎖) 核驗，存疑保留。
