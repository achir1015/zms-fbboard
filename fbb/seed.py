"""第一次使用的預設資料：權限功能、角色、系統參數預設值。"""

# 權限功能：(代號, 名稱, 說明)；等級 0 無、1 查詢、2 維護
FUNCS = [
    ("BOARD", "留言板編輯", "等級 1 可查看留言板；等級 2 可新增、修改、刪除留言板，插入超連結、圖片、影音"),
    ("GROUP", "FB 社團管理", "等級 1 可查看社團清單；等級 2 可新增、修改社團與分類"),
    ("SEND", "發送排程", "等級 1 可查看發送進度；等級 2 可建立發送批次、半自動發送、標記已發佈"),
    ("STAT", "即時統計與留言", "等級 1 可看統計、讀留言；等級 2 可回覆、隱藏留言、更新 FB 互動數、匯出"),
    ("SYS", "系統管理", "使用者與權限、雲端留言板設定、備份還原、版本更新、操作紀錄、虛擬範例"),
]
FUNC_NAMES = {f[0]: f[1] for f in FUNCS}
LEVEL_NAMES = {0: "無", 1: "查詢", 2: "維護"}


def _r(**kw):
    return {f[0]: kw.get(f[0], 0) for f in FUNCS}


ROLES = {
    "系統管理員": {f[0]: 2 for f in FUNCS},
    "小編（全部發文工作）": _r(BOARD=2, GROUP=2, SEND=2, STAT=2),
    "內容編輯": _r(BOARD=2, GROUP=1, SEND=1, STAT=1),
    "發文助理": _r(BOARD=1, GROUP=1, SEND=2, STAT=1),
    "客服（回覆留言）": _r(BOARD=1, GROUP=1, SEND=1, STAT=2),
    "只看統計": _r(BOARD=1, GROUP=1, SEND=1, STAT=1),
}

# 系統參數（sys_meta 的 cfg:<名稱>），畫面「系統設定」可改
DEFAULT_CFG = {
    "owner_name": "版主",            # 線上留言板上自己回覆時顯示的稱呼
    "cloud_mode": "local",           # local 本機（測試／同一個網路）、tunnel 本機＋外出連線、gas Google 雲端（24 小時）
    "gas_url": "",                   # Google Apps Script 網頁應用程式網址（…/exec）
    "gas_secret": "",                # 與 Apps Script 約定的管理密碼（上傳、回覆、隱藏用）
    "board_base": "",                # 線上留言板網頁位址（空白＝自動：gas 用 GitHub Pages，本機用本機網址）
    "sync_seconds": 30,              # 多久從雲端同步一次統計與留言
    "default_interval": 3,           # 發送批次預設間隔分鐘
    "link_text": "👉 看完整內容、圖片影片和留言：",
    "lan_enabled": 0,                # 開放同一個網路的手機看線上留言板（測試用）
    "lan_port": 8696,
    "tunnel_mode": "off",            # 外出連線：off／quick／token
    "tunnel_token": "",
    "tunnel_url": "",
    "notify_comment": 1,             # 有新留言時跳通知
}


# 內定範例分類（照「資料助秘專案彙整」的專案分類）；只在第一次寫入，之後使用者刪改不會再補回來
DEFAULT_CATEGORIES = [
    ("小柯機器人", "#DB2777"), ("資料助秘", "#DC2626"), ("工具軟體", "#7C3AED"), ("長照", "#D97706"),
    ("遊戲", "#7C3AED"), ("ESP32-S3", "#16A34A"), ("眼動鼠", "#0891B2"), ("3D列印", "#2563EB"),
    ("影音編輯", "#D97706"), ("語音創意", "#DC2626"), ("歌曲創意", "#16A34A"), ("勞保", "#2563EB"), ("其他", "#4B5563"),
]


def seed_all(db, first=False):
    """每次開啟都會補上缺的參考資料（INSERT IGNORE，不覆蓋使用者修改過的內容）。"""
    import json
    db.exec("INSERT IGNORE INTO sys_company (id, name) VALUES (1, '')")
    db.exec_many("INSERT IGNORE INTO sys_meta (k, v) VALUES (%s, %s)",
                 [("cfg:" + k, json.dumps(v, ensure_ascii=False)) for k, v in DEFAULT_CFG.items()])
    if not db.value("SELECT v FROM sys_meta WHERE k='seed:categories'"):
        if not db.value("SELECT COUNT(*) FROM fb_category"):
            db.exec_many("INSERT IGNORE INTO fb_category (name, color, sort) VALUES (%s, %s, %s)",
                         [(n, c, i + 1) for i, (n, c) in enumerate(DEFAULT_CATEGORIES)])
        # 舊版留言板已經填的分類標籤也加進分類清單（排在後面）
        names = {r["name"] for r in db.rows("SELECT name FROM fb_category")}
        extra = []
        for r in db.rows("SELECT tag FROM fb_board WHERE tag<>'' AND demo=0"):
            for t in str(r["tag"]).replace("，", ",").replace("、", ",").split(","):
                t = t.strip()[:30]
                if t and t not in names and t not in extra:
                    extra.append(t)
        db.exec_many("INSERT IGNORE INTO fb_category (name, color, sort) VALUES (%s, '#4B5563', %s)",
                     [(t, 100 + i) for i, t in enumerate(extra)])
        db.exec("REPLACE INTO sys_meta (k, v) VALUES ('seed:categories', '1')")
