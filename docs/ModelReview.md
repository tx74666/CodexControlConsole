# RandomRealm 图片与模型评审

在桌面版 Codex Console 的 **RandomRealm → 图片与模型评审** 展开候选库。电脑和配对的手机访问同一份本机资料。助手添加作品后可手动刷新。评审区在前台且没有编辑和录音时，每 30 秒检查一次候选库。不会扫描作品文件夹。

电脑可用 [本机直达入口](http://127.0.0.1:8898/randomrealm.html?edition=public#model-review)。手机在电脑显示的手机连接地址后加 `/?tab=review` 即可直达。请使用当前局域网地址，手机上的 `127.0.0.1` 指向手机自身。现有 HTTP 连接仅适合受信任的局域网。

## 在手机上看图、转模型和留言

1. 保持电脑和 Console 开启。手机连到电脑所在的局域网，打开已配对的手机网页，选择「更多 → 作品评审 · 图片与 3D」。首次连接时，从电脑的「资料与设备 → 连接手机」扫码。
2. 在「待评审」选一件作品，可以切换候选、放大图片或拖动模型。点星星评分，备注会自动保存。示例仅供预览，需先在电脑加入候选库才能评分。
3. 在当前作品下点「语音留言」。页面录音每次最多两分钟，试听后点「保存留言」，等页面显示已保存到电脑再切换。浏览器不允许录音时，可用手机自带的录音应用录制再选择音频文件，也可在备注框用键盘听写。每件作品可以保存多条原声留言，录音与文字备注分别保存。
4. 回电脑刷新候选库，打开同一作品查看评分、文字并播放录音。两端同时改星级或备注时，如果出现版本冲突，先复制未保存的内容，再刷新核对另一端的改动。

## 在电脑上挑选作品

1. 直接拖入图片或模型，或选「导入作品」，可一次选择多个文件。第一次打开可用三款可开盖的宝箱练习。「加入候选」才会保存示例供评分，「准备采用」则直接入选。
2. 左键拖动旋转，滚轮缩放，右键平移。双击画面复位。可切换材质、白模、线框、光线与背景。模型有动画时可选择片段、播放或拖动进度条。
3. 「对比」可在两张图片或两个模型之间切换。模型按独立的显示尺寸归一化，用同一视角查看外形。A 是当前评审对象，B 可改选其他候选或仅临时打开本机文件。中间的交换按钮将 B 换到左边评审。临时文件只参与对比，须导入后才能评分。动画按各自的相对进度播放。预览不代表游戏中的物理大小、碰撞、材质和性能。
4. 点一至五星，再点同一颗可清除。备注和「模型信息」自动保存。可按用途、名称、来源或备注搜索，按评分排序。淘汰可撤销，也可在「已淘汰」恢复。
5. **勾选「准备采用」只做选择**。可在清单里导出 JSON，包括评分、备注、来源、许可、文件标识与版本号。原件另存可打开「模型信息 → 下载原文件」。不会自动改动游戏，也不会上传到 GitHub、Notion 或 AI 服务。

## 文件与保存

- 静态图片支持 PNG、JPEG、WebP。每张最多 24 MiB，最长边 8192 像素，总计不超过 2400 万像素。
- 每条录音最多 8 MiB。支持 WAV、M4A/MP4、WebM、Ogg、MP3，实际播放取决于设备支持的编码。重试同一录音会保留一份。保存原声不会调用转写服务。
- 单个模型最多 64 MiB。首选内嵌几何和贴图的 GLB，也支持内嵌 glTF、FBX、OBJ、STL。模型预览需要 WebGL 2，最多 400 万个三角面。请优先使用来源明确、大小适中的文件。
- 不加载外部文件、网址和单独的 MTL。带外部引用的 glTF 需要先打包，FBX 或 OBJ 可能只显示几何。当前不支持要求 Draco 或 KTX2 解码的 glTF 文件。复杂着色器、骨骼与动画仍需在项目中另行验证。
- 候选与录音在本机应用数据目录的 `workflow-private/model-review` 内。备份时需包括数据库和 `objects` 下的原件。相同内容只保存一次，重复导入不会覆盖已有决定，还可修复原件缺失。同名但内容不同会独立评审。
- 来源、许可是手工提供的记录。导入不等于已核实使用权。对外分享清单前请检查备注和来源中是否有私人信息。

## 助手交接

以下命令在 ControlConsole 源码目录执行，连接本机正在运行的桌面版。若非默认端口，将 `--port 端口号` 放在子命令之前。

```powershell
python -B -X utf8 tools/review-models.py add "D:/Candidates/gate-a.png" "D:/Candidates/gate-b.png" --group "城门方案" --source "本机试作"
python -B -X utf8 tools/review-models.py add "D:/Candidates/gate-a.glb" "D:/Candidates/gate-b.glb" --group "城门" --source "本机试作" --license "待核对"
python -B -X utf8 tools/review-models.py list --status pending
python -B -X utf8 tools/review-models.py list --status ready
```

添加成功后保留返回的 `model.id`。下次接到用户指示时，用完整 ID 读取对应版本的最新反馈。不同版本即使同名也不要混用。读取评分和备注只需 `list`。要听原声时，用 `feedback` 将指定候选的反馈保存到一个新的本机目录，可重复指定 `--id`。无需先把作品标为「准备采用」。

```powershell
python -B -X utf8 tools/review-models.py list --id "<完整ID>"
python -B -X utf8 tools/review-models.py feedback --id "<完整ID>" --output "D:/Candidates/feedback-new"
```

`feedback.json` 内的 `models` 包含作品名、`rating`、`notes`、`status` 和 `voices`。每条留言的 `id` 都能在 `recordings` 中找到对应的音频文件名。缺少 `feedback.json` 说明导出未完成。录音属于私人反馈，默认仅本机读回，未经授权不转发和上传。保存反馈不会自动派工或修改游戏。

助手只添加候选，由用户决定。用户明确指定要应用的对象和位置后，读取最新选择并核对来源、许可、模型与用途。导出到游戏目录外的新目录，每个文件名是原件标识和扩展名。只采用与清单中 SHA-256 和 revision 一致的文件。部分导出失败时不得用缺少 `shortlist.json` 的目录。

```powershell
python -B -X utf8 tools/review-models.py export --id "<完整ID>" --output "D:/Candidates/selected-new"
```

实际替换、保留旧件和游戏内验证须按项目规则另行完成。核实已应用后，才用完成记录将这个版本标为「已采用」。命令只写回执，无法修改游戏文件。若版本冲突，请重新读取并确认，不能覆盖较新的选择。

```powershell
python -B -X utf8 tools/review-models.py record-applied "<完整ID>" --revision 3 --reference "<已核实的变更记录与资源位置>"
```

## 测试与维护

- `python -B -X utf8 tools/check-model-review.py -v` 在临时库验证候选、版本、原件校验、本机访问和交接。
- `node tools/check-model-review.cjs` 使用 Playwright 和无头 Edge 运行桌面流程。可传入已安装的 `_internal` 路径。测试只对临时服务读写，可用 `CONSOLE_TEST_PYTHON` 指定 Python、`CONSOLE_TEST_ARTIFACTS` 指定截图目录。
- `node tools/check-review-roundtrip.cjs` 用临时配对服务验证手机图片与模型切换、听写入口、录音保存和电脑回放。测试使用合成音频，不接入麦克风。追加 `--fixture-only` 可单独检查手机接口权限。
- 运行时使用随包提供的静态资源。需重新生成依赖包或示例时，在 `tools/model-review` 中执行 `npm ci --ignore-scripts` 和 `npm run build`。三款宝箱为本项目程序生成的独立示例，生成器会校验 glTF 格式。第三方声明见 `model-review/THIRD-PARTY.txt`。
