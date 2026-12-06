import AVFoundation
import SwiftUI
import UIKit
import WebKit

/// 資料助秘建立FB留言板 — iPhone／iPad 版
/// WKWebView 開啟 App 內建的網頁（和線上版同一份程式），由 LocalServer 在 127.0.0.1 提供 → 不用網路也能用。
/// 留言板、社團、發送紀錄存在網頁的 IndexedDB；備份檔經 LocalServer 傳回 App，再用分享選單存到檔案或傳出去；
/// 發文內容與圖片由 App 放進剪貼簿，再到 FB App 的社團貼上。
@main
struct ZMSFbBoardApp: App {
    init() {
        LocalServer.shared.start()
        // 教學語音：靜音開關打開時也要聽得到
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .default, options: [])
        try? AVAudioSession.sharedInstance().setActive(true)
        LocalServer.shared.onSaved = { url in Web.shared.share(url) }
    }

    var body: some Scene {
        WindowGroup {
            WebContainer()
                .background(Color(red: 0.94, green: 0.95, blue: 0.96))
                .ignoresSafeArea()
        }
    }
}

struct WebContainer: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView { Web.shared.view }
    func updateUIView(_ v: WKWebView, context: Context) {}
}

/// 網頁與 App 之間的橋：網頁呼叫 window.webkit.messageHandlers.zms.postMessage({cmd, args})，回傳 Promise
final class Web: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    static let shared = Web()
    let view: WKWebView

    override init() {
        let cfg = WKWebViewConfiguration()
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []      // 教學語音一步接一步自動播放
        cfg.websiteDataStore = .default()
        let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        // 讓網頁知道自己在 iPhone／iPad App 裡；網頁的錯誤訊息轉到 iOS 系統記錄
        let shim = WKUserScript(source: """
            window.ZMSIOS = { version: '\(ver)' };
            (function () {
              function send(k, a) { try { window.webkit.messageHandlers.zms.postMessage({ cmd: 'log', args: [k, Array.prototype.map.call(a, function (x) { return x && x.stack ? x.stack : String(x); }).join(' ')] }); } catch (e) {} }
              var ce = console.error.bind(console);
              console.error = function () { send('error', arguments); ce.apply(null, arguments); };
              window.addEventListener('error', function (e) { send('pageerror', [e.message + ' @' + e.filename + ':' + e.lineno]); });
              window.addEventListener('unhandledrejection', function (e) { send('rejection', [e.reason]); });
            })();
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        cfg.userContentController.addUserScript(shim)
        // 測試用：xcrun simctl launch … -autotest → 自動建立管理員（測試帳號）、載入範例，再跑一輪自我測試
        if ProcessInfo.processInfo.arguments.contains("-autotest") {
            cfg.userContentController.addUserScript(WKUserScript(source: """
                setTimeout(async function () { try {
                  if (location.pathname.indexOf('/b/') >= 0) return;
                  var st = await BF.get('state');
                  if (!st.has_users) { var r = await BF.api('setup', { uid: 'admin', name: '測試', pw: 'admin123' }); BF.setSession(r.session); await BF.api('demo_load', { history: true }); location.reload(); return; }
                  // 實機自我測試：結果與截圖寫到 App 的 Documents/selftest.*（xcrun devicectl device copy from 取回）
                  var R = { version: st.version, platform: st.platform, w: innerWidth, h: innerHeight }, t0 = Date.now();
                  try {
                    var bs = await BF.get('boards', {}); R.boards = bs.length;
                    var gs = await BF.get('groups', {}); R.groups = gs.length;
                    var sx = await BF.get('stats', {}); R.stats = !!sx;
                    var ps = await BF.get('posts', {}); R.posts = ps.length;
                    var q = ps.find(function (p) { return p.status !== 'posted'; }) || ps[0];
                    if (q) { var o = await BF.api('post_open', { id: q.id }); R.post = { group: o.group, link: o.link, text: (o.text || '').length, media: (o.media || []).length }; }
                    R.copy = await BF.copyText('資料助秘自我測試');
                    R.paste = await BF.pasteText();
                    var u = await BF.api('update_check', {}); R.update = u.none ? u.msg : ('new ' + u.version);
                  } catch (e) { R.error = String(e && e.message || e); }
                  R.ms = Date.now() - t0;
                  var nav = document.querySelector('.nav'), nr = nav && nav.getBoundingClientRect();
                  R.nav = nr ? { top: Math.round(nr.top), h: Math.round(nr.height), w: Math.round(nr.width) } : null;
                  var tb = document.querySelector('.topbar'); R.topbarPadTop = tb && getComputedStyle(tb).paddingTop;
                  await new Promise(function (ok) { setTimeout(ok, 800); });
                  await window.webkit.messageHandlers.zms.postMessage({ cmd: 'selftest', args: [JSON.stringify(R)] });
                } catch (e) { console.error(e); } }, 4000);
                """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        view = WKWebView(frame: .zero, configuration: cfg)
        super.init()
        cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "zms")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = UIColor(red: 0.94, green: 0.95, blue: 0.96, alpha: 1)
        view.scrollView.backgroundColor = view.backgroundColor
        view.scrollView.bounces = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.allowsBackForwardNavigationGestures = true        // 從線上留言板預覽頁滑回管理畫面
        if #available(iOS 16.4, *) { view.isInspectable = true }
        view.load(URLRequest(url: LocalServer.shared.url))
    }

    /// 備份檔：開分享選單（存到檔案、LINE、Email、AirDrop…）
    func share(_ url: URL) {
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        if let pop = vc.popoverPresentationController {         // iPad 一定要指定位置
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        present(vc) {}
    }

    // 網頁要用相機／麥克風時（目前沒用到）
    @available(iOS 15.0, *)
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "127.0.0.1" ? .grant : .prompt)
    }

    // 外部連結（GitHub、安裝頁）用 Safari 開
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = a.request.url, u.host != "127.0.0.1", ["http", "https", "itms-services"].contains(u.scheme ?? ""), a.targetFrame?.isMainFrame != false {
            UIApplication.shared.open(u); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? {
        // 「在新分頁開啟」（線上留言板預覽）：App 只有一個畫面 → 在同一個畫面打開，左緣滑回來
        if let u = a.request.url {
            if u.host == "127.0.0.1" { w.load(URLRequest(url: u)) } else { UIApplication.shared.open(u) }
        }
        return nil
    }

    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let ac = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "確定", style: .default) { _ in completionHandler(true) })
        present(ac) { completionHandler(false) }
    }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let ac = UIAlertController(title: nil, message: m, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "確定", style: .default) { _ in completionHandler() })
        present(ac) { completionHandler() }
    }

    // 網頁被系統回收時（記憶體不足）自動重新載入
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }

    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = m.body as? [String: Any], let cmd = body["cmd"] as? String else { replyHandler(nil, "bad message"); return }
        let args = body["args"] as? [Any] ?? []
        let s = { (i: Int) -> String in args.count > i ? "\(args[i])" : "" }
        let ver = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0"
        switch cmd {
        case "app_info":
            replyHandler(["status": "ok", "name": "資料助秘建立FB留言板", "version": ver, "platform": "ios", "model": UIDevice.current.model], nil)
        case "log":
            NSLog("[web %@] %@", s(0), s(1))
            replyHandler(true, nil)
        case "copy_text":                                   // 發文內容 → 剪貼簿（到 FB App 長按貼上）
            UIPasteboard.general.string = s(0)
            replyHandler(true, nil)
        case "paste_text":
            replyHandler(UIPasteboard.general.string, nil)
        case "copy_image":                                  // 圖片（base64）→ 剪貼簿
            if let d = Data(base64Encoded: s(0)), let img = UIImage(data: d) {
                UIPasteboard.general.image = img
                replyHandler(true, nil)
            } else { replyHandler(false, nil) }
        case "open_url":
            if let u = URL(string: s(0)), u.scheme == "https" || u.scheme == "http" { UIApplication.shared.open(u) }
            replyHandler(true, nil)
        case "selftest" where ProcessInfo.processInfo.arguments.contains("-autotest"):
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? s(0).write(to: docs.appendingPathComponent("selftest.json"), atomically: true, encoding: .utf8)
            view.takeSnapshot(with: nil) { img, _ in
                try? img?.pngData()?.write(to: docs.appendingPathComponent("selftest.png"))
            }
            replyHandler(true, nil)
        default:
            replyHandler(nil, "unknown command \(cmd)")
        }
    }

    private func present(_ vc: UIViewController, fail: () -> Void) {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController
        while let p = top?.presentedViewController { top = p }
        if let top { top.present(vc, animated: true) } else { fail() }
    }
}
