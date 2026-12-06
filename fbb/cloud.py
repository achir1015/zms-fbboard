"""線上留言板的「雲端」：FB 貼文附上的連結會連到這裡，訪客在這裡看完整內容、按讚、留言；
程式定時把瀏覽、按讚、留言同步回本機資料庫做即時統計。

兩種雲端，用法一樣（put_board／put_media／events／comment／hide／ping）：
* LocalCloud：存在本機 MariaDB 的 cl_ 資料表，由本機網頁伺服器提供 /b/ 留言板頁。
  用途：虛擬範例與測試；同一個網路的手機也看得到；開「外出連線」後網路上的人也看得到（電腦要開著）。
* GasCloud：使用者自己的 Google Apps Script（免費、24 小時在線，資料存在自己的 Google 試算表與雲端硬碟）。
  Apps Script 程式碼在 cloud/Code.gs，「系統設定 → 雲端留言板」有一步一步的說明。

為什麼不直接讀 FB：Meta 在 2024-04 關閉了社團 API（publish_to_groups），2026-02 停用網站留言外掛，
程式已經沒有官方方式讀寫社團貼文與留言，所以統計放在自己的線上留言板。
"""
import base64
import datetime as dt
import json
import secrets
import urllib.parse
import urllib.request

MAX_COMMENT = 1000
MAX_NAME = 30


def new_uid(prefix="e"):
    return prefix + dt.datetime.now().strftime("%y%m%d%H%M%S") + secrets.token_hex(4)


class CloudError(Exception):
    pass


# ======================================================================== 本機雲端
class LocalCloud:
    kind = "local"

    def __init__(self, db):
        self.db = db

    # ---------------- 管理端（程式自己呼叫）
    def ping(self):
        return dict(ok=True, kind="local", boards=self.db.value("SELECT COUNT(*) FROM cl_board") or 0)

    def put_board(self, slug, title, html, allow_comment, codes):
        self.db.exec("REPLACE INTO cl_board (slug, title, html, allow_comment, codes, updated_at) "
                     "VALUES (%s, %s, %s, %s, %s, NOW())",
                     (slug, title, html, int(bool(allow_comment)), json.dumps(codes, ensure_ascii=False)))

    def remove_board(self, slug):
        self.db.exec("DELETE FROM cl_board WHERE slug=%s", (slug,))

    def put_media(self, mid, mime, data):
        self.db.exec("REPLACE INTO cl_media (id, mime, data) VALUES (%s, %s, %s)", (mid, mime, data))
        return dict(url="/cmedia/" + mid, embed="")

    def events(self, since=0, limit=2000):
        rows = self.db.rows("SELECT * FROM cl_event WHERE id>%s ORDER BY id LIMIT %s", (int(since or 0), limit))
        for r in rows:
            r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
        return rows, (rows[-1]["id"] if rows else int(since or 0))

    def comment(self, slug, parent, name, content, code="", at=None):
        uid = new_uid("c")
        self.db.exec("INSERT INTO cl_event (uid, slug, code, kind, name, content, parent, owner, at) "
                     "VALUES (%s, %s, %s, 'comment', %s, %s, %s, 1, %s)",
                     (uid, slug, code or "", name[:MAX_NAME], content[:MAX_COMMENT], parent or "",
                      at or dt.datetime.now()))
        return uid

    def hide(self, uid, hidden):
        self.db.exec("UPDATE cl_event SET hidden=%s WHERE uid=%s", (int(bool(hidden)), uid))

    # ---------------- 訪客端（/b/ 留言板頁透過 pub_ API 呼叫）
    def pub_board(self, slug, code=""):
        b = self.db.row("SELECT * FROM cl_board WHERE slug=%s", (slug,))
        if not b:
            raise CloudError("找不到這個留言板（可能已經下架）")
        codes = json.loads(b["codes"] or "{}")
        likes = self.db.value("SELECT COALESCE(SUM(CASE kind WHEN 'like' THEN 1 WHEN 'unlike' THEN -1 END),0) "
                              "FROM cl_event WHERE slug=%s AND kind IN ('like','unlike')", (slug,))
        views = self.db.value("SELECT COUNT(*) FROM cl_event WHERE slug=%s AND kind='view'", (slug,))
        return dict(slug=slug, title=b["title"], html=b["html"], allow_comment=bool(b["allow_comment"]),
                    group=codes.get(code, ""), likes=int(likes or 0), views=int(views or 0),
                    updated=b["updated_at"].strftime("%Y-%m-%d %H:%M"), comments=self.pub_comments(slug))

    def pub_comments(self, slug):
        rows = self.db.rows("SELECT uid, parent, name, content, owner, at FROM cl_event "
                            "WHERE slug=%s AND kind='comment' AND hidden=0 ORDER BY id", (slug,))
        for r in rows:
            r["at"] = r["at"].strftime("%Y-%m-%d %H:%M")
        return rows

    def pub_event(self, slug, code, kind, visitor):
        if kind not in ("view", "like", "unlike", "share", "click"):
            raise CloudError("不支援的動作")
        if not self.db.value("SELECT 1 FROM cl_board WHERE slug=%s", (slug,)):
            raise CloudError("找不到這個留言板")
        self.db.exec("INSERT INTO cl_event (uid, slug, code, kind, visitor) VALUES (%s, %s, %s, %s, %s)",
                     (new_uid(), slug, (code or "")[:10], kind, (visitor or "")[:40]))
        return True

    def pub_comment(self, slug, code, visitor, name, content, parent=""):
        b = self.db.row("SELECT allow_comment FROM cl_board WHERE slug=%s", (slug,))
        if not b:
            raise CloudError("找不到這個留言板")
        if not b["allow_comment"]:
            raise CloudError("這個留言板已關閉留言")
        name, content = (name or "").strip()[:MAX_NAME], (content or "").strip()[:MAX_COMMENT]
        if not content:
            raise CloudError("請輸入留言內容")
        uid = new_uid("c")
        self.db.exec("INSERT INTO cl_event (uid, slug, code, kind, visitor, name, content, parent) "
                     "VALUES (%s, %s, %s, 'comment', %s, %s, %s, %s)",
                     (uid, slug, (code or "")[:10], (visitor or "")[:40], name or "訪客", content, parent or ""))
        return uid

    def media(self, mid):
        return self.db.row("SELECT mime, data FROM cl_media WHERE id=%s", (mid,))


# ======================================================================== Google Apps Script
class GasCloud:
    kind = "gas"

    def __init__(self, url, secret):
        if not (url or "").startswith("https://script.google.com/"):
            raise CloudError("請先在「系統設定 → 雲端留言板」貼上 Apps Script 網頁應用程式網址（https://script.google.com/macros/s/…/exec）")
        self.url, self.secret = url.strip(), (secret or "").strip()

    def _call(self, action, timeout=40, **kw):
        body = json.dumps(dict(kw, action=action, secret=self.secret), ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(self.url, data=body, headers={"Content-Type": "text/plain;charset=utf-8"})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                txt = r.read().decode("utf-8", "replace")
        except Exception as e:
            raise CloudError("連不到 Google 雲端：%s" % e)
        try:
            j = json.loads(txt)
        except ValueError:
            raise CloudError("Google 雲端回應不正確（請確認部署時「誰可以存取」選「所有人」）：" + txt[:160])
        if not j.get("ok"):
            raise CloudError(j.get("error") or "Google 雲端發生錯誤")
        return j.get("data")

    def ping(self):
        return self._call("ping", timeout=20)

    def put_board(self, slug, title, html, allow_comment, codes):
        self._call("put_board", slug=slug, title=title, html=html, allow_comment=int(bool(allow_comment)), codes=codes)

    def remove_board(self, slug):
        self._call("remove_board", slug=slug)

    def put_media(self, mid, mime, data):
        return self._call("put_media", timeout=180, id=mid, mime=mime, data=base64.b64encode(data).decode("ascii"))

    def events(self, since=0, limit=2000):
        d = self._call("events", since=int(since or 0), limit=limit)
        rows = d.get("rows") or []
        for r in rows:
            r["at"] = _utc_to_local(r.get("at"))
        return rows, int(d.get("next") or since or 0)

    def comment(self, slug, parent, name, content, code="", at=None):
        return self._call("comment", slug=slug, parent=parent or "", name=name[:MAX_NAME],
                          content=content[:MAX_COMMENT], code=code or "")

    def hide(self, uid, hidden):
        self._call("hide", uid=uid, hidden=int(bool(hidden)))


def _utc_to_local(s):
    """Apps Script 回傳 ISO 時間（UTC）→ 本機時間字串。"""
    if not s:
        return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        if t.tzinfo:
            t = t.astimezone().replace(tzinfo=None)
        return t.strftime("%Y-%m-%d %H:%M:%S")
    except ValueError:
        return str(s)[:19].replace("T", " ")


def board_link(base, slug, code="", api=""):
    """組出線上留言板網址。base 例：https://achir1015.github.io/zms-fbboard/b/ 或 http://192.168.1.5:8696/b/"""
    q = {"s": slug}
    if code:
        q["g"] = code
    if api:
        q["a"] = api
    return base + ("&" if "?" in base else "?") + urllib.parse.urlencode(q)


def gas_id(url):
    """Apps Script 網址中的部署代碼（放進留言板網址，讓 GitHub Pages 的頁面知道要連到誰的雲端）。"""
    try:
        parts = urllib.parse.urlparse(url).path.split("/")
        return parts[parts.index("s") + 1]
    except (ValueError, IndexError):
        return ""
