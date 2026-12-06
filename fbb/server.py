"""本機網頁伺服器：程式畫面（web/）、JSON API、圖片影音上傳、線上留言板頁（/b/）。

三種來源，權限不同：
* 本機程式視窗（127.0.0.1＋每次開程式產生的金鑰 KEY）：完整功能，登入後依權限。
* 同一個網路（手機、平板連 http://電腦IP:8696/）：要登入才能用管理功能；/b/ 線上留言板任何人都能看。
* 外出連線（Cloudflare 通道轉進來，標頭有 Cf-Ray）：只開放 /b/ 線上留言板與 pub_ 開頭的 API。
"""
import base64
import io
import json
import mimetypes
import os
import secrets
import socket
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import APP_NAME, APP_VERSION, CREDIT, demo, maintenance
from .board import Board, media_dir
from .cloud import CloudError, LocalCloud
from .core import BizError
from .seed import FUNCS, ROLES
from .settings import resource_dir

KEY = os.environ.get("FBB_KEY") or secrets.token_urlsafe(18)
WEB = os.path.join(resource_dir(), "web")
STATE = {"db": None, "st": None, "ready": False, "error": "", "native": None, "lan": None, "lan_error": "",
         "tunnel": None, "main_port": 0, "sync_error": "", "synced": 0}
SESSIONS = {}
RATE = {}
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("video/mp4", ".mp4")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("application/manifest+json", ".webmanifest")

PUBLIC_API = {"pub_board", "pub_event", "pub_comment"}
PUBLIC_STATIC = ("/b/", "/assets/icon", "/cmedia/", "/favicon.ico")
MAX_UPLOAD = 210 * 1024 * 1024


class ApiError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def system_board():
    """背景工作（同步、虛擬訪客）用的系統身分。"""
    s = Board(STATE["db"])
    s.user = {"uid": "system", "name": "系統", "is_admin": 1}
    return s


def _sess(h, q):
    sid = h.headers.get("X-Session") or q.get("s", "")
    a = SESSIONS.get(sid)
    if not a or not a.user:
        raise ApiError("請先登入", 401)
    return a


def _need_ready():
    if not STATE["ready"]:
        raise ApiError(STATE["error"] or "資料庫啟動中，請稍候…", 503)


def local_base():
    """本機雲端的線上留言板，別人要用什麼網址連進來：外出連線 > 同一個網路 > 只有這台電腦。"""
    t = STATE.get("tunnel")
    if t and t.running and t.url:
        return t.url
    lan = STATE.get("lan")
    if lan:
        ips = lan_ips()
        if ips:
            return "http://%s:%d" % (ips[0], lan.server_address[1])
    return "http://127.0.0.1:%d" % STATE["main_port"]


# ==================================================================== 登入、使用者
def api_state(h, q, body):
    a = SESSIONS.get(h.headers.get("X-Session") or "")
    out = dict(ready=STATE["ready"], error=STATE["error"], app=APP_NAME, version=APP_VERSION, credit=CREDIT,
               native=bool(STATE["native"]) and h.zone == "desk", zone=h.zone,
               funcs=[dict(id=f[0], name=f[1], desc=f[2]) for f in FUNCS], roles=ROLES)
    if STATE["ready"]:
        b = Board(STATE["db"])
        out["has_users"] = b.has_users()
        cfg = b.cfg()
        out["company"] = b.company().get("name", "")
    if a and a.user:
        out["user"] = dict(uid=a.uid, name=a.user["name"], is_admin=bool(a.user["is_admin"]), role=a.user["role"],
                           perms={f[0]: a.level(f[0]) for f in FUNCS})
    return out


def api_setup(h, q, body):
    _need_ready()
    if h.zone != "desk":
        raise ApiError("第一次建立管理員請在安裝程式的電腦操作", 403)
    Board(STATE["db"]).create_first_admin(body.get("uid"), body.get("name"), body.get("pw"))
    return api_login(h, q, body)


def api_login(h, q, body):
    _need_ready()
    a = Board(STATE["db"])
    a.login(body.get("uid"), body.get("pw"))
    sid = secrets.token_urlsafe(18)
    SESSIONS[sid] = a
    st = STATE["st"]
    if st and h.zone == "desk":
        st.last_user = a.uid
        st.save()
    return dict(session=sid, uid=a.uid, name=a.user["name"])


def api_logout(h, q, body):
    a = SESSIONS.pop(h.headers.get("X-Session") or "", None)
    if a:
        a.logout()
    return {}


def api_last_user(h, q, body):
    return dict(uid=(STATE["st"].last_user if STATE["st"] and h.zone == "desk" else ""))


def api_password(h, q, body):
    _sess(h, q).change_password(body.get("old"), body.get("new"))
    return {}


def api_users(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.users()
    for r in rows:
        r["last_login"] = r["last_login"].strftime("%Y-%m-%d %H:%M") if r["last_login"] else ""
    return rows


def api_user_save(h, q, body):
    _sess(h, q).save_user(body.get("uid"), body.get("name"), body.get("role", ""), body.get("is_admin"),
                          body.get("active", 1), body.get("perms") or {}, pw=body.get("pw") or None,
                          is_new=body.get("is_new"), dept=body.get("dept", ""))
    return {}


def api_user_delete(h, q, body):
    _sess(h, q).delete_user(body.get("uid"))
    return {}


def api_audit(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.audit(300)
    for r in rows:
        r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
    return rows


def api_pref(h, q, body):
    return _sess(h, q).pref(body or None)



def api_cfg(h, q, body):
    a = _sess(h, q)
    cfg = a.save_cfg(body) if body else a.cfg()
    if not a.can("SYS", 1):
        cfg.pop("tunnel_token", None)
        cfg.pop("gas_secret", None)
    cfg["local_base"] = local_base()
    cfg["sync_error"] = STATE["sync_error"]
    return cfg


# ==================================================================== 社團
def api_groups(h, q, body):
    a = _sess(h, q)
    a.need("GROUP", 1) if not a.can("SEND", 1) else None
    return a.groups()


def api_group_save(h, q, body):
    return dict(id=_sess(h, q).save_group(body))


def api_group_delete(h, q, body):
    return dict(result=_sess(h, q).delete_group(int(body["id"])))


# ==================================================================== 分類
def api_categories(h, q, body):
    return _sess(h, q).categories()


def api_category_save(h, q, body):
    return dict(id=_sess(h, q).save_category(body))


def api_category_delete(h, q, body):
    return dict(result=_sess(h, q).delete_category(int(body["id"])))


def api_category_sort(h, q, body):
    return dict(result=_sess(h, q).sort_categories(body.get("ids") or []))


def api_group_import(h, q, body):
    """一次貼上多個社團：一行網址、一行名稱（或「名稱 網址」同一行）。"""
    a = _sess(h, q)
    a.need("GROUP")
    import re
    lines = [x.strip() for x in (body.get("text") or "").splitlines() if x.strip()]
    added, name = [], ""
    have = {r["url"] for r in a.db.rows("SELECT url FROM fb_group")}
    pend_url = ""
    for ln in lines:
        m = re.search(r"https?://\S*facebook\.com/groups/[^\s?#/]+", ln)
        if m:
            url = m.group(0).replace("http://", "https://").replace("//facebook.com", "//www.facebook.com")
            rest = ln.replace(m.group(0), "").strip(" ：:-?\t")
            rest = re.sub(r"^\S*locale=\S*", "", rest).strip()
            if rest:
                name, pend_url = rest, ""
                if url not in have:
                    added.append(dict(name=name, url=url))
                    have.add(url)
            else:
                pend_url = url
        elif pend_url:
            if pend_url not in have:
                added.append(dict(name=ln[:80], url=pend_url))
                have.add(pend_url)
            pend_url = ""
    for g in added:
        a.save_group(g)
    return dict(added=len(added), names=[g["name"] for g in added])


# ==================================================================== 留言板
def api_boards(h, q, body):
    a = _sess(h, q)
    a.need("BOARD", 1) if not (a.can("SEND", 1) or a.can("STAT", 1)) else None
    return a.boards(q.get("status", ""))


def api_board(h, q, body):
    a = _sess(h, q)
    b = a.board(int(q.get("id") or body.get("id")))
    b["link"] = a.link_for(b, "", None, local_base())
    return b


def api_board_save(h, q, body):
    return dict(id=_sess(h, q).save_board(body))


def api_board_copy(h, q, body):
    return dict(id=_sess(h, q).copy_board(int(body["id"])))


def api_board_delete(h, q, body):
    _sess(h, q).delete_board(int(body["id"]))
    return {}


def api_board_publish(h, q, body):
    a = _sess(h, q)
    a.need("BOARD", 1)
    try:
        return a.publish(int(body["id"]), force=bool(body.get("force")), local_base=local_base())
    except CloudError as e:
        raise BizError(str(e))


def api_fb_preview(h, q, body):
    """編輯畫面右邊的「FB 貼文預覽」：用第一個社團（或指定社團）示範。"""
    a = _sess(h, q)
    board = dict(body.get("board") or {})
    board.setdefault("slug", "xxxxxxxx")
    board.setdefault("title", "")
    gid = body.get("group_id")
    g = a.db.row("SELECT * FROM fb_group WHERE id=%s", (int(gid),)) if gid else None
    g = g or dict(name="（社團名稱）", greeting="")
    text, link = a.post_text(dict(code="abc123", board_id=0, group_id=0), board, g, None, local_base())
    return dict(text=text, link=link)


# ==================================================================== 發送
def api_plan_batch(h, q, body):
    a = _sess(h, q)
    a.need("SEND", 1)
    return a.plan_batch(body.get("board_ids"), body.get("group_ids"), body.get("pairs"))


def api_batch_create(h, q, body):
    return _sess(h, q).create_batch(body)


def api_batches(h, q, body):
    a = _sess(h, q)
    a.need("SEND", 1)
    return a.batches()


def api_batch_delete(h, q, body):
    return dict(result=_sess(h, q).delete_batch(int(body["id"])))


def api_posts(h, q, body):
    a = _sess(h, q)
    a.need("SEND", 1) if not a.can("STAT", 1) else None
    return a.posts(batch_id=q.get("batch"), status=q.get("status", ""), board_id=q.get("board"), group_id=q.get("group"))


def api_post_open(h, q, body):
    try:
        return _sess(h, q).open_post(int(body["id"]), local_base())
    except CloudError as e:
        raise BizError(str(e))


def api_post_done(h, q, body):
    return _sess(h, q).mark_posted(int(body["id"]), body.get("fb_url"), body.get("note"))


def api_post_skip(h, q, body):
    return _sess(h, q).skip_post(int(body["id"]), body.get("note"))


def api_post_reset(h, q, body):
    return _sess(h, q).reset_post(int(body["id"]))


def api_post_edit(h, q, body):
    pid = int(body.pop("id"))
    return _sess(h, q).edit_post(pid, body)


def api_post_delete(h, q, body):
    _sess(h, q).delete_post(int(body["id"]))
    return {}


# ==================================================================== 統計、留言
def do_sync():
    """排程與「立即同步」共用：同步目前的雲端；用 Google 雲端時，範例（本機雲端）也一起同步。"""
    a = system_board()
    cfg = a.cfg()
    out = a.sync(a.cloud(cfg))
    if cfg.get("cloud_mode") == "gas" and a.db.value("SELECT 1 FROM fb_board WHERE demo=1 LIMIT 1"):
        r = a.sync(LocalCloud(a.db))
        out = dict(events=out["events"] + r["events"], comments=out["comments"] + r["comments"])
    STATE["sync_error"], STATE["synced"] = "", time.time()
    return out


def api_sync_now(h, q, body):
    _sess(h, q)
    try:
        return do_sync()
    except Exception as e:
        STATE["sync_error"] = str(e)
        raise BizError("同步失敗：%s" % e)


def api_stats(h, q, body):
    a = _sess(h, q)
    a.need("STAT", 1)
    return a.stats(int(q["board"]) if q.get("board") else None, int(q.get("days") or 14))


def api_comments(h, q, body):
    a = _sess(h, q)
    a.need("STAT", 1)
    return a.comments(board_id=q.get("board"), unread=q.get("unread") == "1", q=q.get("q", ""))


def api_reply(h, q, body):
    try:
        return dict(uid=_sess(h, q).reply(int(body["board_id"]), body.get("parent"), body.get("content")))
    except CloudError as e:
        raise BizError(str(e))


def api_comment_hide(h, q, body):
    try:
        _sess(h, q).hide_comment(int(body["id"]), body.get("hidden", True))
    except CloudError as e:
        raise BizError(str(e))
    return {}


def api_mark_read(h, q, body):
    return _sess(h, q).mark_read(body.get("ids"), body.get("board_id"))


def api_live(h, q, body):
    a = _sess(h, q)
    out = a.live()
    out["visit"] = demo.VISIT.status()
    out["sync_error"] = STATE["sync_error"]
    out["synced"] = int(time.time() - STATE["synced"]) if STATE["synced"] else -1
    return out


def api_export(h, q, body):
    a = _sess(h, q)
    return a.export_csv(int(q["board"]) if q.get("board") else None)


# ==================================================================== 範例與模擬
def api_demo_load(h, q, body):
    a = _sess(h, q)
    return demo.load(a, history=body.get("history", True))


def api_demo_clear(h, q, body):
    return dict(removed=demo.clear(_sess(h, q)))


def api_visit_start(h, q, body):
    a = _sess(h, q)
    a.need("STAT", 1)
    if not a.db.value("SELECT 1 FROM fb_post WHERE demo=1 AND status='posted' LIMIT 1"):
        raise BizError("還沒有範例：請先到「系統設定 → 虛擬測試範例」按「載入範例」")
    demo.VISIT.start(system_board, body.get("interval", 5), body.get("minutes", 5))
    a.log("visit_start", "", json.dumps(body, ensure_ascii=False))
    return demo.VISIT.status()


def api_visit_stop(h, q, body):
    _sess(h, q)
    demo.VISIT.stop()
    return demo.VISIT.status()


# ==================================================================== 雲端設定
def api_cloud_test(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    from .cloud import GasCloud
    try:
        if body.get("gas_url"):
            r = GasCloud(body["gas_url"], body.get("gas_secret")).ping()
        else:
            r = a.cloud().ping()
    except CloudError as e:
        raise BizError(str(e))
    return r


def api_gas_code(h, q, body):
    _sess(h, q)
    with open(os.path.join(WEB, "cloud", "Code.gs"), encoding="utf-8") as f:
        return f.read()


# ==================================================================== 網路：同一個網路、外出連線、QR 碼
def lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))          # 不會真的送出封包，只是讓系統選出對外網卡
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip not in ips and not ip.startswith("127.") and not ip.startswith("169.254."):
                ips.append(ip)
    except OSError:
        pass
    return ips


def qr_svg(text, scale=8):
    import qrcode
    import qrcode.image.svg
    img = qrcode.make(text, image_factory=qrcode.image.svg.SvgPathImage, box_size=scale, border=2)
    buf = io.BytesIO()
    img.save(buf)
    return buf.getvalue().decode("utf-8")


def api_net_info(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1) if not a.can("STAT", 1) else None
    cfg = a.cfg()
    lan = STATE["lan"]
    port = lan.server_address[1] if lan else int(cfg.get("lan_port") or 8696)
    ips = lan_ips()
    base = ["http://%s:%d" % (ip, port) for ip in ips]
    t = STATE["tunnel"]
    out = dict(lan_on=bool(lan), lan_error=STATE["lan_error"], port=port, ips=ips, bases=base,
               tunnel=dict(running=bool(t and t.running), url=t.url if t and t.running else "",
                           error=t.error if t else "", mode=cfg.get("tunnel_mode")))
    lb = local_base()
    out["board_base"] = lb + "/b/"
    out["qr"] = qr_svg(lb + "/b/", 5)
    return out


def api_lan_set(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    on = bool(body.get("on"))
    port = int(body.get("port") or 8696)
    a.save_cfg({"lan_enabled": int(on), "lan_port": port})
    st = STATE["st"]
    st.extra["lan_enabled"], st.extra["lan_port"] = on, port
    st.save()
    stop_lan()
    if on:
        start_lan(port)
        if STATE["lan_error"]:
            raise BizError(STATE["lan_error"])
    return api_net_info(h, q, {})


def api_tunnel_start(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    from .tunnel import Tunnel
    cfg = a.save_cfg({"tunnel_mode": body.get("mode") or "quick", "tunnel_token": body.get("token") or "",
                      "tunnel_url": body.get("url") or ""})
    old = STATE["tunnel"]
    if old:
        old.stop()
    t = Tunnel(STATE["main_port"], cfg["tunnel_mode"], cfg["tunnel_token"], cfg["tunnel_url"])
    STATE["tunnel"] = t
    try:
        t.start(timeout=90)
    except Exception as e:
        raise BizError("外出連線啟動失敗：%s" % e)
    return api_net_info(h, q, {})


def api_tunnel_stop(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    t = STATE["tunnel"]
    if t:
        t.stop()
    STATE["tunnel"] = None
    a.save_cfg({"tunnel_mode": "off"})
    return api_net_info(h, q, {})



def api_qr(h, q, body):
    _sess(h, q)
    return qr_svg(q.get("text") or body.get("text") or "", int(q.get("scale") or 6))


# ==================================================================== 系統：更新、備份、捷徑
def api_update_check(h, q, body):
    _sess(h, q)
    try:
        info = maintenance.check_update(platform=q.get("platform") or None)
    except Exception as e:
        msg = str(e)
        if "404" in msg:
            return dict(none=True, msg="目前還沒有發佈新版本")
        raise BizError("無法檢查更新（請確認網路）：%s" % e)
    return info or dict(none=True)


def api_update_install(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    url = body.get("url") or ""
    if not url.startswith("https://github.com/"):
        raise BizError("更新網址不正確")
    path = maintenance.download(url)
    maintenance.launch_installer(path)
    quit_fn = STATE.get("quit")
    if quit_fn:
        threading.Timer(1.0, quit_fn).start()
    return {}


def api_backup(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    path = body.get("path")
    if not path:
        import datetime as _dt
        from .settings import data_dir
        d = os.path.join(data_dir(), "backup")
        os.makedirs(d, exist_ok=True)
        path = os.path.join(d, "FB留言板備份_%s.sql.gz" % _dt.datetime.now().strftime("%Y%m%d_%H%M%S"))
    size = maintenance.backup(STATE["st"], path)
    a.log("backup", os.path.basename(path))
    return dict(path=path, size=size)


def api_restore(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    p = body.get("path") or ""
    if not os.path.isfile(p):
        raise BizError("找不到備份檔")
    maintenance.restore(STATE["st"], p)
    a.log("restore", os.path.basename(p))
    return {}


def api_shortcut(h, q, body):
    _sess(h, q)
    maintenance.create_desktop_shortcut()
    return {}



# ==================================================================== 線上留言板（不需登入）
def _pub_cloud(h):
    _need_ready()
    ip = h.client_address[0] + (h.headers.get("Cf-Connecting-Ip") or "")
    now = time.time()
    hits = [t for t in RATE.get(ip, []) if now - t < 60]
    if len(hits) > 90:
        raise ApiError("動作太頻繁了，請稍後再試", 429)
    RATE[ip] = hits + [now]
    return LocalCloud(STATE["db"])


def api_pub_board(h, q, body):
    try:
        return _pub_cloud(h).pub_board(q.get("s") or body.get("s") or "", q.get("g") or body.get("g") or "")
    except CloudError as e:
        raise ApiError(str(e), 404)


def api_pub_event(h, q, body):
    try:
        return _pub_cloud(h).pub_event(body.get("s"), body.get("g"), body.get("kind"), body.get("v"))
    except CloudError as e:
        raise ApiError(str(e), 400)


def api_pub_comment(h, q, body):
    try:
        uid = _pub_cloud(h).pub_comment(body.get("s"), body.get("g"), body.get("v"), body.get("name"),
                                        body.get("content"), body.get("parent"))
    except CloudError as e:
        raise ApiError(str(e), 400)
    return dict(uid=uid)


ROUTES = {n[4:]: f for n, f in globals().items() if n.startswith("api_") and callable(f)}
GET_OK = {"state", "users", "audit", "last_user", "pref", "cfg", "groups", "categories", "boards", "board", "batches", "posts",
          "stats", "comments", "live", "export", "net_info", "qr", "update_check", "gas_code", "pub_board"}
NO_SESSION = {"state", "setup", "login", "logout", "last_user"} | PUBLIC_API


class Handler(BaseHTTPRequestHandler):
    server_version = "ZMSFbBoard"
    zone = "lan"

    def log_message(self, *a):
        pass

    def _q(self):
        u = urllib.parse.urlparse(self.path)
        return u.path, dict(urllib.parse.parse_qsl(u.query))

    def _zone(self, q):
        ip = self.client_address[0]
        if self.headers.get("Cf-Ray") or self.headers.get("Cf-Connecting-Ip"):
            return "public"
        if ip in ("127.0.0.1", "::1") and (q.get("k") == KEY or self.headers.get("X-Key") == KEY):
            return "desk"
        return "lan"

    def _send(self, code, data, ctype="application/json; charset=utf-8", extra=None):
        body = data if isinstance(data, (bytes, bytearray)) else json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _send_range(self, data, ctype):
        """影片、聲音要支援 Range（拖曳進度條）。"""
        total = len(data)
        rng = self.headers.get("Range") or ""
        if rng.startswith("bytes="):
            a, _, b = rng[6:].split(",")[0].partition("-")
            start = int(a) if a else max(0, total - int(b or 0))
            end = int(b) if a and b else total - 1
            end = min(end, total - 1)
            if start > end:
                return self._send(416, b"", "text/plain", {"Content-Range": "bytes */%d" % total})
            return self._send(206, data[start:end + 1], ctype, {"Content-Range": "bytes %d-%d/%d" % (start, end, total),
                                                                 "Accept-Ranges": "bytes", "Cache-Control": "max-age=3600"})
        self._send(200, data, ctype, {"Accept-Ranges": "bytes", "Cache-Control": "max-age=3600"})

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path, q = self._q()
        self.zone = self._zone(q)
        if path.startswith("/api/"):
            return self._api(path[5:], q, None)
        if path.startswith("/media/"):
            return self._media(path[7:])
        if path.startswith("/cmedia/"):
            return self._cmedia(path[8:])
        return self._static(path)

    def do_POST(self):
        path, q = self._q()
        self.zone = self._zone(q)
        n = int(self.headers.get("Content-Length") or 0)
        if path == "/upload":
            return self._upload(q, n)
        if n > 8 * 1024 * 1024:
            return self._send(413, {"ok": False, "error": "資料太大"})
        raw = self.rfile.read(n) if n else b""
        if path.startswith("/api/"):
            return self._api(path[5:], q, raw, post=True)
        self._send(404, {"error": "not found"})

    def _upload(self, q, n):
        """插入圖片／影音：直接送檔案內容（不轉 base64），最多 200 MB。"""
        if self.zone == "public":
            return self._send(403, {"ok": False, "error": "不允許"})
        if n > MAX_UPLOAD:
            return self._send(413, {"ok": False, "error": "檔案太大（最多 200 MB）"})
        data = self.rfile.read(n) if n else b""
        try:
            a = _sess(self, q)
            r = a.add_media(int(q.get("board") or 0), q.get("name") or "", data, q.get("mime") or "")
            return self._send(200, {"ok": True, "data": r})
        except (ApiError, BizError) as e:
            return self._send(getattr(e, "code", 400), {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"ok": False, "error": "程式錯誤：%s" % e})
        finally:
            if STATE["db"]:
                STATE["db"].close()

    def _media(self, name):
        if self.zone == "public" or "/" in name or "\\" in name or ".." in name:
            return self._send(404, b"not found", "text/plain")
        fp = os.path.join(media_dir(), name)
        if not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        with open(fp, "rb") as f:
            self._send_range(f.read(), mimetypes.guess_type(fp)[0] or "application/octet-stream")

    def _cmedia(self, mid):
        try:
            _need_ready()
            r = LocalCloud(STATE["db"]).media(urllib.parse.unquote(mid))
        except Exception:
            r = None
        finally:
            if STATE["db"]:
                STATE["db"].close()
        if not r:
            return self._send(404, b"not found", "text/plain")
        self._send_range(bytes(r["data"]), r["mime"] or "application/octet-stream")

    def _api(self, name, q, raw, post=False):
        f = ROUTES.get(name)
        if not f or (not post and name not in GET_OK):
            return self._send(404, {"ok": False, "error": "沒有這個功能：" + name})
        if self.zone == "public" and name not in PUBLIC_API:
            return self._send(403, {"ok": False, "error": "外部網路只能看線上留言板"})
        try:
            body = json.loads(raw.decode("utf-8")) if raw else {}
            res = f(self, q, body)
            if name == "export":
                fn = "FB留言板統計.csv"
                return self._send(200, res.encode("utf-8"), "text/csv; charset=utf-8",
                                  {"Content-Disposition": "attachment; filename*=UTF-8''" + urllib.parse.quote(fn)})
            return self._send(200, {"ok": True, "data": res})
        except ApiError as e:
            return self._send(e.code, {"ok": False, "error": str(e)})
        except BizError as e:
            return self._send(400, {"ok": False, "error": str(e)})
        except RuntimeError as e:
            return self._send(400, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"ok": False, "error": "程式錯誤：%s" % e})
        finally:
            if STATE["db"]:
                STATE["db"].close()                # 每個請求結束就歸還連線（執行緒會被重複使用）

    def _static(self, path):
        if path in ("", "/"):
            path = "/b/" if self.zone == "public" else "/index.html"
        if path.endswith("/"):
            path += "index.html"
        if self.zone == "public" and not path.startswith(PUBLIC_STATIC):
            return self._send(302, b"", "text/plain", {"Location": "/b/"})
        fp = os.path.normpath(os.path.join(WEB, urllib.parse.unquote(path).lstrip("/")))
        if not fp.startswith(os.path.normpath(WEB)) or not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(fp, "rb") as fh:
            data = fh.read()
        self._send(200, data, ctype, {"Cache-Control": "no-cache"})


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def serve(port=0, host="127.0.0.1"):
    srv = Server((host, port), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    if host == "127.0.0.1":
        STATE["main_port"] = srv.server_address[1]
    return srv


def start_lan(port):
    """開放同一個網路：0.0.0.0:port（第一次 Windows 會跳防火牆詢問，請按「允許」）。"""
    STATE["lan_error"] = ""
    try:
        STATE["lan"] = serve(int(port), "0.0.0.0")
    except OSError as e:
        STATE["lan"] = None
        STATE["lan_error"] = "連接埠 %s 被別的程式占用了，請換一個（%s）" % (port, e)


def stop_lan():
    srv = STATE.get("lan")
    STATE["lan"] = None
    if srv:
        threading.Thread(target=srv.shutdown, daemon=True).start()
        srv.server_close()


def _scheduler():
    """定時同步：本機雲端每 5 秒（幾乎即時），Google 雲端依設定（預設 30 秒）。"""
    last = 0
    while True:
        time.sleep(5)
        if not STATE["ready"]:
            continue
        try:
            cfg = system_board().cfg()
            every = 5 if cfg.get("cloud_mode") != "gas" else max(15, int(cfg.get("sync_seconds") or 30))
            if time.time() - last >= every:
                last = time.time()
                do_sync()
        except Exception as e:
            STATE["sync_error"] = str(e)
        finally:
            try:
                STATE["db"].close()
            except Exception:
                pass


def start_database(st=None):
    """啟動內建資料庫並建表（在背景執行緒呼叫）。"""
    from .database import DB
    from .dbserver import LocalDatabaseServer
    from .settings import Settings
    try:
        st = st or Settings.load()
        STATE["st"] = st
        srv = None
        if st.mode == "embedded":
            srv = LocalDatabaseServer(st)
            srv.start()
            st.save()
        db = DB(st)
        db.prepare()
        db.close()
        STATE["db"], STATE["dbserver"], STATE["ready"] = db, srv, True
        if st.extra.get("lan_enabled") and not STATE["lan"]:
            start_lan(st.extra.get("lan_port") or 8696)
        threading.Thread(target=_scheduler, daemon=True).start()
        cfg = system_board().cfg()
        if cfg.get("tunnel_mode") in ("quick", "token") and STATE["main_port"]:
            def _t():
                from .tunnel import Tunnel
                t = Tunnel(STATE["main_port"], cfg["tunnel_mode"], cfg.get("tunnel_token"), cfg.get("tunnel_url"))
                STATE["tunnel"] = t
                try:
                    t.start(timeout=90)
                except Exception as e:
                    print("tunnel:", e)
            threading.Thread(target=_t, daemon=True).start()
    except Exception as e:
        traceback.print_exc()
        STATE["error"] = "資料庫啟動失敗：%s" % e


def stop_database():
    demo.VISIT.stop()
    t = STATE.get("tunnel")
    if t:
        try:
            t.stop()
        except Exception:
            pass
    srv = STATE.get("dbserver")
    if srv:
        srv.stop()
