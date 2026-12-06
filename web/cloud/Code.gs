/**
 * 資料助秘建立FB留言板 — Google 雲端（Apps Script）
 * 開發：吳玉柱 先生 與 Claude AI Opus 5.5
 *
 * 用途：讓 FB 貼文裡的「線上留言板」連結 24 小時都打得開（電腦關機也可以），
 *       並記錄瀏覽、按讚、留言，給「資料助秘建立FB留言板」程式同步做即時統計。
 * 資料：存在你自己的 Google 試算表（自動建立「資料助秘FB留言板資料」）與雲端硬碟資料夾「資料助秘FB留言板圖片影音」。
 *
 * 安裝（程式「系統設定 → 雲端留言板」有圖文與語音說明）：
 *  1. 到 https://script.google.com 建立新專案，把這整份程式碼貼上，取代原本內容。
 *  2. 把下面 SECRET 改成你自己的管理密碼（程式裡也要填一樣的）。
 *  3. 上方函式選「授權與測試」按「執行」，第一次會要求授權（試算表、雲端硬碟），按允許。
 *  4. 按「部署 → 新增部署作業 → 類型：網頁應用程式」；執行身分：我；誰可以存取：所有人。
 *  5. 複製「網頁應用程式網址」（…/exec）貼回程式，按「測試連線」。
 * 之後更新這份程式碼：部署 → 管理部署作業 → 編輯 → 版本選「新版本」（網址不變）。
 */
const SECRET = '請改成你的管理密碼';

const KINDS = ['view', 'like', 'unlike', 'share', 'click'];

/**
 * 在編輯器上方選這個函式按「執行」：第一次會要求授權（試算表、雲端硬碟），按允許；
 * 成功後下方「執行記錄」會顯示資料存放的位置。授權後再「部署 → 新增部署作業」。
 * （doGet、doPost 是給網址呼叫的，直接按執行會出現 parameter 錯誤，這是正常的）
 */
function 授權與測試() {
  const ss = book_(), f = folder_();
  Logger.log('✅ 授權成功');
  Logger.log('試算表：' + ss.getUrl());
  Logger.log('圖片影音資料夾：' + f.getUrl());
  Logger.log(SECRET === '請改成你的管理密碼' ? '⚠ 請把最上面的 SECRET 改成你自己的管理密碼' : '✅ 管理密碼已設定');
}

function doGet(e) {
  if (!e) return out_({ ok: false, error: 'doGet 是給網址呼叫的：請選「授權與測試」按執行，或直接部署成網頁應用程式' });
  return handle_(e.parameter || {});
}

function doPost(e) {
  if (!e || !e.postData) return out_({ ok: false, error: 'doPost 是給程式呼叫的' });
  let p = {};
  try { p = JSON.parse(e.postData.contents || '{}'); } catch (err) { return out_({ ok: false, error: '格式錯誤' }); }
  return handle_(p);
}

function handle_(p) {
  try {
    const a = p.action || 'board';
    const pub = { board: pubBoard_, event: pubEvent_, comment_pub: pubComment_ };
    if (pub[a]) return out_({ ok: true, data: pub[a](p) });
    const admin = { ping: ping_, put_board: putBoard_, remove_board: removeBoard_, put_media: putMedia_, events: events_, comment: ownerComment_, hide: hide_ };
    if (!admin[a]) return out_({ ok: false, error: '沒有這個功能：' + a });
    if (!SECRET || SECRET === '請改成你的管理密碼') return out_({ ok: false, error: '請先把 Apps Script 程式碼最上面的 SECRET 改成你自己的管理密碼，並重新部署（新版本）' });
    if (String(p.secret || '') !== SECRET) return out_({ ok: false, error: '管理密碼不對（程式裡填的要和 Apps Script 的 SECRET 一樣）' });
    return out_({ ok: true, data: admin[a](p) });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ------------------------------------------------------------------ 儲存
function book_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty('BOOK');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* 被刪了就重建 */ } }
  const ss = SpreadsheetApp.create('資料助秘FB留言板資料');
  props.setProperty('BOOK', ss.getId());
  const b = ss.getSheets()[0];
  b.setName('boards');
  b.appendRow(['slug', 'title', 'html', 'allow_comment', 'codes', 'updated_at']);
  const ev = ss.insertSheet('events');
  ev.appendRow(['uid', 'slug', 'code', 'kind', 'visitor', 'name', 'content', 'parent', 'owner', 'hidden', 'at']);
  return ss;
}
function sheet_(name) { return book_().getSheetByName(name); }
function folder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('FOLDER');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* 重建 */ } }
  const f = DriveApp.createFolder('資料助秘FB留言板圖片影音');
  props.setProperty('FOLDER', f.getId());
  return f;
}
function uid_(pre) { return pre + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyMMddHHmmss') + Utilities.getUuid().slice(0, 8); }
function findBoard_(slug) {
  const sh = sheet_('boards');
  const v = sh.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) if (v[i][0] === slug) return { row: i + 1, v: v[i], sh: sh };
  return null;
}
function cut_(s, n) { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) : s; }

// ------------------------------------------------------------------ 管理（程式呼叫，要密碼）
function ping_() {
  const ss = book_();
  return { ok: true, kind: 'gas', book: ss.getUrl(), boards: Math.max(0, ss.getSheetByName('boards').getLastRow() - 1) };
}
function putBoard_(p) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const row = [p.slug, cut_(p.title, 120), String(p.html || ''), p.allow_comment ? 1 : 0, JSON.stringify(p.codes || {}), new Date()];
    const f = findBoard_(p.slug);
    if (f) f.sh.getRange(f.row, 1, 1, row.length).setValues([row]);
    else sheet_('boards').appendRow(row);
    return true;
  } finally { lock.releaseLock(); }
}
function removeBoard_(p) {
  const f = findBoard_(p.slug);
  if (f) f.sh.deleteRow(f.row);
  return true;
}
function putMedia_(p) {
  const blob = Utilities.newBlob(Utilities.base64Decode(p.data), p.mime || 'application/octet-stream', p.id);
  const fo = folder_();
  const old = fo.getFilesByName(p.id);
  while (old.hasNext()) old.next().setTrashed(true);
  const file = fo.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const id = file.getId();
  const mime = String(p.mime || '');
  if (mime.indexOf('image/') === 0) return { url: 'https://lh3.googleusercontent.com/d/' + id, embed: '' };
  return { url: 'https://drive.google.com/uc?export=download&id=' + id, embed: 'https://drive.google.com/file/d/' + id + '/preview' };
}
function events_(p) {
  const sh = sheet_('events');
  const since = Number(p.since || 0);              // 從第幾列之後（列號就是同步游標）
  const last = sh.getLastRow();
  const start = Math.max(2, since + 1);
  if (start > last) return { rows: [], next: since };
  const n = Math.min(Number(p.limit || 2000), last - start + 1);
  const v = sh.getRange(start, 1, n, 11).getValues();
  const rows = v.map((r) => ({ uid: r[0], slug: r[1], code: r[2], kind: r[3], visitor: r[4], name: r[5], content: r[6], parent: r[7], owner: r[8] ? 1 : 0, hidden: r[9] ? 1 : 0, at: (r[10] instanceof Date ? r[10] : new Date(r[10])).toISOString() }));
  return { rows: rows, next: start + n - 1 };
}
function ownerComment_(p) {
  const u = uid_('c');
  sheet_('events').appendRow([u, p.slug, cut_(p.code, 10), 'comment', '', cut_(p.name, 30), cut_(p.content, 1000), cut_(p.parent, 40), 1, 0, new Date()]);
  return u;
}
function hide_(p) {
  const sh = sheet_('events');
  const v = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = v.length - 1; i >= 1; i--) if (v[i][0] === p.uid) { sh.getRange(i + 1, 10).setValue(p.hidden ? 1 : 0); return true; }
  return false;
}

// ------------------------------------------------------------------ 訪客（線上留言板頁呼叫，不用密碼）
function pubBoard_(p) {
  const f = findBoard_(p.s);
  if (!f) throw new Error('找不到這個留言板（可能已經下架）');
  const codes = JSON.parse(f.v[4] || '{}');
  const sh = sheet_('events');
  const last = sh.getLastRow();
  const v = last > 1 ? sh.getRange(2, 1, last - 1, 11).getValues() : [];
  let likes = 0, views = 0;
  const comments = [];
  v.forEach((r) => {
    if (r[1] !== p.s) return;
    if (r[3] === 'view') views++;
    else if (r[3] === 'like') likes++;
    else if (r[3] === 'unlike') likes--;
    else if (r[3] === 'comment' && !r[9]) comments.push({ uid: r[0], parent: r[7], name: r[5], content: r[6], owner: r[8] ? 1 : 0, at: Utilities.formatDate(new Date(r[10]), 'Asia/Taipei', 'yyyy-MM-dd HH:mm') });
  });
  return { slug: p.s, title: f.v[1], html: f.v[2], allow_comment: !!f.v[3], group: codes[p.g] || '', likes: Math.max(0, likes), views: views,
    updated: Utilities.formatDate(new Date(f.v[5]), 'Asia/Taipei', 'yyyy-MM-dd HH:mm'), comments: comments };
}
function pubEvent_(p) {
  if (KINDS.indexOf(p.kind) < 0) throw new Error('不支援的動作');
  if (!findBoard_(p.s)) throw new Error('找不到這個留言板');
  sheet_('events').appendRow([uid_('e'), p.s, cut_(p.g, 10), p.kind, cut_(p.v, 40), '', '', '', 0, 0, new Date()]);
  return true;
}
function pubComment_(p) {
  const f = findBoard_(p.s);
  if (!f) throw new Error('找不到這個留言板');
  if (!f.v[3]) throw new Error('這個留言板已關閉留言');
  const content = cut_(p.content, 1000);
  if (!content) throw new Error('請輸入留言內容');
  const u = uid_('c');
  sheet_('events').appendRow([u, p.s, cut_(p.g, 10), 'comment', cut_(p.v, 40), cut_(p.name, 30) || '訪客', content, cut_(p.parent, 40), 0, 0, new Date()]);
  return { uid: u };
}
