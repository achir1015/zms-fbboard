"""業務規則：FB 社團、留言板（含圖片影音）、發送批次（半自動發送）、雲端同步、即時統計與留言。

發送方式（半自動）：Meta 已關閉社團 API，程式不能替你貼文。程式依批次順序幫你
  1. 把這則要貼的文字（含社團專屬問候、線上留言板追蹤連結）複製到剪貼簿；
  2. 用你平常已登入 FB 的瀏覽器打開該社團；
  3. 你在 FB 按「留個言…」→ 貼上 → 加圖片（程式可複製圖片）→ 發佈；
  4. 回到程式按「已發佈」（可貼上 FB 貼文網址），程式記下發佈時間，並提醒下一則的間隔時間。
"""
import datetime as dt
import html as htmlmod
import json
import os
import re
import secrets
import uuid

from .cloud import GasCloud, LocalCloud, board_link, gas_id
from .core import Base, BizError
from .seed import DEFAULT_CFG
from .settings import data_dir

MEDIA_KINDS = {"image": ("image/",), "video": ("video/",), "audio": ("audio/",)}
MAX_MEDIA = {"image": 15 * 1024 * 1024, "video": 200 * 1024 * 1024, "audio": 50 * 1024 * 1024}
GAS_MAX_MEDIA = 35 * 1024 * 1024        # Apps Script 一次請求約 50MB（base64 會變大 1/3）
EXT_MIME = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
            ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
            ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg"}
STATUS_NAMES = {"queued": "待發送", "opened": "已開啟社團", "posted": "已發佈", "skipped": "略過"}


def _j(s, default):
    try:
        return json.loads(s) if s else default
    except (TypeError, ValueError):
        return default


def media_dir():
    d = os.path.join(data_dir(), "media")
    os.makedirs(d, exist_ok=True)
    return d


def split_tags(t):
    """「長照, 資料助秘，長照」→ ['長照', '資料助秘']（去空白、去重複、保留順序）"""
    out = []
    for x in str(t or "").replace("，", ",").replace("、", ",").split(","):
        x = x.strip()[:30]
        if x and x not in out:
            out.append(x)
    return out

def _fmt(t, f="%Y-%m-%d %H:%M"):
    return t.strftime(f) if t else ""


# ---------------------------------------------------------------- HTML 處理
_BAD_TAGS = re.compile(r"<\s*(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|base)\b[^>]*>"
                       r"(?:.*?<\s*/\s*\1\s*>)?", re.I | re.S)
_ON_ATTR = re.compile(r"\s+on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", re.I)
_JS_URL = re.compile(r"(href|src)\s*=\s*([\"'])\s*(javascript|vbscript|data:text)[^\"']*\2", re.I)


def clean_html(s):
    """留言板內容只留文字排版、超連結、圖片、影音（去掉 script、事件屬性、javascript: 連結）。"""
    s = _BAD_TAGS.sub("", s or "")
    s = _ON_ATTR.sub("", s)
    s = _JS_URL.sub(r'\1="#"', s)
    return s


def html_to_text(s):
    """把留言板內容轉成可以貼到 FB 的純文字：段落換行、超連結寫成「文字 網址」、圖片影音略過。"""
    s = s or ""
    s = re.sub(r"<a\b[^>]*href\s*=\s*[\"']([^\"']+)[\"'][^>]*>(.*?)</a>",
               lambda m: _link_text(m.group(2), m.group(1)), s, flags=re.I | re.S)
    s = re.sub(r"<(img|video|audio)\b[^>]*>(</\1>)?", "", s, flags=re.I)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    def _ol(m):                                       # 編號清單：1. 2. 3.
        n = [0]

        def li(_):
            n[0] += 1
            return "%d. " % n[0]
        return re.sub(r"<li\b[^>]*>", li, m.group(0), flags=re.I)
    s = re.sub(r"<ol\b.*?</ol>", _ol, s, flags=re.I | re.S)
    s = re.sub(r"<li\b[^>]*>", "• ", s, flags=re.I)
    s = re.sub(r"</(p|div|h[1-6]|li|blockquote|tr)>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = htmlmod.unescape(s).replace(" ", " ")
    lines = [ln.rstrip() for ln in s.split("\n")]
    out = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", out).strip()


def _link_text(inner, url):
    t = re.sub(r"<[^>]+>", "", inner or "").strip()
    t = htmlmod.unescape(t)
    if not t or t == url:
        return url
    return "%s %s" % (t, url)


class Board(Base):
    # ================================================================ 設定、偏好
    def cfg(self):
        out = dict(DEFAULT_CFG)
        for r in self.db.rows("SELECT k, v FROM sys_meta WHERE k LIKE 'cfg:%%'"):
            out[r["k"][4:]] = _j(r["v"], r["v"])
        return out

    OPEN_KEYS = {"owner_name", "link_text", "default_interval", "notify_comment"}

    def save_cfg(self, vals):
        vals = {k: v for k, v in (vals or {}).items() if k in DEFAULT_CFG}
        if not vals:
            return self.cfg()
        self.need("SYS") if set(vals) - self.OPEN_KEYS else self.need("SEND")
        for k, v in vals.items():
            if isinstance(DEFAULT_CFG[k], int) and not isinstance(v, bool):
                try:
                    v = int(v)
                except (TypeError, ValueError):
                    raise BizError("「%s」要填數字" % k)
            if k == "gas_url" and v and not str(v).startswith("https://script.google.com/"):
                raise BizError("Apps Script 網址要以 https://script.google.com/ 開頭，結尾是 /exec")
            self.db.exec("REPLACE INTO sys_meta (k, v) VALUES (%s, %s)", ("cfg:" + k, json.dumps(v, ensure_ascii=False)))
        self.log("cfg", "", json.dumps({k: v for k, v in vals.items() if k not in ("tunnel_token", "gas_secret")},
                                       ensure_ascii=False))
        return self.cfg()

    def pref(self, data=None):
        if not self.user:
            return {}
        cur = _j(self.db.value("SELECT data FROM sys_pref WHERE uid=%s", (self.uid,)), {})
        if data:
            cur.update(data)
            self.db.exec("REPLACE INTO sys_pref (uid, data) VALUES (%s, %s)", (self.uid, json.dumps(cur, ensure_ascii=False)))
        return cur

    # ================================================================ 雲端
    def cloud(self, cfg=None):
        cfg = cfg or self.cfg()
        if cfg.get("cloud_mode") == "gas":
            return GasCloud(cfg.get("gas_url"), cfg.get("gas_secret"))
        return LocalCloud(self.db)

    def cloud_for(self, board, cfg=None):
        """範例留言板一律放在本機雲端（不上傳到 Google）。"""
        return LocalCloud(self.db) if board.get("demo") else self.cloud(cfg)

    def link_base(self, cfg=None, local_base=""):
        """線上留言板頁的網址開頭。local_base 由伺服器傳入（本機／區網／外出連線網址）。"""
        cfg = cfg or self.cfg()
        if cfg.get("board_base"):
            b = cfg["board_base"].strip()
            return b if b.endswith(("/", "?", "&")) or "?" in b else b + "/"
        if cfg.get("cloud_mode") == "gas":
            from . import PAGES_BASE
            return PAGES_BASE + "b/"
        return (local_base or "http://127.0.0.1").rstrip("/") + "/b/"

    def link_for(self, board, code="", cfg=None, local_base=""):
        cfg = cfg or self.cfg()
        if board.get("demo") and cfg.get("cloud_mode") == "gas":
            cfg = dict(cfg, cloud_mode="local", board_base="")
        api = gas_id(cfg.get("gas_url", "")) if cfg.get("cloud_mode") == "gas" and not cfg.get("board_base") else ""
        return board_link(self.link_base(cfg, local_base), board["slug"], code, api)

    # ================================================================ 社團
    def groups(self, include_inactive=True):
        w = "" if include_inactive else " WHERE g.active=1"
        rows = self.db.rows(
            "SELECT g.*, COUNT(p.id) AS posts, SUM(p.status='posted') AS posted, MAX(p.posted_at) AS last_posted "
            "FROM fb_group g LEFT JOIN fb_post p ON p.group_id=g.id%s GROUP BY g.id ORDER BY g.sort, g.id" % w)
        for r in rows:
            r["posted"] = int(r["posted"] or 0)
            r["last_posted"] = _fmt(r["last_posted"])
            r["created_at"] = _fmt(r["created_at"])
        return rows

    def save_group(self, d):
        self.need("GROUP")
        name = (d.get("name") or "").strip()
        if not name:
            raise BizError("請輸入社團名稱")
        url = (d.get("url") or "").strip()
        if url and not re.match(r"^https?://(www\.|m\.|web\.)?facebook\.com/", url, re.I):
            raise BizError("社團網址要是 https://www.facebook.com/groups/… 這種格式")
        vals = dict(name=name[:80], url=url[:300], members=int(d.get("members") or 0), tag=(d.get("tag") or "")[:60],
                    color=(d.get("color") or "#1877f2")[:10], greeting=(d.get("greeting") or "")[:200],
                    rules=(d.get("rules") or "")[:400], gap_min=int(d.get("gap_min") or 0),
                    note=(d.get("note") or "")[:400], sort=int(d.get("sort") or 0), active=int(bool(d.get("active", 1))))
        if d.get("id"):
            self.db.exec("UPDATE fb_group SET %s WHERE id=%%s" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()) + (int(d["id"]),))
            gid = int(d["id"])
        else:
            gid = self.db.exec("INSERT INTO fb_group (%s) VALUES (%s)" % (", ".join(vals), ", ".join(["%s"] * len(vals))),
                               tuple(vals.values()))
        self.log("group_save", gid, name)
        return gid

    def delete_group(self, gid):
        self.need("GROUP")
        if self.db.value("SELECT 1 FROM fb_post WHERE group_id=%s LIMIT 1", (gid,)):
            self.db.exec("UPDATE fb_group SET active=0 WHERE id=%s", (gid,))
            self.log("group_off", gid)
            return "off"
        self.db.exec("DELETE FROM fb_group WHERE id=%s", (gid,))
        self.log("group_delete", gid)
        return "deleted"

    # ================================================================ 分類
    def categories(self):
        """分類清單＋每個分類有幾個留言板（留言板可以有多個分類）"""
        cats = self.db.rows("SELECT id, name, color, sort FROM fb_category ORDER BY sort, id")
        cnt = {}
        for r in self.db.rows("SELECT tag FROM fb_board"):
            for n in split_tags(r["tag"]):
                cnt[n] = cnt.get(n, 0) + 1
        for c in cats:
            c["boards"] = cnt.get(c["name"], 0)
        return cats

    def save_category(self, d):
        self.need("BOARD")
        name = (d.get("name") or "").strip().replace(",", "，")[:30]
        if not name:
            raise BizError("請輸入分類名稱")
        color = (d.get("color") or "#4B5563")[:10]
        dup = self.db.value("SELECT id FROM fb_category WHERE name=%s", (name,))
        if d.get("id"):
            cid = int(d["id"])
            old = self.db.value("SELECT name FROM fb_category WHERE id=%s", (cid,))
            if old is None:
                raise BizError("找不到這個分類")
            if dup and int(dup) != cid:
                raise BizError("已經有「%s」這個分類" % name)
            self.db.exec("UPDATE fb_category SET name=%s, color=%s WHERE id=%s", (name, color, cid))
            if old != name:                               # 改名：留言板上的分類一起改
                self._retag(lambda tags: [name if t == old else t for t in tags])
        else:
            if dup:
                raise BizError("已經有「%s」這個分類" % name)
            sort = int(self.db.value("SELECT COALESCE(MAX(sort),0)+1 FROM fb_category") or 1)
            cid = self.db.exec("INSERT INTO fb_category (name, color, sort) VALUES (%s,%s,%s)", (name, color, sort))
        self.log("category_save", cid, name)
        return cid

    def delete_category(self, cid):
        self.need("BOARD")
        name = self.db.value("SELECT name FROM fb_category WHERE id=%s", (int(cid),))
        if name is None:
            return False
        self.db.exec("DELETE FROM fb_category WHERE id=%s", (int(cid),))
        self._retag(lambda tags: [t for t in tags if t != name])   # 留言板本身不刪，只拿掉這個分類
        self.log("category_delete", cid, name)
        return True

    def sort_categories(self, ids):
        self.need("BOARD")
        for i, cid in enumerate(ids or []):
            self.db.exec("UPDATE fb_category SET sort=%s WHERE id=%s", (i + 1, int(cid)))
        return True

    def _retag(self, fn):
        for r in self.db.rows("SELECT id, tag FROM fb_board WHERE tag<>''"):
            old = split_tags(r["tag"])
            new = fn(old)
            if new != old:
                self.db.exec("UPDATE fb_board SET tag=%s WHERE id=%s", (",".join(new)[:200], r["id"]))

    # ================================================================ 留言板
    def boards(self, status=""):
        w, a = "", ()
        if status:
            w, a = " WHERE b.status=%s", (status,)
        rows = self.db.rows(
            "SELECT b.id, b.slug, b.title, b.tag, b.status, b.allow_comment, b.cloud_rev, b.rev, b.demo, b.created_by, "
            "b.created_at, b.updated_at, "
            "(SELECT COUNT(*) FROM fb_post p WHERE p.board_id=b.id) AS posts, "
            "(SELECT COUNT(*) FROM fb_post p WHERE p.board_id=b.id AND p.status='posted') AS posted, "
            "(SELECT COUNT(*) FROM fb_event e WHERE e.board_id=b.id AND e.kind='view') AS views, "
            "(SELECT COALESCE(SUM(CASE e.kind WHEN 'like' THEN 1 WHEN 'unlike' THEN -1 END),0) FROM fb_event e "
            " WHERE e.board_id=b.id AND e.kind IN ('like','unlike')) AS likes, "
            "(SELECT COUNT(*) FROM fb_comment c WHERE c.board_id=b.id AND c.is_owner=0) AS comments, "
            "(SELECT COUNT(*) FROM fb_comment c WHERE c.board_id=b.id AND c.is_owner=0 AND c.is_read=0) AS unread, "
            "(SELECT file FROM fb_media m WHERE m.board_id=b.id AND m.kind='image' ORDER BY m.id LIMIT 1) AS cover "
            "FROM fb_board b%s ORDER BY b.updated_at DESC, b.id DESC" % w, a)
        for r in rows:
            r["created_at"], r["updated_at"] = _fmt(r["created_at"]), _fmt(r["updated_at"])
            r["likes"] = int(r["likes"] or 0)
        return rows

    def board(self, bid):
        b = self.db.row("SELECT * FROM fb_board WHERE id=%s", (bid,))
        if not b:
            raise BizError("找不到留言板 #%s" % bid)
        b["created_at"], b["updated_at"] = _fmt(b["created_at"]), _fmt(b["updated_at"])
        b["media"] = self.db.rows("SELECT id, kind, name, file, mime, size, cloud_url FROM fb_media WHERE board_id=%s "
                                  "ORDER BY id", (bid,))
        b["auto_text"] = html_to_text(b["body"])
        return b

    def save_board(self, d):
        self.need("BOARD")
        title = (d.get("title") or "").strip()
        if not title:
            raise BizError("請輸入留言板標題")
        body = clean_html(d.get("body") or "")
        if len(body) > 4 * 1024 * 1024:
            raise BizError("內容太大：圖片請用「插入圖片」加入，不要直接貼上很大的圖")
        if "data:image" in body:
            raise BizError("內容裡有直接貼上的圖片，請改用「插入圖片」按鈕加入（才能上傳到線上留言板）")
        vals = dict(title=title[:120], body=body, fb_text=(d.get("fb_text") or "").strip()[:8000],
                    tag=",".join(split_tags(d.get("tag")))[:200], allow_comment=int(bool(d.get("allow_comment", 1))),
                    link_mode=d.get("link_mode") if d.get("link_mode") in ("end", "top", "none") else "end",
                    status=d.get("status") if d.get("status") in ("draft", "ready", "closed") else "draft")
        if d.get("id"):
            bid = int(d["id"])
            self.db.exec("UPDATE fb_board SET %s, rev=rev+1 WHERE id=%%s" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()) + (bid,))
        else:
            vals.update(slug=self._new_slug(), created_by=self.uid, demo=int(bool(d.get("demo"))))
            bid = self.db.exec("INSERT INTO fb_board (%s) VALUES (%s)" % (", ".join(vals), ", ".join(["%s"] * len(vals))),
                               tuple(vals.values()))
            for mid in d.get("media_ids") or []:          # 新留言板先插入的圖片（暫存在 board_id=0）
                self.db.exec("UPDATE fb_media SET board_id=%s WHERE id=%s AND board_id=0", (bid, int(mid)))
        self.log("board_save", bid, title)
        return bid

    def _new_slug(self):
        while True:
            s = secrets.token_urlsafe(6).replace("-", "x").replace("_", "y")[:8]
            if not self.db.value("SELECT 1 FROM fb_board WHERE slug=%s", (s,)):
                return s

    def copy_board(self, bid):
        self.need("BOARD")
        b = self.board(bid)
        nid = self.db.exec("INSERT INTO fb_board (slug, title, body, fb_text, tag, allow_comment, link_mode, status, created_by) "
                           "VALUES (%s, %s, %s, %s, %s, %s, %s, 'draft', %s)",
                           (self._new_slug(), (b["title"] + "（複本）")[:120], b["body"], b["fb_text"], b["tag"],
                            b["allow_comment"], b["link_mode"], self.uid))
        body = b["body"] or ""
        for m in b["media"]:
            new_id = self.db.exec("INSERT INTO fb_media (board_id, kind, name, file, mime, size) VALUES (%s,%s,%s,%s,%s,%s)",
                                  (nid, m["kind"], m["name"], m["file"], m["mime"], m["size"]))
            body = body.replace('data-mid="%d"' % m["id"], 'data-mid="%d"' % new_id)
        self.db.exec("UPDATE fb_board SET body=%s WHERE id=%s", (body, nid))
        self.log("board_copy", nid, "from %s" % bid)
        return nid

    def delete_board(self, bid):
        self.need("BOARD")
        b = self.board(bid)
        if self.db.value("SELECT 1 FROM fb_post WHERE board_id=%s AND status='posted' LIMIT 1", (bid,)):
            raise BizError("這個留言板已經發到社團了（有統計與留言），不能刪除；可以改成「已結束」停止留言")
        try:
            self.cloud_for(b).remove_board(b["slug"])
        except Exception:
            pass
        files = [m["file"] for m in b["media"]]
        self.db.exec("DELETE FROM fb_post WHERE board_id=%s", (bid,))
        self.db.exec("DELETE FROM fb_media WHERE board_id=%s", (bid,))
        self.db.exec("DELETE FROM fb_board WHERE id=%s", (bid,))
        for f in files:                                   # 別的留言板（複本）沒用到才刪檔
            if not self.db.value("SELECT 1 FROM fb_media WHERE file=%s", (f,)):
                try:
                    os.remove(os.path.join(media_dir(), f))
                except OSError:
                    pass
        self.log("board_delete", bid, b["title"])

    def add_media(self, board_id, name, data, mime=""):
        """插入圖片／影片／聲音：存到資料夾 media/，回傳給編輯器插入的資料。"""
        self.need("BOARD")
        ext = os.path.splitext(name or "")[1].lower()
        mime = mime or EXT_MIME.get(ext, "")
        kind = next((k for k, pre in MEDIA_KINDS.items() if mime.startswith(pre)), "")
        if not kind:
            raise BizError("只能插入圖片（jpg、png、gif、webp）、影片（mp4、webm、mov）或聲音（mp3、m4a、wav）")
        if len(data) > MAX_MEDIA[kind]:
            raise BizError("檔案太大（%s 最多 %d MB）" % ({"image": "圖片", "video": "影片", "audio": "聲音"}[kind],
                                                    MAX_MEDIA[kind] // 1024 // 1024))
        if not ext:
            ext = {v: k for k, v in EXT_MIME.items()}.get(mime, ".bin")
        fn = uuid.uuid4().hex[:16] + ext
        with open(os.path.join(media_dir(), fn), "wb") as f:
            f.write(data)
        mid = self.db.exec("INSERT INTO fb_media (board_id, kind, name, file, mime, size) VALUES (%s,%s,%s,%s,%s,%s)",
                           (int(board_id or 0), kind, (name or fn)[:200], fn, mime, len(data)))
        return dict(id=mid, kind=kind, name=name, file=fn, url="/media/" + fn, mime=mime, size=len(data))

    # ================================================================ 發送批次
    @staticmethod
    def _mode(nb, ng):
        return "%s:%s" % ("1" if nb == 1 else "N", "1" if ng == 1 else ("N" if nb == 1 else "M"))

    def plan_batch(self, board_ids, group_ids, pairs=None):
        """先預覽：會產生哪些「留言板 → 社團」，以及提醒（同社團間隔太短、社團版規、草稿未完成）。"""
        board_ids = [int(x) for x in board_ids or []]
        group_ids = [int(x) for x in group_ids or []]
        if pairs:
            pairs = [(int(b), int(g)) for b, g in pairs]
        else:
            pairs = [(b, g) for b in board_ids for g in group_ids]
        if not pairs:
            raise BizError("請至少選一個留言板和一個社團")
        bmap = {r["id"]: r for r in self.db.rows("SELECT id, title, status FROM fb_board")}
        gmap = {r["id"]: r for r in self.db.rows("SELECT * FROM fb_group")}
        warns, out = [], []
        for b, g in pairs:
            if b not in bmap or g not in gmap:
                raise BizError("選到的留言板或社團不存在")
            out.append(dict(board_id=b, group_id=g, board=bmap[b]["title"], group=gmap[g]["name"]))
        for b in sorted({p[0] for p in pairs}):
            if bmap[b]["status"] == "closed":
                warns.append("「%s」已結束，發出去的連結不能留言" % bmap[b]["title"])
        for g in sorted({p[1] for p in pairs}):
            grp = gmap[g]
            if not grp["url"]:
                warns.append("社團「%s」還沒填網址，發送時要自己打開社團" % grp["name"])
            if grp["gap_min"]:
                last = self.db.value("SELECT MAX(posted_at) FROM fb_post WHERE group_id=%s AND status='posted'", (g,))
                if last and (dt.datetime.now() - last).days < grp["gap_min"]:
                    warns.append("社團「%s」上次發文是 %s，版規建議隔 %d 天" % (grp["name"], _fmt(last), grp["gap_min"]))
            n = sum(1 for p in pairs if p[1] == g)
            if n > 1:
                warns.append("同一個社團「%s」要發 %d 則，建議分開幾天發，避免被管理員或 FB 判定洗版" % (grp["name"], n))
            if grp["rules"]:
                warns.append("「%s」版規：%s" % (grp["name"], grp["rules"]))
        nb, ng = len({p[0] for p in pairs}), len({p[1] for p in pairs})
        return dict(pairs=out, mode=self._mode(nb, ng), boards=nb, groups=ng, warns=warns)

    def create_batch(self, d):
        self.need("SEND")
        plan = self.plan_batch(d.get("board_ids"), d.get("group_ids"), d.get("pairs"))
        interval = max(0, int(d.get("interval") or self.cfg().get("default_interval") or 3))
        start = d.get("start_at") or ""
        start_at = dt.datetime.strptime(start.replace("T", " ")[:16], "%Y-%m-%d %H:%M") if start else dt.datetime.now()
        order = d.get("order") or "group"          # group＝同一社團的排在一起；board＝同一留言板的排在一起；mix＝交錯
        pairs = plan["pairs"]
        if order == "board":
            pairs.sort(key=lambda p: (p["board_id"], p["group_id"]))
        elif order == "mix":                       # 交錯：每一輪每個社團發一則，同一社團不連續
            byg = {}
            for p in pairs:
                byg.setdefault(p["group_id"], []).append(p)
            pairs = []
            while any(byg.values()):
                for g in list(byg):
                    if byg[g]:
                        pairs.append(byg[g].pop(0))
        name = (d.get("name") or "").strip() or "%s 發送（%s）" % (start_at.strftime("%m/%d %H:%M"), plan["mode"])
        with self.db.transaction():
            bid = self.db.exec("INSERT INTO fb_batch (name, mode, interval_min, start_at, created_by, demo) "
                               "VALUES (%s, %s, %s, %s, %s, %s)",
                               (name[:80], plan["mode"], interval, start_at, self.uid, int(bool(d.get("demo")))))
            for i, p in enumerate(pairs):
                self.db.exec("INSERT INTO fb_post (batch_id, board_id, group_id, code, seq, due_at, demo) "
                             "VALUES (%s, %s, %s, %s, %s, %s, %s)",
                             (bid, p["board_id"], p["group_id"], self._new_code(), i + 1,
                              start_at + dt.timedelta(minutes=interval * i), int(bool(d.get("demo")))))
        self.log("batch_create", bid, "%s %d 則" % (plan["mode"], len(pairs)))
        return dict(id=bid, count=len(pairs), mode=plan["mode"])

    def _new_code(self):
        while True:
            c = secrets.token_hex(3)
            if not self.db.value("SELECT 1 FROM fb_post WHERE code=%s", (c,)):
                return c

    def batches(self, limit=60):
        rows = self.db.rows(
            "SELECT b.*, COUNT(p.id) AS total, SUM(p.status='posted') AS posted, SUM(p.status='skipped') AS skipped, "
            "SUM(p.status IN ('queued','opened')) AS waiting FROM fb_batch b LEFT JOIN fb_post p ON p.batch_id=b.id "
            "GROUP BY b.id ORDER BY b.id DESC LIMIT %s", (limit,))
        for r in rows:
            for k in ("posted", "skipped", "waiting"):
                r[k] = int(r[k] or 0)
            r["start_at"], r["created_at"] = _fmt(r["start_at"]), _fmt(r["created_at"])
        return rows

    def posts(self, batch_id=None, status="", board_id=None, group_id=None, limit=500):
        where, args = [], []
        if batch_id:
            where.append("p.batch_id=%s")
            args.append(int(batch_id))
        if status == "waiting":
            where.append("p.status IN ('queued','opened')")
        elif status:
            where.append("p.status=%s")
            args.append(status)
        if board_id:
            where.append("p.board_id=%s")
            args.append(int(board_id))
        if group_id:
            where.append("p.group_id=%s")
            args.append(int(group_id))
        rows = self.db.rows(
            "SELECT p.*, b.title AS board, b.slug, g.name AS grp, g.url AS group_url, g.color, g.members, "
            "(SELECT COUNT(*) FROM fb_event e WHERE e.post_id=p.id AND e.kind='view') AS views, "
            "(SELECT COUNT(*) FROM fb_comment c WHERE c.post_id=p.id AND c.is_owner=0) AS comments "
            "FROM fb_post p JOIN fb_board b ON b.id=p.board_id JOIN fb_group g ON g.id=p.group_id%s "
            "ORDER BY (p.status IN ('queued','opened')) DESC, p.batch_id DESC, p.seq LIMIT %%s"
            % ((" WHERE " + " AND ".join(where)) if where else ""), tuple(args) + (limit,))
        for r in rows:
            for k in ("due_at", "opened_at", "posted_at", "created_at"):
                r[k] = _fmt(r[k])
            r["status_name"] = STATUS_NAMES.get(r["status"], r["status"])
        return rows

    def post_text(self, post, board=None, group=None, cfg=None, local_base=""):
        """這一則要貼到 FB 的文字：社團問候＋內容（純文字）＋線上留言板追蹤連結。"""
        cfg = cfg or self.cfg()
        board = board or self.board(post["board_id"])
        group = group or self.db.row("SELECT * FROM fb_group WHERE id=%s", (post["group_id"],))
        custom = (board.get("fb_text") or "").strip()
        if custom:                                     # 自己寫的 FB 文字：可用 {社團}、{標題}
            text = custom.replace("{社團}", group["name"]).replace("{標題}", board["title"])
        else:                                          # 自動：【標題】＋內容轉純文字
            text = "【%s】\n%s" % (board["title"], html_to_text(board.get("body")))
        greet = (group.get("greeting") or "").replace("{社團}", group["name"]).strip()
        if greet:
            text = greet + "\n\n" + text
        link = self.link_for(board, post["code"], cfg, local_base)
        lt = (cfg.get("link_text") or "").strip()
        if board.get("link_mode") == "top":
            text = "%s%s\n\n%s" % (lt, link, text)
        elif board.get("link_mode") != "none":
            text = "%s\n\n%s%s" % (text, lt, link)
        return text, link

    def open_post(self, pid, local_base=""):
        """半自動發送第 1 步：先把留言板上傳到雲端，回傳要複製的文字、社團網址、圖片影音清單。"""
        self.need("SEND")
        p = self.db.row("SELECT * FROM fb_post WHERE id=%s", (pid,))
        if not p:
            raise BizError("找不到這則發送")
        board = self.board(p["board_id"])
        group = self.db.row("SELECT * FROM fb_group WHERE id=%s", (p["group_id"],))
        cfg = self.cfg()
        cloud_msg = ""
        if board["link_mode"] != "none":
            try:
                self.publish(p["board_id"], cfg=cfg, local_base=local_base)
            except Exception as e:
                cloud_msg = "線上留言板上傳失敗（連結暫時打不開）：%s" % e
        text, link = self.post_text(p, board, group, cfg, local_base)
        if p["status"] == "queued":
            self.db.exec("UPDATE fb_post SET status='opened', opened_at=NOW() WHERE id=%s", (pid,))
        self.log("post_open", pid, "%s → %s" % (board["title"], group["name"]))
        nxt = self.db.row("SELECT p.id, p.due_at, g.name FROM fb_post p JOIN fb_group g ON g.id=p.group_id "
                          "WHERE p.batch_id<=>%s AND p.status='queued' AND p.id<>%s ORDER BY p.seq LIMIT 1",
                          (p["batch_id"], pid))
        return dict(id=pid, text=text, link=link, group=group["name"], group_url=group["url"], board=board["title"],
                    media=[dict(m, url="/media/" + m["file"]) for m in board["media"]], cloud_error=cloud_msg,
                    rules=group["rules"],
                    next=dict(id=nxt["id"], group=nxt["name"], due=_fmt(nxt["due_at"])) if nxt else None)

    def mark_posted(self, pid, fb_url="", note=""):
        self.need("SEND")
        fb_url = (fb_url or "").strip()
        if fb_url and not re.match(r"^https?://([a-z]+\.)?facebook\.com/", fb_url, re.I):
            raise BizError("FB 貼文網址要是 https://www.facebook.com/… 開頭（不知道可以先空白）")
        self.db.exec("UPDATE fb_post SET status='posted', posted_at=COALESCE(posted_at, NOW()), fb_url=%s, "
                     "note=%s, posted_by=%s WHERE id=%s", (fb_url[:400], (note or "")[:400], self.uid, pid))
        self.log("post_done", pid, fb_url)
        return self._batch_progress(pid)

    def skip_post(self, pid, note=""):
        self.need("SEND")
        self.db.exec("UPDATE fb_post SET status='skipped', note=%s WHERE id=%s", ((note or "")[:400], pid))
        self.log("post_skip", pid, note)
        return self._batch_progress(pid)

    def reset_post(self, pid):
        self.need("SEND")
        self.db.exec("UPDATE fb_post SET status='queued', opened_at=NULL WHERE id=%s AND status<>'posted'", (pid,))
        return True

    def edit_post(self, pid, d):
        """發佈後補資料：FB 貼文網址、FB 上的心情／留言／分享數（手動更新）、發佈時間、備註。"""
        self.need("STAT") if set(d) <= {"fb_likes", "fb_comments", "fb_shares"} else self.need("SEND")
        vals = {}
        for k in ("fb_likes", "fb_comments", "fb_shares"):
            if k in d:
                vals[k] = max(0, int(d.get(k) or 0))
        if "fb_url" in d:
            u = (d.get("fb_url") or "").strip()
            if u and not re.match(r"^https?://([a-z]+\.)?facebook\.com/", u, re.I):
                raise BizError("FB 貼文網址要是 https://www.facebook.com/… 開頭")
            vals["fb_url"] = u[:400]
        if "note" in d:
            vals["note"] = (d.get("note") or "")[:400]
        if d.get("posted_at"):
            vals["posted_at"] = d["posted_at"].replace("T", " ")[:16]
        if vals:
            self.db.exec("UPDATE fb_post SET %s WHERE id=%%s" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()) + (pid,))
            self.log("post_edit", pid, json.dumps(vals, ensure_ascii=False, default=str))
        return True

    def delete_post(self, pid):
        self.need("SEND")
        p = self.db.row("SELECT status FROM fb_post WHERE id=%s", (pid,))
        if p and p["status"] == "posted" and self.db.value(
                "SELECT 1 FROM fb_event WHERE post_id=%s UNION SELECT 1 FROM fb_comment WHERE post_id=%s LIMIT 1", (pid, pid)):
            raise BizError("這則已經有人瀏覽或留言，不能刪除（統計會對不起來）")
        self.db.exec("DELETE FROM fb_post WHERE id=%s", (pid,))
        self.log("post_delete", pid)

    def delete_batch(self, bid):
        self.need("SEND")
        if self.db.value("SELECT 1 FROM fb_post WHERE batch_id=%s AND status='posted' LIMIT 1", (bid,)):
            self.db.exec("DELETE FROM fb_post WHERE batch_id=%s AND status<>'posted'", (bid,))
            self.log("batch_trim", bid)
            return "trim"
        self.db.exec("DELETE FROM fb_post WHERE batch_id=%s", (bid,))
        self.db.exec("DELETE FROM fb_batch WHERE id=%s", (bid,))
        self.log("batch_delete", bid)
        return "deleted"

    def _batch_progress(self, pid):
        bid = self.db.value("SELECT batch_id FROM fb_post WHERE id=%s", (pid,))
        r = self.db.row("SELECT COUNT(*) AS total, SUM(status='posted') AS posted, SUM(status IN ('queued','opened')) AS waiting, "
                        "MIN(CASE WHEN status='queued' THEN id END) AS next_id FROM fb_post WHERE batch_id<=>%s", (bid,))
        b = self.db.row("SELECT interval_min FROM fb_batch WHERE id=%s", (bid,)) if bid else None
        return dict(total=int(r["total"] or 0), posted=int(r["posted"] or 0), waiting=int(r["waiting"] or 0),
                    next_id=r["next_id"], interval=(b or {}).get("interval_min", 0))

    # ================================================================ 上傳到雲端
    def publish(self, bid, cfg=None, force=False, local_base=""):
        """把留言板（含圖片影音、所有追蹤代碼）上傳到雲端；內容沒改過就只更新追蹤代碼。"""
        cfg = cfg or self.cfg()
        b = self.board(bid)
        cloud = self.cloud_for(b, cfg)
        html = b["body"] or ""
        for m in b["media"]:
            if force or not m["cloud_url"] or (cloud.kind == "local") != m["cloud_url"].startswith("/cmedia/"):
                path = os.path.join(media_dir(), m["file"])
                if not os.path.isfile(path):
                    continue
                size = os.path.getsize(path)
                if cloud.kind == "gas" and size > GAS_MAX_MEDIA:
                    raise BizError("「%s」太大（%d MB），Google 雲端一次最多約 35 MB：影片請先上傳 YouTube，"
                                   "再在留言板插入 YouTube 超連結" % (m["name"], size // 1024 // 1024))
                with open(path, "rb") as f:
                    r = cloud.put_media("%s-%d" % (b["slug"], m["id"]), m["mime"], f.read())
                m["cloud_url"] = r.get("url") or ""
                m["embed"] = r.get("embed") or ""
                url = m["cloud_url"] + ("|" + m["embed"] if m["embed"] else "")
                self.db.exec("UPDATE fb_media SET cloud_url=%s WHERE id=%s", (url[:400], m["id"]))
            else:
                m["cloud_url"], _, m["embed"] = m["cloud_url"].partition("|")
        html = self._cloud_html(html, {m["id"]: m for m in b["media"]})
        codes = {r["code"]: r["name"] for r in self.db.rows(
            "SELECT p.code, g.name FROM fb_post p JOIN fb_group g ON g.id=p.group_id WHERE p.board_id=%s", (bid,))}
        cloud.put_board(b["slug"], b["title"], html, b["allow_comment"] and b["status"] != "closed", codes)
        self.db.exec("UPDATE fb_board SET cloud_rev=rev WHERE id=%s", (bid,))
        return dict(link=self.link_for(b, "", cfg, local_base), media=len(b["media"]))

    @staticmethod
    def _cloud_html(html, media):
        def rep(m):
            tag = m.group(0)
            mm = re.search(r'data-mid="(\d+)"', tag)
            info = media.get(int(mm.group(1))) if mm else None
            if not info or not info.get("cloud_url"):
                return tag
            if info.get("embed") and info["kind"] in ("video", "audio"):
                return ('<iframe class="mv" src="%s" allow="autoplay" allowfullscreen loading="lazy"></iframe>'
                        % htmlmod.escape(info["embed"]))
            return re.sub(r'src="[^"]*"', 'src="%s"' % htmlmod.escape(info["cloud_url"]), tag, count=1)
        return re.sub(r"<(img|video|audio)\b[^>]*>(?:\s*</\1>)?", rep, html, flags=re.I)

    # ================================================================ 同步（雲端 → 本機）
    def sync(self, cloud=None):
        """把雲端的瀏覽、按讚、留言抓回本機資料庫。回傳新增數量。"""
        cloud = cloud or self.cloud()
        since = int(self.db.value("SELECT v FROM sys_meta WHERE k=%s", ("sync:" + cloud.kind,)) or 0)
        new_ev = new_cm = 0
        slugs = {r["slug"]: (r["id"], r["demo"]) for r in self.db.rows("SELECT id, slug, demo FROM fb_board")}
        codes = {r["code"]: r["id"] for r in self.db.rows("SELECT id, code FROM fb_post")}
        for _ in range(20):
            rows, nxt = cloud.events(since)
            if not rows:
                break
            for r in rows:
                if r["slug"] not in slugs:
                    continue
                bid, demo = slugs[r["slug"]]
                pid = codes.get(r.get("code") or "")
                if r["kind"] == "comment":
                    n = self.db.exec(
                        "INSERT INTO fb_comment (cloud_id, board_id, post_id, parent, name, content, is_owner, hidden, "
                        "is_read, at, demo) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) "
                        "ON DUPLICATE KEY UPDATE hidden=VALUES(hidden)",
                        (r["uid"], bid, pid, r.get("parent") or "", r.get("name") or "", r.get("content") or "",
                         int(r.get("owner") or 0), int(r.get("hidden") or 0), int(r.get("owner") or 0), r["at"], demo))
                    new_cm += 1 if n and not r.get("owner") else 0
                else:
                    n = self.db.exec("INSERT IGNORE INTO fb_event (cloud_id, board_id, post_id, kind, visitor, at, demo) "
                                     "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                                     (r["uid"], bid, pid, r["kind"], r.get("visitor") or "", r["at"], demo))
                    new_ev += 1 if n else 0
            since = nxt
            self.db.exec("REPLACE INTO sys_meta (k, v) VALUES (%s, %s)", ("sync:" + cloud.kind, str(since)))
            if len(rows) < 2000:
                break
        self.db.exec("REPLACE INTO sys_meta (k, v) VALUES ('sync:at', %s)",
                     (json.dumps(dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")),))
        return dict(events=new_ev, comments=new_cm, since=since)

    # ================================================================ 留言
    def comments(self, board_id=None, unread=False, q="", limit=300):
        where, args = [], []
        if board_id:
            where.append("c.board_id=%s")
            args.append(int(board_id))
        if unread:
            where.append("c.is_read=0 AND c.is_owner=0")
        if q:
            where.append("(c.content LIKE %s OR c.name LIKE %s)")
            args += ["%" + q + "%"] * 2
        rows = self.db.rows(
            "SELECT c.*, b.title AS board, g.name AS grp, g.color FROM fb_comment c JOIN fb_board b ON b.id=c.board_id "
            "LEFT JOIN fb_post p ON p.id=c.post_id LEFT JOIN fb_group g ON g.id=p.group_id%s ORDER BY c.at DESC, c.id DESC "
            "LIMIT %%s" % ((" WHERE " + " AND ".join(where)) if where else ""), tuple(args) + (limit,))
        for r in rows:
            r["at"] = _fmt(r["at"])
        return rows

    def reply(self, board_id, parent, content):
        self.need("STAT")
        content = (content or "").strip()
        if not content:
            raise BizError("請輸入回覆內容")
        b = self.board(board_id)
        if b["cloud_rev"] == 0:
            self.publish(board_id)
        cfg = self.cfg()
        name = cfg.get("owner_name") or "版主"
        cloud = self.cloud_for(b, cfg)
        uid = cloud.comment(b["slug"], parent or "", name, content)
        self.db.exec("INSERT IGNORE INTO fb_comment (cloud_id, board_id, parent, name, content, is_owner, is_read, at, demo) "
                     "VALUES (%s,%s,%s,%s,%s,1,1,NOW(),%s)", (uid, board_id, parent or "", name, content[:1000], b["demo"]))
        if parent:
            self.db.exec("UPDATE fb_comment SET is_read=1 WHERE cloud_id=%s", (parent,))
        self.log("reply", board_id, content[:80])
        return uid

    def hide_comment(self, cid, hidden=True):
        self.need("STAT")
        c = self.db.row("SELECT * FROM fb_comment WHERE id=%s", (cid,))
        if not c:
            raise BizError("找不到留言")
        demo = self.db.value("SELECT demo FROM fb_board WHERE id=%s", (c["board_id"],))
        self.cloud_for({"demo": demo}).hide(c["cloud_id"], hidden)
        self.db.exec("UPDATE fb_comment SET hidden=%s, is_read=1 WHERE id=%s", (int(bool(hidden)), cid))
        self.log("comment_hide" if hidden else "comment_show", cid, (c["content"] or "")[:60])

    def mark_read(self, ids=None, board_id=None):
        self.need("STAT", 1)
        if ids:
            self.db.exec("UPDATE fb_comment SET is_read=1 WHERE id IN (%s)" % ",".join(str(int(i)) for i in ids))
        elif board_id:
            self.db.exec("UPDATE fb_comment SET is_read=1 WHERE board_id=%s", (int(board_id),))
        else:
            self.db.exec("UPDATE fb_comment SET is_read=1")
        return True

    # ================================================================ 統計
    def stats_by_category(self):
        """分類統計：每個分類的留言板數、發佈、瀏覽、按讚、留言（一個留言板有多個分類時，每個分類都算一次）"""
        cats = self.db.rows("SELECT name, color FROM fb_category ORDER BY sort, id")
        out = {c["name"]: dict(name=c["name"], color=c["color"], boards=0, posted=0, views=0, likes=0, comments=0, unread=0,
                               fb=0) for c in cats}
        fb = {r["board_id"]: int(r["n"] or 0) for r in self.db.rows(
            "SELECT board_id, SUM(fb_likes+fb_comments+fb_shares) AS n FROM fb_post WHERE status='posted' GROUP BY board_id")}
        for b in self.boards():
            tags = split_tags(b["tag"]) or ["（未分類）"]
            for t in tags:
                if t not in out:
                    out[t] = dict(name=t, color="#adb5bd", boards=0, posted=0, views=0, likes=0, comments=0, unread=0, fb=0, extra=1)
                o = out[t]
                o["boards"] += 1
                for k in ("posted", "views", "likes", "comments", "unread"):
                    o[k] += int(b[k] or 0)
                o["fb"] += fb.get(b["id"], 0)
        return [o for o in out.values() if o["boards"]]

    def stats(self, board_id=None, days=14):
        """即時統計：總覽數字、各社團成效、每日趨勢、每小時熱度、最新留言。"""
        bw, ba = ("AND e.board_id=%s", (int(board_id),)) if board_id else ("", ())
        cw = "AND c.board_id=%s" % int(board_id) if board_id else ""
        since = dt.datetime.now().replace(hour=0, minute=0, second=0, microsecond=0) - dt.timedelta(days=days - 1)
        k = self.db.row("SELECT SUM(kind='view') AS views, COUNT(DISTINCT CASE WHEN kind='view' THEN visitor END) AS visitors, "
                        "SUM(CASE kind WHEN 'like' THEN 1 WHEN 'unlike' THEN -1 ELSE 0 END) AS likes, "
                        "SUM(kind='share') AS shares, SUM(kind='view' AND at>=CURDATE()) AS today "
                        "FROM fb_event e WHERE 1=1 " + bw, ba)
        c = self.db.row("SELECT COUNT(*) AS comments, SUM(is_read=0) AS unread, SUM(at>=CURDATE()) AS today "
                        "FROM fb_comment c WHERE is_owner=0 " + cw)
        pw = "AND p.board_id=%s" % int(board_id) if board_id else ""
        p = self.db.row("SELECT SUM(status='posted') AS posted, SUM(status IN ('queued','opened')) AS waiting, "
                        "SUM(fb_likes) AS fb_likes, SUM(fb_comments) AS fb_comments, SUM(fb_shares) AS fb_shares "
                        "FROM fb_post p WHERE 1=1 " + pw)
        kpi = dict(views=int(k["views"] or 0), visitors=int(k["visitors"] or 0), likes=int(k["likes"] or 0),
                   shares=int(k["shares"] or 0), views_today=int(k["today"] or 0),
                   comments=int(c["comments"] or 0), unread=int(c["unread"] or 0), comments_today=int(c["today"] or 0),
                   posted=int(p["posted"] or 0), waiting=int(p["waiting"] or 0), fb_likes=int(p["fb_likes"] or 0),
                   fb_comments=int(p["fb_comments"] or 0), fb_shares=int(p["fb_shares"] or 0))
        by_group = self.db.rows(
            "SELECT g.id, g.name, g.color, g.members, COUNT(DISTINCT p.id) AS posts, "
            "(SELECT COUNT(*) FROM fb_event e JOIN fb_post pp ON pp.id=e.post_id WHERE pp.group_id=g.id AND e.kind='view' %s) AS views, "
            "(SELECT COALESCE(SUM(CASE e.kind WHEN 'like' THEN 1 WHEN 'unlike' THEN -1 END),0) FROM fb_event e JOIN fb_post pp "
            " ON pp.id=e.post_id WHERE pp.group_id=g.id AND e.kind IN ('like','unlike') %s) AS likes, "
            "(SELECT COUNT(*) FROM fb_comment c JOIN fb_post pp ON pp.id=c.post_id WHERE pp.group_id=g.id AND c.is_owner=0 %s) AS comments, "
            "SUM(p.fb_likes) AS fb_likes, SUM(p.fb_comments) AS fb_comments, MAX(p.posted_at) AS last_posted "
            "FROM fb_group g JOIN fb_post p ON p.group_id=g.id AND p.status='posted' %s GROUP BY g.id ORDER BY views DESC"
            % (bw.replace("e.board_id", "pp.board_id") % ba if ba else "",
               bw.replace("e.board_id", "pp.board_id") % ba if ba else "",
               cw.replace("c.board_id", "pp.board_id"), pw))
        for r in by_group:
            r["likes"] = int(r["likes"] or 0)
            r["fb_likes"], r["fb_comments"] = int(r["fb_likes"] or 0), int(r["fb_comments"] or 0)
            r["last_posted"] = _fmt(r["last_posted"])
            r["rate"] = round(r["views"] * 100.0 / r["members"], 1) if r["members"] else None
        daily = {(since + dt.timedelta(days=i)).strftime("%m/%d"): dict(views=0, likes=0, comments=0) for i in range(days)}
        for r in self.db.rows("SELECT DATE(at) AS d, SUM(kind='view') AS v, SUM(CASE kind WHEN 'like' THEN 1 WHEN 'unlike' "
                              "THEN -1 ELSE 0 END) AS l FROM fb_event e WHERE at>=%s " + bw + " GROUP BY DATE(at)",
                              (since,) + ba):
            key = r["d"].strftime("%m/%d")
            if key in daily:
                daily[key].update(views=int(r["v"] or 0), likes=int(r["l"] or 0))
        for r in self.db.rows("SELECT DATE(at) AS d, COUNT(*) AS n FROM fb_comment c WHERE is_owner=0 AND at>=%s "
                              + cw + " GROUP BY DATE(at)", (since,)):
            key = r["d"].strftime("%m/%d")
            if key in daily:
                daily[key]["comments"] = int(r["n"])
        hours = [0] * 24
        for r in self.db.rows("SELECT HOUR(at) AS h, COUNT(*) AS n FROM fb_event e WHERE kind='view' AND at>=%s "
                              + bw + " GROUP BY HOUR(at)", (since,) + ba):
            hours[int(r["h"])] = int(r["n"])
        by_board = [] if board_id else [dict(id=b["id"], title=b["title"], views=b["views"], likes=b["likes"],
                                             comments=b["comments"], unread=b["unread"], posted=b["posted"], status=b["status"], tag=b["tag"])
                                        for b in self.boards()]
        posts = self.posts(board_id=board_id, status="posted", limit=200) if board_id else []
        by_cat = self.stats_by_category() if not board_id else []
        last_sync = _j(self.db.value("SELECT v FROM sys_meta WHERE k='sync:at'"), "")
        return dict(kpi=kpi, by_group=by_group, by_board=by_board, by_cat=by_cat, posts=posts,
                    daily=[dict(day=d, **v) for d, v in daily.items()], hours=hours,
                    latest=self.comments(board_id=board_id, limit=8), last_sync=last_sync)

    def live(self):
        r = self.db.row("SELECT (SELECT COUNT(*) FROM fb_comment WHERE is_read=0 AND is_owner=0) AS unread, "
                        "(SELECT COUNT(*) FROM fb_post WHERE status IN ('queued','opened')) AS waiting, "
                        "(SELECT COUNT(*) FROM fb_post WHERE status='queued' AND due_at<=NOW()) AS due, "
                        "(SELECT COUNT(*) FROM fb_event WHERE kind='view' AND at>=CURDATE()) AS views_today, "
                        "(SELECT COALESCE(MAX(id),0) FROM fb_event) AS ev, (SELECT COALESCE(MAX(id),0) FROM fb_comment) AS cm")
        out = {k: int(v or 0) for k, v in r.items()}
        out["seq"] = "%d-%d" % (out["ev"], out["cm"])
        return out

    def export_csv(self, board_id=None):
        """匯出統計（Excel 可開的 CSV，含 BOM）：每則發送一列＋所有留言。"""
        self.need("STAT")
        import csv
        import io
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["留言板", "社團", "發佈時間", "FB 貼文網址", "線上瀏覽", "線上留言", "FB 心情", "FB 留言", "FB 分享"])
        for p in self.posts(board_id=board_id, status="posted", limit=5000):
            w.writerow([p["board"], p["grp"], p["posted_at"], p["fb_url"], p["views"], p["comments"], p["fb_likes"],
                        p["fb_comments"], p["fb_shares"]])
        w.writerow([])
        w.writerow(["留言板", "來自社團", "留言日期", "稱呼", "內容", "版主回覆", "已隱藏"])
        for c in self.comments(board_id=board_id, limit=100000):
            w.writerow([c["board"], c["grp"] or "", c["at"], c["name"], c["content"], "是" if c["is_owner"] else "",
                        "是" if c["hidden"] else ""])
        return "﻿" + buf.getvalue()
