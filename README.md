# 資料助秘建立FB留言板

把同一份內容（文字、超連結、圖片、影片、聲音）發到多個 FB 社團，並即時統計瀏覽、按讚、留言。

- **一對一、一對多、多對一、多對多**：一個留言板發到多個社團、多個留言板發到同一個社團都可以，自動排順序與間隔。
- **半自動發送**：程式複製文字、用你已登入 FB 的瀏覽器打開社團，你貼上、按發佈，再回來按「已發佈」。
  （Meta 已在 2024-04 關閉社團發文 API，任何程式都不能替你自動貼文；半自動也比較不會被判定為機器人。）
- **線上留言板＋即時統計**：每則 FB 貼文附上追蹤連結，大家點進線上留言板看完整內容、按讚、留言；
  程式即時統計各社團帶來的瀏覽、按讚、留言，留言保留原先留言日期，可以版主身分回覆、隱藏。
  （Meta 已在 2026-02 停用網站留言外掛，也不開放讀取社團留言，所以統計放在自己的線上留言板。）
- **分類與分類統計**：內定 13 個分類（照專案彙整），一個留言板可多選分類，統計可看每一類內容的成效。
- **AI 內容優化**：發送前讓文字語句柔和、態度誠懇、圖文並茂；用自己的 Claude 金鑰（費用自付），或免費複製提示詞到 ChatGPT／Claude／Gemini。
- **雲端**：本機雲端（測試、範例）或 Google 雲端（自己的 Apps Script，免費、24 小時）。
- **虛擬測試範例**：4 個社團、3 個示範留言板、14 天的紀錄、虛擬訪客模擬。
- 使用者權限（留言板／社團／發送／統計與留言／系統，各分無、查詢、維護）、真人語音動態教學、程式內更新、備份還原。

## 平台

| 平台 | 狀態 |
| --- | --- |
| Windows 11 | ✅ v1.1.0 |
| macOS 12 以上（已公證） | ✅ v1.1.0 |
| 線上版（HTML）| ✅ https://achir1015.github.io/zms-fbboard/ （資料存在瀏覽器；雲端用「這台裝置」或 Google 雲端） |
| iPhone／iPad | ✅ v1.1.0 線上安裝：https://achir1015.github.io/zms-fbboard/ios/ （Ad Hoc，限登記過的裝置；建置：在 Mac 執行 `osascript ios/run-in-terminal.applescript "bash ~/Developer/zms-fbboard/ios/build-ipa.sh"`） |
| Android | ✅ v1.1.0 APK：https://github.com/achir1015/zms-fbboard/releases/latest （建置：`python android/build.py`，金鑰 android/zmsfbboard.jks 不進 git） |

下載：[最新版 Release](https://github.com/achir1015/zms-fbboard/releases/latest)

## 開發

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt pyinstaller pytest pillow
.venv\Scripts\python main.py --web 8790      # 瀏覽器開 http://127.0.0.1:8790/?k=dev
.venv\Scripts\python -m pytest -q tests     # 測試（暫存 MariaDB 3708）
.venv\Scripts\python tools\build_windows.py # 建 Windows 安裝檔（Inno Setup 6）
```

- 內建 MariaDB（埠 3698、資料庫 zms_fbboard），資料在 `%LOCALAPPDATA%\ZMSFbBoard`（圖片影音在 `media\`）。
- Google 雲端程式碼：`web/cloud/Code.gs`；線上留言板頁：`web/b/index.html`。
- 教學語音：`tools/make_voice.py`（IndexTTS 真人聲音複製，需 `data/hf_token.txt`）。

開發：吳玉柱 先生 與 Claude AI Opus 5.5
