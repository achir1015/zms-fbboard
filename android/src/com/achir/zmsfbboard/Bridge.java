package com.achir.zmsfbboard;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * 網頁呼叫的 Android 功能（window.ZMSAndroid）：
 * 備份檔存到「下載/FB留言板」＋分享選單、發文內容與圖片放進剪貼簿（到 FB App 長按貼上）、開網址、版本資訊。
 * JavaScript 介面在背景執行緒執行；回傳值一律是 JSON 字串。
 */
final class Bridge {
    final MainActivity a;

    Bridge(MainActivity a) { this.a = a; }

    static String ok(Object... kv) {
        JSONObject o = new JSONObject();
        try { o.put("status", "ok"); for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (Exception ignored) { }
        return o.toString();
    }
    static String err(Exception e) {
        JSONObject o = new JSONObject();
        try { o.put("status", "error"); o.put("message", String.valueOf(e.getMessage())); } catch (Exception ignored) { }
        return o.toString();
    }

    static String version(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception e) { return "0"; }
    }

    @JavascriptInterface
    public String getVersion() { return version(a); }

    @JavascriptInterface
    public String appInfo() { return ok("name", a.getString(R.string.app_name), "version", version(a), "platform", "android", "sdk", Build.VERSION.SDK_INT, "model", Build.MODEL); }

    /** 備份檔（文字）：存到「下載/FB留言板」再開分享選單（LINE、雲端硬碟、Email…） */
    @JavascriptInterface
    public String saveText(String name, String text) {
        try {
            name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
            byte[] data = text.getBytes(StandardCharsets.UTF_8);
            Uri uri = null;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/FB留言板");
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver cr = a.getContentResolver();
                uri = cr.insert(MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                try (OutputStream out = cr.openOutputStream(uri)) { out.write(data); }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(uri, done, null, null);
            } else {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "FB留言板");
                dir.mkdirs();
                try (OutputStream out = new FileOutputStream(new File(dir, name))) { out.write(data); }
            }
            final Uri u = uri;
            if (u != null) a.runOnUiThread(() -> {
                Intent send = new Intent(Intent.ACTION_SEND).setType("application/json").putExtra(Intent.EXTRA_STREAM, u)
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                try { a.startActivity(Intent.createChooser(send, "分享備份檔").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); } catch (Exception ignored) { }
            });
            return ok("path", "下載/FB留言板/" + name);
        } catch (Exception e) { return err(e); }
    }

    /** 發文內容 → 剪貼簿 */
    @JavascriptInterface
    public boolean copyText(final String text) {
        final boolean[] ok = { false };
        final java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
        a.runOnUiThread(() -> {
            try { clip().setPrimaryClip(ClipData.newPlainText("FB留言板", text)); ok[0] = true; } catch (Exception ignored) { }
            l.countDown();
        });
        try { l.await(3, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return ok[0];
    }

    @JavascriptInterface
    public String pasteText() {
        final String[] out = { null };
        final java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
        a.runOnUiThread(() -> {
            try {
                ClipData c = clip().getPrimaryClip();
                if (c != null && c.getItemCount() > 0) { CharSequence t = c.getItemAt(0).coerceToText(a); out[0] = t == null ? null : t.toString(); }
            } catch (Exception ignored) { }
            l.countDown();
        });
        try { l.await(3, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        return out[0];
    }

    /** 圖片（base64）→ 存到「圖片/FB留言板」→ 放進剪貼簿；FB App 可以貼上，也可以從相簿選 */
    @JavascriptInterface
    public boolean copyImage(String b64, String mime) {
        try {
            byte[] data = android.util.Base64.decode(b64, android.util.Base64.DEFAULT);
            if (mime == null || !mime.startsWith("image/")) mime = "image/png";
            String ext = mime.contains("jpeg") || mime.contains("jpg") ? ".jpg" : mime.contains("gif") ? ".gif" : mime.contains("webp") ? ".webp" : ".png";
            String name = "fbboard-" + System.currentTimeMillis() + ext;
            Uri uri;
            ContentResolver cr = a.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            if (Build.VERSION.SDK_INT >= 29) {
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/FB留言板");
                uri = cr.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
            } else {
                uri = cr.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
            }
            try (OutputStream out = cr.openOutputStream(uri)) { out.write(data); }
            final Uri u = uri;
            final boolean[] ok = { false };
            final java.util.concurrent.CountDownLatch l = new java.util.concurrent.CountDownLatch(1);
            a.runOnUiThread(() -> {
                try { clip().setPrimaryClip(ClipData.newUri(cr, "圖片", u)); ok[0] = true; } catch (Exception ignored) { }
                l.countDown();
            });
            l.await(3, java.util.concurrent.TimeUnit.SECONDS);
            return ok[0];
        } catch (Exception e) { return false; }
    }

    /** 自我測試結果（adb shell am start … --ez autotest true；結果在 App 的外部檔案資料夾 selftest.json） */
    @JavascriptInterface
    public void selftest(String json) {
        if (!a.autotest) return;
        try (OutputStream out = new FileOutputStream(new File(a.getExternalFilesDir(null), "selftest.json"))) { out.write(json.getBytes(StandardCharsets.UTF_8)); } catch (Exception ignored) { }
    }

    ClipboardManager clip() { return (ClipboardManager) a.getSystemService(Context.CLIPBOARD_SERVICE); }

    /** 開啟網址（FB 社團用 FB App 開、GitHub 下載新版） */
    @JavascriptInterface
    public boolean openUrl(String url) {
        if (!url.startsWith("https://") && !url.startsWith("http://")) return false;
        try { a.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true; } catch (Exception e) { return false; }
    }
}
