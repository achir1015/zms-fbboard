"""虛擬測試範例：使用者自己的 4 個 FB 社團＋3 個示範留言板＋14 天的瀏覽、按讚、留言紀錄，
另有「虛擬訪客模擬」每幾秒自動來一位訪客（瀏覽、按讚、留言），可以看即時統計怎麼跳動。

範例資料都標記 demo=1，「清除範例」一鍵刪除；範例的發送紀錄是虛擬的（沒有真的貼到 FB）。
範例都放在「本機雲端」，不會上傳到 Google 雲端。
"""
import datetime as dt
import os
import random
import shutil
import threading
import time

from .board import Board, media_dir
from .cloud import LocalCloud, new_uid
from .settings import resource_dir

GROUPS = [
    dict(name="長照學園", url="https://www.facebook.com/groups/1817991231770115", members=2600, tag="長照,學習",
         color="#2f9e44", greeting="長照學園的夥伴們好～", rules="分享長照知識為主，勿發商業廣告", gap_min=3),
    dict(name="社區人文資訊團隊", url="https://www.facebook.com/groups/achir1015", members=850, tag="社區,資訊",
         color="#1877f2", greeting="各位社區夥伴好，分享一則訊息：", rules="", gap_min=0),
    dict(name="樹林慈濟人", url="https://www.facebook.com/groups/218094758388662", members=1400, tag="慈濟,志工",
         color="#e8590c", greeting="感恩樹林的師兄師姊們：", rules="活動訊息請註明時間地點", gap_min=1),
    dict(name="慈園第八屆同學會", url="https://www.facebook.com/groups/1721857591432979", members=120, tag="同學會",
         color="#ae3ec9", greeting="親愛的同學們好！", rules="", gap_min=0),
]

BOARDS = [
    dict(title="長照 2.0 喘息服務怎麼申請？一張圖看懂", tag="長照", img="demo-care.jpg", video="demo-clip.mp4",
         html="<h2>家裡有長輩需要照顧，照顧者也需要休息</h2>"
              "<p>長照 2.0 的<b>喘息服務</b>，可以請照顧服務員到家裡幫忙，或讓長輩到日照中心、機構住幾天，讓主要照顧者喘口氣。</p>"
              "{img}"
              "<h3>申請三步驟</h3><ol><li>撥打長照專線 <b>1966</b>（前 5 分鐘免費）</li>"
              "<li>照管專員到家評估失能等級</li><li>個管師幫你擬定照顧計畫、安排服務</li></ol>"
              "<p>詳細說明請看衛福部長照專區：<a href=\"https://1966.gov.tw/\">長照 2.0 官方網站</a></p>"
              "<p>下面是一段 5 秒的示範影片：</p>{video}"
              "<p>有問題歡迎在下面留言，我們會一一回覆 🙏</p>"),
    dict(title="樹林社區歲末祈福暨環保市集", tag="活動", img="demo-market.jpg",
         html="<h2>🎍 歲末祈福・環保市集・二手義賣</h2>"
              "<p>時間：<b>12 月 21 日（星期日）上午 9 點到 12 點</b><br>地點：樹林區社區活動中心前廣場</p>"
              "{img}"
              "<ul><li>環保餐具 DIY</li><li>二手衣物、書籍義賣（所得全數捐助急難救助）</li><li>祈福卡書寫與點燈</li></ul>"
              "<p>請自備環保杯與購物袋，一起疼惜大地 🌏</p>"
              "<p>報名表單：<a href=\"https://forms.gle/\">點這裡填寫報名表</a></p>"),
    dict(title="慈園第八屆同學會 報名開跑！", tag="同學會", img="demo-reunion.jpg", audio="demo-voice.mp3",
         html="<h2>畢業好多年了，一起回來聚聚吧！</h2>"
              "<p>日期：明年 1 月 18 日（星期六）中午<br>地點：板橋某餐廳（確定後公告）<br>費用：每人 800 元</p>"
              "{img}"
              "<p>請在下面留言「+1」並寫上姓名，方便統計人數；也歡迎留下近況、想念的老師 😊</p>"
              "<p>聽聽班代的邀請：</p>{audio}"),
]

COMMENTS = {
    0: ["請問喘息服務一年可以用幾天？", "感謝分享，正好需要！", "1966 打過了，專員下週來評估", "日照中心要排隊嗎？",
        "我媽是輕度失能也可以申請嗎？", "這張圖很清楚，已分享給家人", "外籍看護的家庭也可以用喘息服務嗎？"],
    1: ["感恩分享，當天會帶家人去", "請問可以捐二手玩具嗎？", "環保餐具 DIY 要報名嗎？", "去年參加過很溫馨",
        "我可以去當志工嗎？", "下雨會照常舉辦嗎？"],
    2: ["+1 王小明", "+1 陳美玲，好想大家！", "+1 林志豪 攜伴一位", "好懷念以前的日子", "+1 張雅婷，可以帶小孩嗎？",
        "想念導師！有邀請老師嗎？", "人在國外不能參加，祝大家玩得開心"],
}
HOURS = [7, 8, 9, 10, 12, 12, 13, 13, 17, 18, 19, 20, 20, 21, 21, 21, 22, 22, 23]
NAMES = ["阿美", "陳媽媽", "志明", "小芳", "林大哥", "春嬌", "王阿姨", "Kevin", "雅婷", "老張", "淑芬", "建宏"]


def _copy_asset(name):
    src = os.path.join(resource_dir(), "web", "assets", "demo", name)
    if not os.path.isfile(src):
        return None
    dst = os.path.join(media_dir(), "demo-" + name)
    if not os.path.isfile(dst):
        shutil.copyfile(src, dst)
    return os.path.basename(dst), os.path.getsize(dst)


def _media_tag(kind, mid, url):
    if kind == "image":
        return '<p><img src="%s" data-mid="%d" alt=""></p>' % (url, mid)
    if kind == "video":
        return '<p><video src="%s" data-mid="%d" controls playsinline></video></p>' % (url, mid)
    return '<p><audio src="%s" data-mid="%d" controls></audio></p>' % (url, mid)


def clear(a: Board):
    a.need("SYS")
    VISIT.stop()
    slugs = [r["slug"] for r in a.db.rows("SELECT slug FROM fb_board WHERE demo=1")]
    n = len(slugs)
    with a.db.transaction():
        for s in slugs:
            a.db.exec("DELETE FROM cl_event WHERE slug=%s", (s,))
            a.db.exec("DELETE FROM cl_board WHERE slug=%s", (s,))
            a.db.exec("DELETE FROM cl_media WHERE id LIKE %s", (s + "-%",))
        a.db.exec("DELETE FROM fb_comment WHERE demo=1")
        a.db.exec("DELETE FROM fb_event WHERE demo=1")
        a.db.exec("DELETE FROM fb_post WHERE demo=1")
        a.db.exec("DELETE FROM fb_batch WHERE demo=1")
        a.db.exec("DELETE FROM fb_media WHERE board_id IN (SELECT id FROM fb_board WHERE demo=1)")
        a.db.exec("DELETE FROM fb_board WHERE demo=1")
        a.db.exec("DELETE FROM fb_group WHERE demo=1 AND id NOT IN (SELECT group_id FROM fb_post)")
    a.log("demo_clear", "", str(n))
    return n


def load(a: Board, history=True):
    """載入範例。社團如果已經用同一個網址建過（自己的資料），就直接沿用、不重複建立。"""
    a.need("SYS")
    clear(a)
    db = a.db
    gids = []
    for i, g in enumerate(GROUPS):
        gid = db.value("SELECT id FROM fb_group WHERE url=%s", (g["url"],))
        if not gid:
            gid = db.exec("INSERT INTO fb_group (name, url, members, tag, color, greeting, rules, gap_min, sort, demo) "
                          "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,1)",
                          (g["name"], g["url"], g["members"], g["tag"], g["color"], g["greeting"], g["rules"],
                           g["gap_min"], i + 1))
        gids.append(gid)
    bids = []
    for spec in BOARDS:
        bid = db.exec("INSERT INTO fb_board (slug, title, body, tag, status, created_by, demo) VALUES (%s,%s,'',%s,'ready',%s,1)",
                      (a._new_slug(), spec["title"], spec["tag"], a.uid))
        html = spec["html"]
        for kind, key in (("image", "img"), ("video", "video"), ("audio", "audio")):
            tag = ""
            if spec.get(key):
                got = _copy_asset(spec[key])
                if got:
                    fn, size = got
                    mime = {"image": "image/jpeg", "video": "video/mp4", "audio": "audio/mpeg"}[kind]
                    mid = db.exec("INSERT INTO fb_media (board_id, kind, name, file, mime, size) VALUES (%s,%s,%s,%s,%s,%s)",
                                  (bid, kind, spec[key], fn, mime, size))
                    tag = _media_tag(kind, mid, "/media/" + fn)
            html = html.replace("{%s}" % key, tag)
        db.exec("UPDATE fb_board SET body=%s WHERE id=%s", (html, bid))
        bids.append(bid)
    # 三種發送：一板多社團（1:N）、多板一社團（N:1 在同學會）、多板多社團（N:M）
    now = dt.datetime.now()
    plans = [("長照懶人包 一板多社團", [bids[0]], [gids[0], gids[1]], 13),
             ("歲末祈福 多板多社團", [bids[1], bids[0]], [gids[2], gids[1]], 8),
             ("同學會 多板一社團", [bids[2], bids[1]], [gids[3]], 5)]
    for name, bl, gl, ago in plans:
        r = a.create_batch(dict(name=name, board_ids=bl, group_ids=gl, interval=4, demo=1,
                                start_at=(now - dt.timedelta(days=ago)).strftime("%Y-%m-%d %H:%M")))
        for p in db.rows("SELECT id, due_at FROM fb_post WHERE batch_id=%s", (r["id"],)):
            db.exec("UPDATE fb_post SET status='posted', opened_at=%s, posted_at=%s, posted_by=%s, "
                    "fb_likes=%s, fb_comments=%s, fb_shares=%s, note='虛擬範例（沒有真的貼到 FB）' WHERE id=%s",
                    (p["due_at"], p["due_at"] + dt.timedelta(minutes=2), a.uid, random.randint(5, 60),
                     random.randint(1, 15), random.randint(0, 6), p["id"]))
    # 一個還沒發的批次：練習半自動發送
    a.create_batch(dict(name="練習：同學會報名 一板一社團", board_ids=[bids[2]], group_ids=[gids[1]], interval=3, demo=1))
    for bid in bids:
        a.publish(bid)
    if history:
        _history(a, bids)
    a.sync(LocalCloud(db))
    a.log("demo_load")
    return dict(groups=len(gids), boards=len(bids))


def _history(a, bids):
    """依每則發送的發佈時間，產生之後幾天的瀏覽（剛發時最多、慢慢變少）、按讚、留言。"""
    db = a.db
    rng = random.Random(20261206)
    now = dt.datetime.now()
    rows = []
    for p in db.rows("SELECT p.id, p.code, p.posted_at, p.board_id, b.slug, g.members FROM fb_post p JOIN fb_board b "
                     "ON b.id=p.board_id JOIN fb_group g ON g.id=p.group_id WHERE p.demo=1 AND p.status='posted'"):
        bi = bids.index(p["board_id"])
        total = max(12, int(p["members"] * rng.uniform(0.03, 0.09)))
        visitors = ["v%06d" % rng.randint(0, 999999) for _ in range(int(total * 0.8))]
        cm_pool = list(COMMENTS[bi])
        rng.shuffle(cm_pool)
        for _ in range(total):
            hrs = min(rng.expovariate(1 / 30.0), (now - p["posted_at"]).total_seconds() / 3600 - 0.1)
            t = p["posted_at"] + dt.timedelta(hours=max(0.05, hrs))
            if t.date() > p["posted_at"].date():                  # 隔天以後：大家多半中午、晚上看
                t = t.replace(hour=rng.choice(HOURS), minute=rng.randint(0, 59))
            if t > now or t < p["posted_at"]:
                continue
            v = rng.choice(visitors)
            rows.append((new_uid(), p["slug"], p["code"], "view", v, "", "", "", t))
            if rng.random() < 0.22:
                rows.append((new_uid(), p["slug"], p["code"], "like", v, "", "", "", t + dt.timedelta(seconds=40)))
            if cm_pool and rng.random() < 0.06:
                rows.append((new_uid("c"), p["slug"], p["code"], "comment", v, rng.choice(NAMES), cm_pool.pop(), "",
                             t + dt.timedelta(minutes=2)))
    rows.sort(key=lambda r: r[-1])
    db.exec_many("INSERT INTO cl_event (uid, slug, code, kind, visitor, name, content, parent, at) "
                 "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)", rows)
    # 版主已經回覆過的幾則
    owner = a.cfg().get("owner_name") or "版主"
    for r in db.rows("SELECT uid, slug, code, at FROM cl_event WHERE kind='comment' AND slug IN (%s) ORDER BY id LIMIT 3"
                     % ",".join("'%s'" % s for s in [x["slug"] for x in db.rows("SELECT slug FROM fb_board WHERE demo=1")])):
        db.exec("INSERT INTO cl_event (uid, slug, code, kind, name, content, parent, owner, at) "
                "VALUES (%s,%s,%s,'comment',%s,%s,%s,1,%s)",
                (new_uid("c"), r["slug"], r["code"], owner, "謝謝您的留言，已私訊說明 🙏", r["uid"],
                 r["at"] + dt.timedelta(minutes=35)))


class VisitorSim:
    """虛擬訪客模擬：每隔幾秒，某個社團的成員點進範例留言板瀏覽，有時按讚、留言。"""

    def __init__(self):
        self.th = None
        self.running = False
        self.count = 0
        self.end = 0

    def status(self):
        return dict(running=self.running, count=self.count, left=max(0, int(self.end - time.time())) if self.running else 0)

    def start(self, make_board, interval=5, minutes=5):
        self.stop()
        self.running, self.count, self.end = True, 0, time.time() + max(1, int(minutes)) * 60
        self.th = threading.Thread(target=self._run, args=(make_board, max(2, int(interval))), daemon=True)
        self.th.start()

    def stop(self):
        self.running = False

    def _run(self, make_board, interval):
        rng = random.Random()
        while self.running and time.time() < self.end:
            try:
                a = make_board()
                posts = a.db.rows("SELECT p.code, b.slug, b.id AS bid FROM fb_post p JOIN fb_board b ON b.id=p.board_id "
                                  "WHERE p.demo=1 AND p.status='posted'")
                if posts:
                    p = rng.choice(posts)
                    cl = LocalCloud(a.db)
                    v = "sim%05d" % rng.randint(0, 99999)
                    cl.pub_event(p["slug"], p["code"], "view", v)
                    if rng.random() < 0.3:
                        cl.pub_event(p["slug"], p["code"], "like", v)
                    if rng.random() < 0.15:
                        bi = [b["id"] for b in a.db.rows("SELECT id FROM fb_board WHERE demo=1 ORDER BY id")].index(p["bid"])
                        cl.pub_comment(p["slug"], p["code"], v, rng.choice(NAMES), rng.choice(COMMENTS[bi % 3]))
                    a.sync(cl)
                    self.count += 1
                a.db.close()
            except Exception as e:
                print("visitor sim:", e)
            time.sleep(interval)
        self.running = False


VISIT = VisitorSim()
