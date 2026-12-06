"""業務規則測試：用暫存資料夾啟動一個獨立的 MariaDB（埠 3708），載入範例後檢查留言板、社團、發送批次、
本機雲端（線上留言板）、同步統計、留言回覆、權限。

執行：.venv\\Scripts\\python -m pytest -q tests
"""
import json
import os
import shutil
import sys
import tempfile
import urllib.request

import pytest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
TMP = tempfile.mkdtemp(prefix="fbb-test-")
os.environ["FBB_DATA_DIR"] = TMP
os.environ.setdefault("FBB_MARIADB_BIN", os.path.join(HERE, "packaging", "mariadb", "bin"))

from fbb import demo, server  # noqa: E402
from fbb.board import Board, clean_html, html_to_text  # noqa: E402
from fbb.cloud import LocalCloud, gas_id  # noqa: E402
from fbb.core import BizError  # noqa: E402
from fbb.settings import Settings  # noqa: E402


@pytest.fixture(scope="module")
def bd():
    st = Settings.load()
    st.port = 3708
    st.save()
    server.start_database(st)
    assert server.STATE["ready"], server.STATE["error"]
    b = Board(server.STATE["db"])
    b.create_first_admin("admin", "測試管理員", "admin123")
    b.login("admin", "admin123")
    demo.load(b)
    yield b
    server.stop_database()
    shutil.rmtree(TMP, ignore_errors=True)


def test_demo_loaded(bd):
    names = [g["name"] for g in bd.groups()]
    for n in ("長照學園", "社區人文資訊團隊", "樹林慈濟人", "慈園第八屆同學會"):
        assert n in names
    assert len(bd.boards()) == 3
    s = bd.stats()
    assert s["kpi"]["views"] > 100 and s["kpi"]["comments"] >= 3 and s["kpi"]["posted"] == 8
    assert len(s["by_group"]) == 4
    assert bd.db.value("SELECT COUNT(*) FROM fb_post WHERE status='queued'") == 1


def test_html_text():
    h = '<h2>標題</h2><p>看<a href="https://a.tw/x">這裡</a></p><p><img src="/media/1.jpg" data-mid="1"></p><ul><li>一</li><li>二</li></ul>'
    t = html_to_text(h)
    assert "這裡 https://a.tw/x" in t and "• 一" in t and "img" not in t
    assert "<script" not in clean_html('<p onclick="x()">a</p><script>alert(1)</script><a href="javascript:x">b</a>')
    assert "onclick" not in clean_html('<p onclick="x()">a</p>')


def test_batch_modes(bd):
    g = [x["id"] for x in bd.groups()]
    b = [x["id"] for x in bd.boards()]
    assert bd.plan_batch([b[0]], [g[0]])["mode"] == "1:1"
    assert bd.plan_batch([b[0]], g)["mode"] == "1:N"
    assert bd.plan_batch(b, [g[0]])["mode"] == "N:1"
    p = bd.plan_batch(b[:2], g[:2])
    assert p["mode"] == "N:M" and len(p["pairs"]) == 4
    r = bd.create_batch(dict(board_ids=b[:2], group_ids=g[:2], interval=5, order="mix"))
    posts = bd.posts(batch_id=r["id"])
    assert len(posts) == 4
    seq = sorted(posts, key=lambda x: x["seq"])
    assert seq[0]["group_id"] != seq[1]["group_id"]          # 交錯：同一社團不連續
    bd.delete_batch(r["id"])


def test_open_post_and_link(bd):
    gid = bd.save_group(dict(name="測試社團", url="https://www.facebook.com/groups/123456", greeting="大家好～{社團}"))
    bid = bd.save_board(dict(title="測試留言板", body="<p>內容第一行</p>", status="ready"))
    r = bd.create_batch(dict(board_ids=[bid], group_ids=[gid], interval=0))
    pid = bd.posts(batch_id=r["id"])[0]["id"]
    o = bd.open_post(pid, "http://127.0.0.1:9999")
    assert o["text"].startswith("大家好～測試社團") and "【測試留言板】" in o["text"]
    assert "http://127.0.0.1:9999/b/?s=" in o["link"] and "&g=" in o["link"]
    assert o["group_url"].endswith("/123456")
    slug = bd.board(bid)["slug"]
    cl = LocalCloud(bd.db)
    pub = cl.pub_board(slug, o["link"].split("g=")[1])
    assert pub["title"] == "測試留言板" and pub["group"] == "測試社團"
    with pytest.raises(BizError):
        bd.mark_posted(pid, "https://example.com/x")
    prog = bd.mark_posted(pid, "https://www.facebook.com/groups/123456/posts/1")
    assert prog["posted"] == 1 and prog["waiting"] == 0


def test_visitor_flow_sync_and_reply(bd):
    b = next(x for x in bd.boards() if x["title"] == "測試留言板")
    code = bd.posts(board_id=b["id"])[0]["code"]
    cl = LocalCloud(bd.db)
    cl.pub_event(b["slug"], code, "view", "v1")
    cl.pub_event(b["slug"], code, "like", "v1")
    uid = cl.pub_comment(b["slug"], code, "v1", "小明", "請問幾點開始？")
    r = bd.sync(cl)
    assert r["events"] == 2 and r["comments"] == 1
    s = bd.stats(b["id"])
    assert s["kpi"]["views"] == 1 and s["kpi"]["likes"] == 1 and s["kpi"]["unread"] == 1
    assert s["by_group"][0]["name"] == "測試社團"
    c = bd.comments(board_id=b["id"])[0]
    assert c["grp"] == "測試社團" and c["at"]
    bd.reply(b["id"], uid, "九點開始，歡迎！")
    pub = cl.pub_board(b["slug"])
    assert [x["owner"] for x in pub["comments"]] == [0, 1]
    assert bd.stats(b["id"])["kpi"]["unread"] == 0
    bd.hide_comment(c["id"], True)
    assert len(cl.pub_board(b["slug"])["comments"]) == 1
    bd.sync(cl)                                              # 再同步不會重複
    assert bd.db.value("SELECT COUNT(*) FROM fb_comment WHERE board_id=%s", (b["id"],)) == 2
    csv = bd.export_csv(b["id"])
    assert "測試社團" in csv and "請問幾點開始" in csv


def test_closed_board_no_comment(bd):
    b = next(x for x in bd.boards() if x["title"] == "測試留言板")
    full = bd.board(b["id"])
    bd.save_board(dict(full, status="closed"))
    bd.publish(b["id"])
    with pytest.raises(Exception):
        LocalCloud(bd.db).pub_comment(b["slug"], "", "v2", "x", "hello")
    with pytest.raises(BizError):
        bd.delete_board(b["id"])                               # 已發佈不能刪


def test_group_import_and_perm(bd):
    class H:
        headers = {}
    sid = "t1"
    server.SESSIONS[sid] = bd
    H.headers = {"X-Session": sid}
    r = server.api_group_import(H, {}, {"text": "https://www.facebook.com/groups/1817991231770115?locale=zh_TW\n長照學園\n\n"
                                               "https://www.facebook.com/groups/999888777?locale=zh_TW\n新的社團"})
    assert r["added"] == 1 and r["names"] == ["新的社團"]
    bd.save_user("helper", "助理", "只看統計", False, 1, {"STAT": 1, "BOARD": 1}, pw="helper123", is_new=True)
    h = Board(bd.db)
    h.login("helper", "helper123")
    with pytest.raises(BizError):
        h.save_board(dict(title="x"))
    with pytest.raises(BizError):
        h.reply(1, "", "hi")


def test_media_upload_and_publish(bd):
    png = open(os.path.join(HERE, "web", "assets", "icon-57.png"), "rb").read()
    m = bd.add_media(0, "小圖.png", png)
    assert m["kind"] == "image" and os.path.isfile(os.path.join(TMP, "media", m["file"]))
    bid = bd.save_board(dict(title="有圖", body='<p><img src="/media/%s" data-mid="%d"></p>' % (m["file"], m["id"]),
                             media_ids=[m["id"]]))
    bd.publish(bid)
    slug = bd.board(bid)["slug"]
    html = LocalCloud(bd.db).pub_board(slug)["html"]
    assert "/cmedia/%s-%d" % (slug, m["id"]) in html
    with pytest.raises(BizError):
        bd.add_media(bid, "a.exe", b"MZ")


def test_http_public_page(bd):
    port = server.serve(0).server_address[1]
    b = next(x for x in bd.boards() if x["title"] == "有圖")
    with urllib.request.urlopen("http://127.0.0.1:%d/api/pub_board?s=%s" % (port, b["slug"])) as r:
        j = json.loads(r.read().decode("utf-8"))
    assert j["ok"] and j["data"]["title"] == "有圖"
    with urllib.request.urlopen("http://127.0.0.1:%d/b/?s=%s" % (port, b["slug"])) as r:
        assert "線上留言板" in r.read().decode("utf-8")
    req = urllib.request.Request("http://127.0.0.1:%d/api/boards" % port, headers={"Cf-Ray": "x"})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req)
    assert e.value.code == 403


def test_gas_id():
    assert gas_id("https://script.google.com/macros/s/AKfycbXYZ/exec") == "AKfycbXYZ"


def test_categories_and_stats(bd):
    cats = bd.categories()
    names = [c["name"] for c in cats]
    assert names[:4] == ["小柯機器人", "資料助秘", "工具軟體", "長照"] and len(names) == 13   # 內定範例分類
    care = next(c for c in cats if c["name"] == "長照")
    assert care["boards"] >= 1
    bid = bd.save_board(dict(title="分類測試", body="<p>x</p>", tag="資料助秘，工具軟體, 資料助秘"))
    assert bd.board(bid)["tag"] == "資料助秘,工具軟體"
    cid = next(c["id"] for c in bd.categories() if c["name"] == "工具軟體")
    bd.save_category(dict(id=cid, name="軟體工具", color="#123456"))       # 改名：留言板跟著改
    assert bd.board(bid)["tag"] == "資料助秘,軟體工具"
    with pytest.raises(BizError):
        bd.save_category(dict(name="資料助秘"))
    by = {c["name"]: c for c in bd.stats()["by_cat"]}
    assert by["長照"]["views"] > 0 and by["資料助秘"]["boards"] >= 1
    bd.delete_category(cid)
    assert bd.board(bid)["tag"] == "資料助秘"
    bd.delete_board(bid)
