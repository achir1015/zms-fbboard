"""資料表定義（唯一來源）：建表 SQL 與欄位中文說明。

表名前綴：sys_＝系統（使用者、權限、設定、紀錄）、fb_＝FB 留言板（社團、留言板、發送、統計、留言）、cl_＝本機模擬雲端。
"""

# (表名, 中文名稱, [(欄位, SQL 型別與屬性, 中文說明)], 其他限制)
TABLES = [
    ("sys_meta", "系統參數與設定", [
        ("k", "VARCHAR(60) NOT NULL PRIMARY KEY", "參數代號（cfg:開頭＝系統設定）"),
        ("v", "TEXT", "參數值（JSON）")], []),
    ("sys_company", "單位（單一公司）", [
        ("id", "INT NOT NULL PRIMARY KEY", "固定 1"),
        ("name", "VARCHAR(120) NOT NULL DEFAULT ''", "公司名稱"),
        ("out_dir", "VARCHAR(400) NOT NULL DEFAULT ''", "匯出資料夾")], []),
    ("sys_user", "使用者", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("name", "VARCHAR(60) NOT NULL", "姓名"),
        ("pw_hash", "VARCHAR(200) NOT NULL", "密碼雜湊（PBKDF2）"),
        ("role", "VARCHAR(30) NOT NULL DEFAULT ''", "角色範本"),
        ("dept", "VARCHAR(30) NOT NULL DEFAULT ''", "部門"),
        ("is_admin", "TINYINT NOT NULL DEFAULT 0", "系統管理員"),
        ("active", "TINYINT NOT NULL DEFAULT 1", "啟用"),
        ("last_login", "DATETIME NULL", "最近登入"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")], []),
    ("sys_user_perm", "使用者權限", [
        ("uid", "VARCHAR(30) NOT NULL", "帳號"),
        ("func", "VARCHAR(10) NOT NULL", "功能代號"),
        ("lvl", "TINYINT NOT NULL DEFAULT 0", "等級 0 無、1 查詢、2 維護")], ["PRIMARY KEY (uid, func)"]),
    ("sys_audit_log", "操作紀錄", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "時間"),
        ("uid", "VARCHAR(30) NOT NULL DEFAULT ''", "使用者"),
        ("action", "VARCHAR(30) NOT NULL", "動作"),
        ("target", "VARCHAR(80) NOT NULL DEFAULT ''", "對象"),
        ("detail", "TEXT", "內容")], ["KEY ix_at (at)"]),

    ("sys_pref", "使用者個人偏好（上次畫面、教學看過沒）", [
        ("uid", "VARCHAR(30) NOT NULL PRIMARY KEY", "帳號"),
        ("data", "TEXT", "內容（JSON）")], []),
    ("fb_group", "FB 社團（要發送的群組）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("name", "VARCHAR(80) NOT NULL", "社團名稱"),
        ("url", "VARCHAR(300) NOT NULL DEFAULT ''", "社團網址（https://www.facebook.com/groups/…）"),
        ("members", "INT NOT NULL DEFAULT 0", "成員人數（自己填，方便估觸及）"),
        ("tag", "VARCHAR(60) NOT NULL DEFAULT ''", "分類標籤（逗號分隔，例：社區,團購）"),
        ("color", "VARCHAR(10) NOT NULL DEFAULT '#1877f2'", "顏色"),
        ("greeting", "VARCHAR(200) NOT NULL DEFAULT ''", "這個社團專用的開頭問候（避免每個社團內容一模一樣被判洗版）"),
        ("rules", "VARCHAR(400) NOT NULL DEFAULT ''", "社團版規備忘（例：只能週末發廣告）"),
        ("gap_min", "INT NOT NULL DEFAULT 0", "同一社團兩次發文至少隔幾天（0＝不限制）"),
        ("note", "VARCHAR(400) NOT NULL DEFAULT ''", "備註"),
        ("sort", "INT NOT NULL DEFAULT 0", "排序"),
        ("active", "TINYINT NOT NULL DEFAULT 1", "啟用"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")], []),
    ("fb_board", "留言板（要發到社團的內容）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("slug", "VARCHAR(16) NOT NULL", "公開代碼（線上留言板網址用）"),
        ("title", "VARCHAR(120) NOT NULL", "標題"),
        ("body", "MEDIUMTEXT", "內容（HTML：文字、超連結、圖片、影音）"),
        ("fb_text", "TEXT", "貼到 FB 的文字（空白＝由內容自動轉成純文字）"),
        ("tag", "VARCHAR(200) NOT NULL DEFAULT ''", "分類（逗號分隔，對應 fb_category 的名稱；可以多個）"),
        ("allow_comment", "TINYINT NOT NULL DEFAULT 1", "線上留言板開放留言"),
        ("link_mode", "VARCHAR(10) NOT NULL DEFAULT 'end'", "線上留言板連結放在 FB 貼文的位置：end 文末、top 開頭、none 不放"),
        ("status", "VARCHAR(10) NOT NULL DEFAULT 'draft'", "draft 草稿、ready 可發送、closed 已結束（線上板停止留言）"),
        ("cloud_rev", "INT NOT NULL DEFAULT 0", "已上傳到雲端的版本（0＝還沒上傳）"),
        ("rev", "INT NOT NULL DEFAULT 1", "內容版本（每次修改 +1）"),
        ("created_by", "VARCHAR(30) NOT NULL DEFAULT ''", "建立者"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間"),
        ("updated_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP", "修改時間")],
     ["UNIQUE KEY ux_slug (slug)"]),
    ("fb_category", "留言板分類（統計可以依分類看成效）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("name", "VARCHAR(30) NOT NULL", "分類名稱"),
        ("color", "VARCHAR(10) NOT NULL DEFAULT '#4B5563'", "顏色"),
        ("sort", "INT NOT NULL DEFAULT 0", "排序"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")],
     ["UNIQUE KEY ux_name (name)"]),
    ("fb_media", "留言板的圖片與影音檔", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("board_id", "INT NOT NULL", "留言板"),
        ("kind", "VARCHAR(10) NOT NULL", "image 圖片、video 影片、audio 聲音"),
        ("name", "VARCHAR(200) NOT NULL DEFAULT ''", "原檔名"),
        ("file", "VARCHAR(200) NOT NULL DEFAULT ''", "存在資料夾 media/ 的檔名"),
        ("mime", "VARCHAR(60) NOT NULL DEFAULT ''", "檔案類型"),
        ("size", "INT NOT NULL DEFAULT 0", "大小（位元組）"),
        ("cloud_url", "VARCHAR(400) NOT NULL DEFAULT ''", "上傳到雲端後的公開網址"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "加入時間")], ["KEY ix_board (board_id)"]),
    ("fb_batch", "發送批次（一次選好留言板 × 社團）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("name", "VARCHAR(80) NOT NULL DEFAULT ''", "批次名稱"),
        ("mode", "VARCHAR(10) NOT NULL DEFAULT ''", "1:1 一板一社團、N:1 多板一社團、1:N 一板多社團、N:M 多板多社團"),
        ("interval_min", "INT NOT NULL DEFAULT 3", "每發一則建議間隔幾分鐘（避免被 FB 判定洗版）"),
        ("start_at", "DATETIME NULL", "預定開始時間（到時間提醒）"),
        ("created_by", "VARCHAR(30) NOT NULL DEFAULT ''", "建立者"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")], []),
    ("fb_post", "發送紀錄（一則＝某留言板發到某社團）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("batch_id", "INT NULL", "發送批次"),
        ("board_id", "INT NOT NULL", "留言板"),
        ("group_id", "INT NOT NULL", "社團"),
        ("code", "VARCHAR(10) NOT NULL", "追蹤代碼（線上留言板網址 ?g= 用來分辨是從哪個社團來的）"),
        ("seq", "INT NOT NULL DEFAULT 0", "批次內順序"),
        ("status", "VARCHAR(10) NOT NULL DEFAULT 'queued'", "queued 待發送、opened 已開啟社團、posted 已發佈、skipped 略過"),
        ("due_at", "DATETIME NULL", "預定發送時間"),
        ("opened_at", "DATETIME NULL", "開啟社團頁面時間"),
        ("posted_at", "DATETIME NULL", "發佈時間（原先留言日期）"),
        ("fb_url", "VARCHAR(400) NOT NULL DEFAULT ''", "FB 貼文網址（發佈後貼回來）"),
        ("fb_likes", "INT NOT NULL DEFAULT 0", "FB 上的心情數（手動更新）"),
        ("fb_comments", "INT NOT NULL DEFAULT 0", "FB 上的留言數（手動更新）"),
        ("fb_shares", "INT NOT NULL DEFAULT 0", "FB 上的分享數（手動更新）"),
        ("note", "VARCHAR(400) NOT NULL DEFAULT ''", "備註（例：社團管理員審核中）"),
        ("posted_by", "VARCHAR(30) NOT NULL DEFAULT ''", "發佈者"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料"),
        ("created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "建立時間")],
     ["UNIQUE KEY ux_code (code)", "KEY ix_board (board_id)", "KEY ix_group (group_id)"]),
    ("fb_event", "線上留言板的瀏覽、按讚紀錄（從雲端同步）", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("cloud_id", "VARCHAR(40) NOT NULL", "雲端編號"),
        ("board_id", "INT NOT NULL", "留言板"),
        ("post_id", "INT NULL", "從哪一則發送（哪個社團）點進來"),
        ("kind", "VARCHAR(10) NOT NULL", "view 瀏覽、like 按讚、unlike 收回讚、share 分享、click 點連結"),
        ("visitor", "VARCHAR(40) NOT NULL DEFAULT ''", "訪客代號（瀏覽器隨機碼，不含個資）"),
        ("at", "DATETIME NOT NULL", "時間"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")],
     ["UNIQUE KEY ux_cloud (cloud_id)", "KEY ix_board_at (board_id, at)"]),
    ("fb_comment", "線上留言板的回應留言（從雲端同步；自己的回覆也在這裡）", [
        ("id", "INT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("cloud_id", "VARCHAR(40) NOT NULL", "雲端編號"),
        ("board_id", "INT NOT NULL", "留言板"),
        ("post_id", "INT NULL", "從哪一則發送（哪個社團）來的"),
        ("parent", "VARCHAR(40) NOT NULL DEFAULT ''", "回覆哪一則留言（雲端編號；空白＝第一層留言）"),
        ("name", "VARCHAR(60) NOT NULL DEFAULT ''", "留言者稱呼"),
        ("content", "TEXT", "留言內容"),
        ("is_owner", "TINYINT NOT NULL DEFAULT 0", "版主（自己）的回覆"),
        ("hidden", "TINYINT NOT NULL DEFAULT 0", "已隱藏（不顯示在線上留言板）"),
        ("is_read", "TINYINT NOT NULL DEFAULT 0", "已讀"),
        ("at", "DATETIME NOT NULL", "原先留言日期"),
        ("demo", "TINYINT NOT NULL DEFAULT 0", "虛擬範例資料")],
     ["UNIQUE KEY ux_cloud (cloud_id)", "KEY ix_board_at (board_id, at)"]),
    # ---------------- 本機模擬雲端（測試／範例用；也是「用自己電腦當雲端」模式的資料）
    ("cl_board", "本機雲端：已上傳的留言板", [
        ("slug", "VARCHAR(16) NOT NULL PRIMARY KEY", "公開代碼"),
        ("title", "VARCHAR(120) NOT NULL", "標題"),
        ("html", "MEDIUMTEXT", "內容"),
        ("allow_comment", "TINYINT NOT NULL DEFAULT 1", "開放留言"),
        ("codes", "TEXT", "有效的追蹤代碼（JSON：{代碼: 社團名稱}）"),
        ("updated_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "上傳時間")], []),
    ("cl_media", "本機雲端：圖片與影音", [
        ("id", "VARCHAR(40) NOT NULL PRIMARY KEY", "檔案代碼"),
        ("mime", "VARCHAR(60) NOT NULL DEFAULT ''", "類型"),
        ("data", "LONGBLOB", "內容")], []),
    ("cl_event", "本機雲端：瀏覽、按讚、留言", [
        ("id", "BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY", "流水號"),
        ("uid", "VARCHAR(40) NOT NULL", "雲端編號"),
        ("slug", "VARCHAR(16) NOT NULL", "留言板"),
        ("code", "VARCHAR(10) NOT NULL DEFAULT ''", "追蹤代碼"),
        ("kind", "VARCHAR(10) NOT NULL", "view／like／unlike／share／click／comment"),
        ("visitor", "VARCHAR(40) NOT NULL DEFAULT ''", "訪客代號"),
        ("name", "VARCHAR(60) NOT NULL DEFAULT ''", "留言者稱呼"),
        ("content", "TEXT", "留言內容"),
        ("parent", "VARCHAR(40) NOT NULL DEFAULT ''", "回覆哪一則"),
        ("owner", "TINYINT NOT NULL DEFAULT 0", "版主回覆"),
        ("hidden", "TINYINT NOT NULL DEFAULT 0", "已隱藏"),
        ("at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP", "時間")],
     ["UNIQUE KEY ux_uid (uid)", "KEY ix_slug (slug, id)"]),
]


# 舊版資料庫要補的欄位（ALTER … ADD COLUMN IF NOT EXISTS，重複執行沒關係）
UPGRADE_COLS = {}


def ddl():
    out = []
    for name, title, cols, extra in TABLES:
        body = ["  `%s` %s COMMENT '%s'" % (c, t, d.replace("'", "''")) for c, t, d in cols]
        body += ["  " + x for x in extra]
        out.append("CREATE TABLE IF NOT EXISTS `%s` (\n%s\n) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 "
                   "COLLATE=utf8mb4_unicode_ci COMMENT='%s'" % (name, ",\n".join(body), title))
        for c, t, d in cols:
            if c in UPGRADE_COLS.get(name, ()):
                out.append("ALTER TABLE `%s` ADD COLUMN IF NOT EXISTS `%s` %s COMMENT '%s'"
                           % (name, c, t, d.replace("'", "''")))
    return out
