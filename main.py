"""資料助秘建立FB留言板 — 程式進入點。

桌面版：python main.py（開一個視窗；關閉視窗時資料庫、同步、外出連線一起停止）
網頁測試：python main.py --web 8780（只開本機伺服器，用瀏覽器開 http://127.0.0.1:8780/?k=dev）
"""
import os
import sys
import threading

if not os.environ.get("SSL_CERT_FILE"):
    try:
        import certifi
        os.environ["SSL_CERT_FILE"] = certifi.where()
    except Exception:
        pass


def _log_to_file():
    """打包版沒有主控台：錯誤寫到資料夾裡的 app.log。"""
    if getattr(sys, "frozen", False):
        from fbb.settings import data_dir
        f = open(os.path.join(data_dir(), "app.log"), "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = f


class NativeApi:
    """給畫面呼叫的電腦功能（選檔、用預設瀏覽器開 FB 社團、在檔案總管顯示圖片影音）。"""

    def __init__(self):
        self._window = None

    def pick_file(self, kind="backup"):
        import webview
        types = {"backup": ("資料庫備份 (*.sql.gz;*.sql)", "所有檔案 (*.*)")}.get(kind, ("所有檔案 (*.*)",))
        r = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=False, file_types=types)
        return (r or [""])[0]

    def reveal(self, path):
        import subprocess
        if os.name == "nt":
            if os.path.isfile(path):
                subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
            else:
                os.startfile(path)
        else:
            subprocess.Popen(["open", "-R", path] if os.path.isfile(path) else ["open", path])
        return True

    # ---- Mac 剪貼簿：WKWebView 在等伺服器回應後就不准網頁寫剪貼簿，改用系統指令（Windows 回傳 False 讓網頁自己來）
    def copy_text(self, text):
        if sys.platform != "darwin":
            return False
        import subprocess
        subprocess.run(["pbcopy"], input=(text or "").encode("utf-8"), env=dict(os.environ, LANG="en_US.UTF-8"), check=True)
        return True

    def paste_text(self):
        if sys.platform != "darwin":
            return None
        import subprocess
        return subprocess.run(["pbpaste"], capture_output=True, env=dict(os.environ, LANG="en_US.UTF-8")).stdout.decode("utf-8", "replace")

    def copy_image(self, name):
        """把留言板的圖片檔放進剪貼簿（Mac）。"""
        if sys.platform != "darwin" or "/" in name or "\\" in name:
            return False
        import subprocess
        from fbb.board import media_dir
        p = os.path.join(media_dir(), name)
        if not os.path.isfile(p):
            return False
        cls = "JPEG picture" if p.lower().endswith((".jpg", ".jpeg")) else "«class PNGf»"
        if not p.lower().endswith((".jpg", ".jpeg", ".png")):
            return False
        r = subprocess.run(["osascript", "-e", 'set the clipboard to (read (POSIX file "%s") as %s)' % (p.replace('"', ''), cls)],
                           capture_output=True)
        return r.returncode == 0

    def open_url(self, url):
        import webbrowser
        if url.startswith(("https://", "http://")):
            webbrowser.open(url)
        return True

    def toggle_fullscreen(self):
        self._window.toggle_fullscreen()
        return True

    def reveal_media(self, name):
        """在檔案總管顯示留言板的圖片影音檔（可以直接拖進 FB 發文框）。"""
        from fbb.board import media_dir
        if "/" in name or "\\" in name:
            return False
        return self.reveal(os.path.join(media_dir(), name))


def run_web(port):
    os.environ.setdefault("FBB_KEY", "dev")
    from fbb import server
    server.KEY = os.environ["FBB_KEY"]
    srv = server.serve(port)
    threading.Thread(target=server.start_database, daemon=True).start()
    print("http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY), flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.stop_database()


def run_desktop():
    from fbb import APP_NAME, single
    if not single.acquire():
        single.activate_existing()
        sys.exit(0)
    _log_to_file()
    if getattr(sys, "frozen", False) and os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ZMS.FbBoard")
        except Exception:
            pass
    import webview
    from fbb import server
    srv = server.serve(0)
    threading.Thread(target=server.start_database, daemon=True).start()
    url = "http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY)
    api = NativeApi()
    win = webview.create_window(APP_NAME, url, js_api=api, width=1360, height=860, min_size=(1000, 640),
                                background_color="#1d2530", text_select=False, maximized=True)
    api._window = win
    server.STATE["native"] = api
    server.STATE["quit"] = lambda: win.destroy()

    def on_closed():
        srv.shutdown()
        server.stop_lan()
        server.stop_database()

    win.events.closed += on_closed
    from fbb.settings import data_dir
    try:
        webview.settings["ALLOW_DOWNLOADS"] = True     # 統計「匯出 CSV」
    except Exception:
        pass
    webview.start(gui="edgechromium" if os.name == "nt" else None, private_mode=False,
                  storage_path=os.path.join(data_dir(), "webview"), debug=bool(os.environ.get("FBB_DEBUG")))
    server.stop_database()
    os._exit(0)


if __name__ == "__main__":
    if "--web" in sys.argv:
        i = sys.argv.index("--web")
        run_web(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 else 8780)
    else:
        run_desktop()
