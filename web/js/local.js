/* 線上版／手機版的「本機核心」：取代電腦版的 Python 伺服器與 MariaDB（docs/ 與手機 App 才會載入，放在 api.js 後面）。
 * - 所有資料（社團、留言板、圖片影音、發送紀錄、統計、留言、使用者、設定）都存在這台裝置瀏覽器的 IndexedDB
 * - 業務規則照 fbb/board.py 一條一條移植，回傳格式和電腦版 API 相同
 * - 雲端兩種：「這台裝置」（只有這個瀏覽器看得到線上留言板，測試、範例用）與「Google 雲端」（自己的 Apps Script，
 *   FB 上的人都點得開；瀏覽器直接連 Apps Script）
 * - 不能做的事：開放同一個網路、外出連線（Cloudflare）——這些請用 Windows／Mac 電腦版
 * 線上留言板頁（b/）也載入這支檔案，用 window.FBB_PUB 呼叫 pub_ 開頭的 API（「這台裝置」雲端）。
 */
(function () {
  const W = window;
  const IOS = W.ZMSIOS || null, AND = W.ZMSAndroid || null;          // 在 iPhone／iPad、Android App 裡
  const VERSION = IOS ? IOS.version : AND && AND.getVersion ? AND.getVersion() : (W.BF_WEB_VERSION || '1.0.0');
  const iosCall = (cmd, args) => W.webkit.messageHandlers.zms.postMessage({ cmd, args: args || [] });
  const APP = '資料助秘建立FB留言板';
  const CREDIT = '開發：吳玉柱 先生 與 Claude AI Opus 5.5';
  const REPO = 'achir1015/zms-fbboard';
  const PAGES = 'https://achir1015.github.io/zms-fbboard/';

  // ================================================================ 預設資料（照 fbb/seed.py）
  const FUNCS = [
    ['BOARD', '留言板編輯', '等級 1 可查看留言板；等級 2 可新增、修改、刪除留言板，插入超連結、圖片、影音'],
    ['GROUP', 'FB 社團管理', '等級 1 可查看社團清單；等級 2 可新增、修改社團與分類'],
    ['SEND', '發送排程', '等級 1 可查看發送進度；等級 2 可建立發送批次、半自動發送、標記已發佈'],
    ['STAT', '即時統計與留言', '等級 1 可看統計、讀留言；等級 2 可回覆、隱藏留言、更新 FB 互動數、匯出'],
    ['SYS', '系統管理', '使用者與權限、雲端留言板設定、備份還原、版本更新、操作紀錄、虛擬範例'],
  ];
  const FUNC_NAMES = Object.fromEntries(FUNCS.map((f) => [f[0], f[1]]));
  const LEVEL_NAMES = { 0: '無', 1: '查詢', 2: '維護' };
  const R_ = (kw) => Object.fromEntries(FUNCS.map((f) => [f[0], kw[f[0]] || 0]));
  const ROLES = {
    '系統管理員': Object.fromEntries(FUNCS.map((f) => [f[0], 2])),
    '小編（全部發文工作）': R_({ BOARD: 2, GROUP: 2, SEND: 2, STAT: 2 }),
    '內容編輯': R_({ BOARD: 2, GROUP: 1, SEND: 1, STAT: 1 }),
    '發文助理': R_({ BOARD: 1, GROUP: 1, SEND: 2, STAT: 1 }),
    '客服（回覆留言）': R_({ BOARD: 1, GROUP: 1, SEND: 1, STAT: 2 }),
    '只看統計': R_({ BOARD: 1, GROUP: 1, SEND: 1, STAT: 1 }),
  };
  const DEFAULT_CFG = {
    owner_name: '版主', cloud_mode: 'local', gas_url: '', gas_secret: '', board_base: '', sync_seconds: 30,
    default_interval: 3, link_text: '👉 看完整內容、圖片影片和留言：', lan_enabled: 0, lan_port: 8696,
    tunnel_mode: 'off', tunnel_token: '', tunnel_url: '', notify_comment: 1,
  };
  const OPEN_KEYS = new Set(['owner_name', 'link_text', 'default_interval', 'notify_comment']);
  const MEDIA_KINDS = { image: 'image/', video: 'video/', audio: 'audio/' };
  const MAX_MEDIA = { image: 15, video: 200, audio: 50 };            // MB
  const GAS_MAX_MEDIA = 35 * 1024 * 1024;
  const EXT_MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };
  const STATUS_NAMES = { queued: '待發送', opened: '已開啟社團', posted: '已發佈', skipped: '略過' };
  const NO_NET = '線上版不能開放同一個網路或外出連線：請用 Windows／Mac 電腦版，或改用「Google 雲端」。';

  // ================================================================ 小工具
  class BizError extends Error {}
  const bad = (m) => new BizError(m);
  const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : 0; };
  const flag = (v, def) => (v === undefined || v === null || v === '' ? def : (v === true || int(v) ? 1 : 0));
  const z2 = (n) => String(n).padStart(2, '0');
  const fmt = (d) => d.getFullYear() + '-' + z2(d.getMonth() + 1) + '-' + z2(d.getDate()) + ' ' + z2(d.getHours()) + ':' + z2(d.getMinutes()) + ':' + z2(d.getSeconds());
  const dt = (s) => new Date(String(s).replace(' ', 'T'));
  const nowS = () => fmt(new Date());
  const todayS = () => nowS().slice(0, 10);
  const addMin = (s, m) => fmt(new Date(dt(s).getTime() + m * 60000));
  const f16 = (s) => (s ? String(s).slice(0, 16) : '');
  const sum = (arr, f) => arr.reduce((a, x) => a + (f ? f(x) : x), 0);
  const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const rnd = (n) => { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; };
  const token = (n) => btoa(String.fromCharCode(...rnd(n || 9))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const hexTok = (n) => [...rnd(n)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const newUid = (p) => (p || 'e') + nowS().replace(/\D/g, '').slice(2) + hexTok(4);
  const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function unescH(s) { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; }

  // ================================================================ HTML 處理（照 fbb/board.py）
  const BAD_TAGS = /<\s*(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|base)\b[^>]*>(?:[\s\S]*?<\s*\/\s*\1\s*>)?/gi;
  const ON_ATTR = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
  const JS_URL = /(href|src)\s*=\s*(["'])\s*(javascript|vbscript|data:text)[^"']*\2/gi;
  const cleanHtml = (s) => String(s || '').replace(BAD_TAGS, '').replace(ON_ATTR, '').replace(JS_URL, '$1="#"');
  function linkText(inner, url) {
    const t = unescH(String(inner || '').replace(/<[^>]+>/g, '').trim());
    return !t || t === url ? url : t + ' ' + url;
  }
  function htmlToText(s) {
    s = String(s || '');
    s = s.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, url, inner) => linkText(inner, url));
    s = s.replace(/<(img|video|audio)\b[^>]*>(<\/\1>)?/gi, '');
    s = s.replace(/<br\s*\/?>/gi, '\n');
    s = s.replace(/<ol\b[\s\S]*?<\/ol>/gi, (m) => { let n = 0; return m.replace(/<li\b[^>]*>/gi, () => (++n) + '. '); });
    s = s.replace(/<li\b[^>]*>/gi, '• ');
    s = s.replace(/<\/(p|div|h[1-6]|li|blockquote|tr)>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    s = unescH(s).replace(/ /g, ' ');
    return s.split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  // ================================================================ 資料（記憶體＋IndexedDB）
  const TABLES = ['user', 'audit', 'group', 'category', 'board', 'media', 'batch', 'post', 'event', 'comment', 'cl_board', 'cl_event', 'cl_media'];
  const KEYS = ['meta', 'ids', 'sessions', 'prefs'].concat(TABLES);
  let D = null;
  const dirty = new Set();
  let myRev = '';
  const touch = (t) => dirty.add(t);
  const byId = (t, id) => D[t].find((r) => r.id === int(id)) || null;
  function ins(t, row) {
    D.ids[t] = (D.ids[t] || 0) + 1;
    row.id = D.ids[t];
    D[t].push(row);
    touch(t); dirty.add('ids');
    return row.id;
  }
  function delWhere(t, pred) { const n = D[t].length; D[t] = D[t].filter((r) => !pred(r)); if (D[t].length !== n) touch(t); return n - D[t].length; }

  let dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('zms-fbboard', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('blob'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  const BLOBS = {};                    // 檔名 → 物件網址（blob:）
  async function blobGet(file) {
    const d = await idb();
    return new Promise((res, rej) => { const q = d.transaction('blob', 'readonly').objectStore('blob').get(file); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); });
  }
  async function blobPut(file, blob) {
    const d = await idb();
    await new Promise((res, rej) => { const t = d.transaction('blob', 'readwrite'); t.objectStore('blob').put(blob, file); t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('儲存失敗（瀏覽器空間可能不足）')); });
  }
  async function blobDel(file) {
    const d = await idb();
    await new Promise((res) => { const t = d.transaction('blob', 'readwrite'); t.objectStore('blob').delete(file); t.oncomplete = res; t.onerror = res; });
    if (BLOBS[file]) { URL.revokeObjectURL(BLOBS[file]); delete BLOBS[file]; }
  }
  async function blobKeys() {
    const d = await idb();
    return new Promise((res) => { const q = d.transaction('blob', 'readonly').objectStore('blob').getAllKeys(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
  }
  async function refreshBlobs() {
    for (const k of await blobKeys()) {
      if (BLOBS[k]) continue;
      const b = await blobGet(k);
      if (b) BLOBS[k] = URL.createObjectURL(b);
    }
  }
  async function loadAll() {
    const d = await idb();
    const vals = await new Promise((res, rej) => {
      const t = d.transaction('kv', 'readonly'), s = t.objectStore('kv'), out = {};
      for (const k of KEYS) { const q = s.get(k); q.onsuccess = () => (out[k] = q.result); }
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
    });
    D = {};
    for (const k of KEYS) D[k] = vals[k] !== undefined ? vals[k] : (TABLES.includes(k) ? [] : {});
    D.meta.cfg = D.meta.cfg || {};
    D.meta.company = D.meta.company || { name: '' };
    D.meta.sync = D.meta.sync || {};
    if (!D.meta.seed_categories) {                 // 內定範例分類（照「資料助秘專案彙整」的專案分類），只寫入一次
      if (!D.category.length) DEFAULT_CATEGORIES.forEach(([name, color], i) => { D.ids.category = i + 1; D.category.push({ id: i + 1, name, color, sort: i + 1, created_at: nowS() }); });
      for (const b of D.board) {                    // 舊版留言板已經填的分類標籤也加進分類清單
        if (b.demo) continue;
        for (let t of String(b.tag || '').replace(/[，、]/g, ',').split(',')) {
          t = t.trim().slice(0, 30);
          if (t && !D.category.some((c) => c.name === t)) { D.ids.category = (D.ids.category || 0) + 1; D.category.push({ id: D.ids.category, name: t, color: '#4B5563', sort: 100 + D.category.length, created_at: nowS() }); }
        }
      }
      D.meta.seed_categories = 1;
      dirty.add('category'); dirty.add('ids'); dirty.add('meta');
    }
    myRev = localStorage.getItem('fbb_rev') || '';
    await refreshBlobs();
  }
  async function flush() {
    if (!dirty.size) return;
    const d = await idb();
    const keys = [...dirty];
    dirty.clear();
    await new Promise((res, rej) => {
      const t = d.transaction('kv', 'readwrite'), s = t.objectStore('kv');
      for (const k of keys) s.put(D[k], k);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('儲存失敗（瀏覽器空間可能不足）'));
    });
    myRev = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try { localStorage.setItem('fbb_rev', myRev); } catch (e) { /* */ }
  }
  async function syncIn() {
    if (!D) return loadAll();
    const r = localStorage.getItem('fbb_rev') || '';
    if (r !== myRev) await loadAll();           // 別的分頁（例如線上留言板頁）改過資料 → 重新讀
  }
  const withLock = (fn) => (navigator.locks && navigator.locks.request ? navigator.locks.request('zms-fbboard-db', fn) : fn());
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => 0);

  // ================================================================ 登入、權限、紀錄（照 fbb/core.py）
  let U = null;
  const SYSTEM = { uid: 'system', name: '系統', is_admin: 1, role: '', dept: '', perms: {} };
  const uidOf = () => (U ? U.uid : '');
  const level = (f) => (!U ? 0 : U.is_admin ? 2 : int((U.perms || {})[f]));
  const can = (f, lvl) => level(f) >= (lvl === undefined ? 1 : lvl);
  const need = (f, lvl) => { lvl = lvl === undefined ? 2 : lvl; if (!can(f, lvl)) throw bad('您沒有「' + (FUNC_NAMES[f] || f) + '」的' + (LEVEL_NAMES[lvl] || '') + '權限'); };
  function log(action, target, detail) {
    D.audit.push({ id: (D.ids.audit = (D.ids.audit || 0) + 1), at: nowS(), uid: uidOf(), action, target: String(target ?? '').slice(0, 80), detail: String(detail ?? '').slice(0, 1000) });
    if (D.audit.length > 6000) D.audit.splice(0, D.audit.length - 5000);
    touch('audit'); dirty.add('ids');
  }
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function pwHash(pw, salt, iter) {
    salt = salt || token(12); iter = iter || 120000;
    if (crypto.subtle) {
      const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: iter }, key, 256);
      return 'pbkdf2$' + iter + '$' + salt + '$' + hex(bits);
    }
    let h1 = 0x811c9dc5;
    for (const ch of salt + pw) { h1 ^= ch.charCodeAt(0); h1 = Math.imul(h1, 16777619) >>> 0; }
    return 'fnv$0$' + salt + '$' + h1.toString(16);
  }
  async function pwVerify(pw, stored) {
    const p = String(stored || '').split('$');
    if (p.length !== 4) return false;
    return (await pwHash(pw || '', p[2], int(p[1]) || 120000)) === stored;
  }
  const checkPw = (pw) => { if (String(pw || '').length < 6) throw bad('密碼至少 6 個字'); };
  function writePerms(u, perms) { u.perms = Object.fromEntries(FUNCS.map((f) => [f[0], int((perms || {})[f[0]])])); }
  async function insertUser(uid, name, pw, role, isAdmin, perms, dept) {
    uid = String(uid || '').trim();
    if (!uid) throw bad('請輸入帳號');
    const u = { uid, name: String(name || uid).trim(), pw_hash: await pwHash(pw), role: role || '', dept: dept || '', is_admin: isAdmin ? 1 : 0, active: 1, last_login: null, created_at: nowS() };
    writePerms(u, perms || ROLES[role] || {});
    D.user.push(u); touch('user');
  }
  const userBy = (uid) => D.user.find((u) => u.uid === uid) || null;
  const pubUser = (u) => ({ uid: u.uid, name: u.name, is_admin: !!u.is_admin, role: u.role, perms: Object.fromEntries(FUNCS.map((f) => [f[0], u.is_admin ? 2 : int(u.perms[f[0]])])) });

  // ================================================================ 設定
  function cfg() { return Object.assign({}, DEFAULT_CFG, D.meta.cfg); }
  function saveCfg(vals) {
    vals = Object.fromEntries(Object.entries(vals || {}).filter(([k]) => k in DEFAULT_CFG));
    if (!Object.keys(vals).length) return cfg();
    if (Object.keys(vals).some((k) => !OPEN_KEYS.has(k))) need('SYS'); else need('SEND');
    for (let [k, v] of Object.entries(vals)) {
      if (typeof DEFAULT_CFG[k] === 'number' && typeof v !== 'boolean') {
        if (v !== '' && !Number.isFinite(Number(v))) throw bad('「' + k + '」要填數字');
        v = int(v);
      }
      if (k === 'gas_url' && v && !String(v).startsWith('https://script.google.com/')) throw bad('Apps Script 網址要以 https://script.google.com/ 開頭，結尾是 /exec');
      D.meta.cfg[k] = v;
    }
    dirty.add('meta');
    log('cfg', '', JSON.stringify(Object.fromEntries(Object.entries(vals).filter(([k]) => k !== 'gas_secret' && k !== 'tunnel_token'))));
    return cfg();
  }

  // ================================================================ 雲端（照 fbb/cloud.py）
  const pageBase = () => location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '').replace(/\/b\/$/, '/');
  function boardLink(base, slug, code, api) {
    const q = new URLSearchParams({ s: slug });
    if (code) q.set('g', code);
    if (api) q.set('a', api);
    return base + (base.includes('?') ? '&' : '?') + q.toString();
  }
  function gasId(url) {
    try { const p = new URL(url).pathname.split('/'); const i = p.indexOf('s'); return i >= 0 && p[i + 1] ? p[i + 1] : ''; } catch (e) { return ''; }
  }
  const blobToB64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

  // 「這台裝置」雲端：存在同一份 IndexedDB（cl_ 表），線上留言板頁 b/ 也讀這裡
  const LocalCloud = {
    kind: 'local',
    async ping() { return { ok: true, kind: 'local', boards: D.cl_board.length }; },
    async put_board(slug, title, html, allow, codes) {
      D.cl_board = D.cl_board.filter((b) => b.slug !== slug);
      D.cl_board.push({ slug, title, html, allow_comment: allow ? 1 : 0, codes: codes || {}, updated_at: nowS() });
      touch('cl_board');
    },
    async remove_board(slug) { delWhere('cl_board', (b) => b.slug === slug); },
    async put_media(mid, mime, file) {
      D.cl_media = D.cl_media.filter((m) => m.id !== mid);
      D.cl_media.push({ id: mid, file, mime }); touch('cl_media');
      return { url: '/cmedia/' + mid, embed: '' };
    },
    async events(since, limit) {
      limit = limit || 2000;
      const rows = D.cl_event.filter((e) => e.id > int(since)).slice(0, limit).map((e) => Object.assign({}, e));
      return [rows, rows.length ? rows[rows.length - 1].id : int(since)];
    },
    async comment(slug, parent, name, content, code, at) {
      const uid = newUid('c');
      ins('cl_event', { uid, slug, code: code || '', kind: 'comment', visitor: '', name: String(name).slice(0, 30), content: String(content).slice(0, 1000), parent: parent || '', owner: 1, hidden: 0, at: at || nowS() });
      return uid;
    },
    async hide(uid, hidden) { const e = D.cl_event.find((x) => x.uid === uid); if (e) { e.hidden = hidden ? 1 : 0; touch('cl_event'); } },
    // ---- 訪客端（b/ 頁）
    pub_board(slug, code) {
      const b = D.cl_board.find((x) => x.slug === slug);
      if (!b) throw bad('找不到這個留言板（可能已經下架；「這台裝置」雲端的留言板只有這個瀏覽器看得到）');
      const evs = D.cl_event.filter((e) => e.slug === slug);
      const likes = sum(evs, (e) => (e.kind === 'like' ? 1 : e.kind === 'unlike' ? -1 : 0));
      const html = String(b.html || '').replace(/src="\/cmedia\/([^"]+)"/g, (m, mid) => {
        const cm = D.cl_media.find((x) => x.id === mid);
        return cm && BLOBS[cm.file] ? 'src="' + BLOBS[cm.file] + '"' : m;
      });
      return { slug, title: b.title, html, allow_comment: !!b.allow_comment, group: (b.codes || {})[code || ''] || '', likes, views: evs.filter((e) => e.kind === 'view').length,
        updated: f16(b.updated_at), comments: evs.filter((e) => e.kind === 'comment' && !e.hidden).map((e) => ({ uid: e.uid, parent: e.parent, name: e.name, content: e.content, owner: e.owner, at: f16(e.at) })) };
    },
    pub_event(slug, code, kind, visitor, at) {
      if (!['view', 'like', 'unlike', 'share', 'click'].includes(kind)) throw bad('不支援的動作');
      if (!D.cl_board.some((b) => b.slug === slug)) throw bad('找不到這個留言板');
      ins('cl_event', { uid: newUid(), slug, code: String(code || '').slice(0, 10), kind, visitor: String(visitor || '').slice(0, 40), name: '', content: '', parent: '', owner: 0, hidden: 0, at: at || nowS() });
      return true;
    },
    pub_comment(slug, code, visitor, name, content, parent, at) {
      const b = D.cl_board.find((x) => x.slug === slug);
      if (!b) throw bad('找不到這個留言板');
      if (!b.allow_comment) throw bad('這個留言板已關閉留言');
      name = String(name || '').trim().slice(0, 30); content = String(content || '').trim().slice(0, 1000);
      if (!content) throw bad('請輸入留言內容');
      const uid = newUid('c');
      ins('cl_event', { uid, slug, code: String(code || '').slice(0, 10), kind: 'comment', visitor: String(visitor || '').slice(0, 40), name: name || '訪客', content, parent: parent || '', owner: 0, hidden: 0, at: at || nowS() });
      return uid;
    },
  };

  // Google 雲端：瀏覽器直接呼叫使用者自己的 Apps Script（text/plain 不會觸發 CORS 預檢）
  function GasCloud(url, secret) {
    if (!String(url || '').startsWith('https://script.google.com/')) throw bad('請先在「系統設定 → 雲端留言板」貼上 Apps Script 網頁應用程式網址（https://script.google.com/macros/s/…/exec）');
    url = url.trim(); secret = String(secret || '').trim();
    async function call(action, kw, timeout) {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), (timeout || 40) * 1000);
      let txt;
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({}, kw, { action, secret })), signal: ctl.signal });
        txt = await r.text();
      } catch (e) { throw bad('連不到 Google 雲端：' + (e.name === 'AbortError' ? '逾時' : e.message) + '（請確認網址正確，且部署時「誰可以存取」選「所有人」）'); } finally { clearTimeout(t); }
      let j;
      try { j = JSON.parse(txt); } catch (e) { throw bad('Google 雲端回應不正確（請確認部署時「誰可以存取」選「所有人」）：' + txt.slice(0, 160)); }
      if (!j.ok) throw bad(j.error || 'Google 雲端發生錯誤');
      return j.data;
    }
    const utc = (s) => { if (!s) return nowS(); const d = new Date(s); return isNaN(d) ? String(s).slice(0, 19).replace('T', ' ') : fmt(d); };
    return {
      kind: 'gas',
      ping: () => call('ping', {}, 20),
      put_board: (slug, title, html, allow, codes) => call('put_board', { slug, title, html, allow_comment: allow ? 1 : 0, codes }),
      remove_board: (slug) => call('remove_board', { slug }),
      async put_media(mid, mime, file) {
        const blob = await blobGet(file);
        if (!blob) throw bad('找不到圖片影音檔：' + file);
        return call('put_media', { id: mid, mime, data: await blobToB64(blob) }, 180);
      },
      async events(since, limit) {
        const d = await call('events', { since: int(since), limit: limit || 2000 });
        const rows = (d.rows || []).map((r) => Object.assign(r, { at: utc(r.at) }));
        return [rows, int(d.next) || int(since)];
      },
      comment: (slug, parent, name, content, code) => call('comment', { slug, parent: parent || '', name: String(name).slice(0, 30), content: String(content).slice(0, 1000), code: code || '' }),
      hide: (uid, hidden) => call('hide', { uid, hidden: hidden ? 1 : 0 }),
    };
  }
  const cloud = (c) => { c = c || cfg(); return c.cloud_mode === 'gas' ? GasCloud(c.gas_url, c.gas_secret) : LocalCloud; };
  const cloudFor = (b, c) => (b && b.demo ? LocalCloud : cloud(c));
  function linkBase(c) {
    c = c || cfg();
    if (c.board_base) { const b = c.board_base.trim(); return /[/?&]$/.test(b) || b.includes('?') ? b : b + '/'; }
    // iPhone／Android App 的網頁在 127.0.0.1：Google 雲端模式要給 FB 訪客打得開的公開網址（線上版的 b/ 頁）
    return ((IOS || AND) && c.cloud_mode === 'gas' ? PAGES : pageBase()) + 'b/';
  }
  function linkFor(board, code, c) {
    c = c || cfg();
    if (board.demo && c.cloud_mode === 'gas') c = Object.assign({}, c, { cloud_mode: 'local', board_base: '' });
    const api = c.cloud_mode === 'gas' && !c.board_base ? gasId(c.gas_url || '') : '';
    return boardLink(linkBase(c), board.slug, code, api);
  }

  // ================================================================ 社團
  function groups() {
    return D.group.slice().sort((a, b) => a.sort - b.sort || a.id - b.id).map((g) => {
      const ps = D.post.filter((p) => p.group_id === g.id), posted = ps.filter((p) => p.status === 'posted');
      const last = posted.map((p) => p.posted_at).filter(Boolean).sort().pop() || '';
      return Object.assign({}, g, { posts: ps.length, posted: posted.length, last_posted: f16(last), created_at: f16(g.created_at) });
    });
  }
  function saveGroup(d) {
    need('GROUP');
    const name = String(d.name || '').trim();
    if (!name) throw bad('請輸入社團名稱');
    const url = String(d.url || '').trim();
    if (url && !/^https?:\/\/(www\.|m\.|web\.)?facebook\.com\//i.test(url)) throw bad('社團網址要是 https://www.facebook.com/groups/… 這種格式');
    const vals = { name: name.slice(0, 80), url: url.slice(0, 300), members: int(d.members), tag: String(d.tag || '').slice(0, 60), color: String(d.color || '#1877f2').slice(0, 10),
      greeting: String(d.greeting || '').slice(0, 200), rules: String(d.rules || '').slice(0, 400), gap_min: int(d.gap_min), note: String(d.note || '').slice(0, 400), sort: int(d.sort), active: flag(d.active, 1) };
    let gid;
    if (d.id) { const g = byId('group', d.id); if (!g) throw bad('找不到社團'); Object.assign(g, vals); touch('group'); gid = g.id; }
    else gid = ins('group', Object.assign(vals, { demo: d.demo ? 1 : 0, created_at: nowS() }));
    log('group_save', gid, name);
    return gid;
  }
  function deleteGroup(gid) {
    need('GROUP');
    gid = int(gid);
    if (D.post.some((p) => p.group_id === gid)) { byId('group', gid).active = 0; touch('group'); log('group_off', gid); return 'off'; }
    delWhere('group', (g) => g.id === gid); log('group_delete', gid);
    return 'deleted';
  }
  function groupImport(text) {
    need('GROUP');
    const lines = String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    const added = [], have = new Set(D.group.map((g) => g.url));
    let pend = '';
    for (const ln of lines) {
      const m = ln.match(/https?:\/\/\S*facebook\.com\/groups\/[^\s?#/]+/);
      if (m) {
        const url = m[0].replace('http://', 'https://').replace('//facebook.com', '//www.facebook.com');
        let rest = ln.replace(m[0], '').replace(/^[\s：:\-?\t]+|[\s：:\-?\t]+$/g, '');
        rest = rest.replace(/^\S*locale=\S*/, '').trim();
        if (rest) { pend = ''; if (!have.has(url)) { added.push({ name: rest, url }); have.add(url); } } else pend = url;
      } else if (pend) {
        if (!have.has(pend)) { added.push({ name: ln.slice(0, 80), url: pend }); have.add(pend); }
        pend = '';
      }
    }
    added.forEach(saveGroup);
    return { added: added.length, names: added.map((g) => g.name) };
  }

  // ================================================================ 分類（照 fbb/board.py）
  const DEFAULT_CATEGORIES = [['小柯機器人', '#DB2777'], ['資料助秘', '#DC2626'], ['工具軟體', '#7C3AED'], ['長照', '#D97706'],
    ['遊戲', '#7C3AED'], ['ESP32-S3', '#16A34A'], ['眼動鼠', '#0891B2'], ['3D列印', '#2563EB'], ['影音編輯', '#D97706'],
    ['語音創意', '#DC2626'], ['歌曲創意', '#16A34A'], ['勞保', '#2563EB'], ['其他', '#4B5563']];
  function splitTags(t) {
    const out = [];
    for (let x of String(t || '').replace(/[，、]/g, ',').split(',')) { x = x.trim().slice(0, 30); if (x && !out.includes(x)) out.push(x); }
    return out;
  }
  function categories() {
    const cnt = {};
    for (const b of D.board) for (const n of splitTags(b.tag)) cnt[n] = (cnt[n] || 0) + 1;
    return D.category.slice().sort((a, b) => a.sort - b.sort || a.id - b.id).map((c) => ({ id: c.id, name: c.name, color: c.color, sort: c.sort, boards: cnt[c.name] || 0 }));
  }
  function retag(fn) {
    for (const b of D.board) { const old = splitTags(b.tag), nw = fn(old); if (nw.join(',') !== old.join(',')) { b.tag = nw.join(',').slice(0, 200); touch('board'); } }
  }
  function saveCategory(d) {
    need('BOARD');
    const name = String(d.name || '').trim().replace(/,/g, '，').slice(0, 30);
    if (!name) throw bad('請輸入分類名稱');
    const color = String(d.color || '#4B5563').slice(0, 10);
    const dup = D.category.find((c) => c.name === name);
    let cid;
    if (d.id) {
      const c = byId('category', d.id); if (!c) throw bad('找不到這個分類');
      if (dup && dup.id !== c.id) throw bad('已經有「' + name + '」這個分類');
      const old = c.name;
      c.name = name; c.color = color; touch('category'); cid = c.id;
      if (old !== name) retag((tags) => tags.map((t) => (t === old ? name : t)));
    } else {
      if (dup) throw bad('已經有「' + name + '」這個分類');
      cid = ins('category', { name, color, sort: Math.max(0, ...D.category.map((c) => c.sort)) + 1, created_at: nowS() });
    }
    log('category_save', cid, name);
    return cid;
  }
  function deleteCategory(cid) {
    need('BOARD');
    const c = byId('category', cid); if (!c) return false;
    delWhere('category', (x) => x.id === c.id);
    retag((tags) => tags.filter((t) => t !== c.name));
    log('category_delete', c.id, c.name);
    return true;
  }
  function statsByCategory() {
    const out = new Map(categories().map((c) => [c.name, { name: c.name, color: c.color, boards: 0, posted: 0, views: 0, likes: 0, comments: 0, unread: 0, fb: 0 }]));
    for (const b of boards()) {
      const fb = sum(D.post.filter((p) => p.board_id === b.id && p.status === 'posted'), (p) => int(p.fb_likes) + int(p.fb_comments) + int(p.fb_shares));
      const tags = splitTags(b.tag);
      for (const t of tags.length ? tags : ['（未分類）']) {
        if (!out.has(t)) out.set(t, { name: t, color: '#adb5bd', boards: 0, posted: 0, views: 0, likes: 0, comments: 0, unread: 0, fb: 0, extra: 1 });
        const o = out.get(t);
        o.boards++; o.fb += fb;
        for (const k of ['posted', 'views', 'likes', 'comments', 'unread']) o[k] += int(b[k]);
      }
    }
    return [...out.values()].filter((o) => o.boards);
  }

  // ================================================================ 留言板
  const mediaOf = (bid) => D.media.filter((m) => m.board_id === bid).sort((a, b) => a.id - b.id);
  function boards(status) {
    return D.board.filter((b) => !status || b.status === status).map((b) => {
      const ps = D.post.filter((p) => p.board_id === b.id), ev = D.event.filter((e) => e.board_id === b.id), cm = D.comment.filter((c) => c.board_id === b.id && !c.is_owner);
      const cover = mediaOf(b.id).find((m) => m.kind === 'image');
      return { id: b.id, slug: b.slug, title: b.title, tag: b.tag, status: b.status, allow_comment: b.allow_comment, cloud_rev: b.cloud_rev, rev: b.rev, demo: b.demo, created_by: b.created_by,
        created_at: f16(b.created_at), updated_at: f16(b.updated_at), posts: ps.length, posted: ps.filter((p) => p.status === 'posted').length,
        views: ev.filter((e) => e.kind === 'view').length, likes: sum(ev, (e) => (e.kind === 'like' ? 1 : e.kind === 'unlike' ? -1 : 0)),
        comments: cm.length, unread: cm.filter((c) => !c.is_read).length, cover: cover ? cover.file : null };
    }).sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : b.id - a.id));
  }
  function boardGet(bid) {
    const b = byId('board', bid);
    if (!b) throw bad('找不到留言板 #' + bid);
    return Object.assign({}, b, { created_at: f16(b.created_at), updated_at: f16(b.updated_at), auto_text: htmlToText(b.body),
      media: mediaOf(b.id).map((m) => ({ id: m.id, kind: m.kind, name: m.name, file: m.file, mime: m.mime, size: m.size, cloud_url: m.cloud_url || '' })) });
  }
  function newSlug() { for (;;) { const s = token(6).replace(/-/g, 'x').replace(/_/g, 'y').slice(0, 8); if (!D.board.some((b) => b.slug === s)) return s; } }
  function newCode() { for (;;) { const c = hexTok(3); if (!D.post.some((p) => p.code === c)) return c; } }
  function saveBoard(d) {
    need('BOARD');
    const title = String(d.title || '').trim();
    if (!title) throw bad('請輸入留言板標題');
    const body = cleanHtml(d.body || '');
    if (body.length > 4 * 1024 * 1024) throw bad('內容太大：圖片請用「插入圖片」加入，不要直接貼上很大的圖');
    if (body.includes('data:image')) throw bad('內容裡有直接貼上的圖片，請改用「插入圖片」按鈕加入（才能上傳到線上留言板）');
    const vals = { title: title.slice(0, 120), body, fb_text: String(d.fb_text || '').trim().slice(0, 8000), tag: splitTags(d.tag).join(',').slice(0, 200), allow_comment: flag(d.allow_comment, 1),
      link_mode: ['end', 'top', 'none'].includes(d.link_mode) ? d.link_mode : 'end', status: ['draft', 'ready', 'closed'].includes(d.status) ? d.status : 'draft' };
    let bid;
    if (d.id) {
      const b = byId('board', d.id); if (!b) throw bad('找不到留言板 #' + d.id);
      Object.assign(b, vals, { rev: (b.rev || 0) + 1, updated_at: nowS() }); touch('board'); bid = b.id;
    } else {
      bid = ins('board', Object.assign(vals, { slug: newSlug(), created_by: uidOf(), demo: d.demo ? 1 : 0, cloud_rev: 0, rev: 0, created_at: nowS(), updated_at: nowS() }));
      for (const mid of d.media_ids || []) { const m = byId('media', mid); if (m && !m.board_id) { m.board_id = bid; touch('media'); } }
    }
    log('board_save', bid, title);
    return bid;
  }
  function copyBoard(bid) {
    need('BOARD');
    const b = boardGet(bid);
    const nid = ins('board', { slug: newSlug(), title: (b.title + '（複本）').slice(0, 120), body: b.body, fb_text: b.fb_text, tag: b.tag, allow_comment: b.allow_comment, link_mode: b.link_mode,
      status: 'draft', created_by: uidOf(), demo: 0, cloud_rev: 0, rev: 0, created_at: nowS(), updated_at: nowS() });
    let body = b.body || '';
    for (const m of b.media) {
      const id2 = ins('media', { board_id: nid, kind: m.kind, name: m.name, file: m.file, mime: m.mime, size: m.size, cloud_url: '' });
      body = body.split('data-mid="' + m.id + '"').join('data-mid="' + id2 + '"');
    }
    byId('board', nid).body = body;
    log('board_copy', nid, 'from ' + bid);
    return nid;
  }
  async function deleteBoard(bid) {
    need('BOARD');
    bid = int(bid);
    const b = boardGet(bid);
    if (D.post.some((p) => p.board_id === bid && p.status === 'posted')) throw bad('這個留言板已經發到社團了（有統計與留言），不能刪除；可以改成「已結束」停止留言');
    try { await cloudFor(b).remove_board(b.slug); } catch (e) { /* */ }
    const files = b.media.map((m) => m.file);
    delWhere('post', (p) => p.board_id === bid);
    delWhere('media', (m) => m.board_id === bid);
    delWhere('board', (x) => x.id === bid);
    for (const f of files) if (!D.media.some((m) => m.file === f)) await blobDel(f);
    log('board_delete', bid, b.title);
  }
  async function addMedia(boardId, file) {
    need('BOARD');
    const name = file.name || 'file';
    const ext = (name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    const mime = file.type || EXT_MIME[ext] || '';
    const kind = Object.keys(MEDIA_KINDS).find((k) => mime.startsWith(MEDIA_KINDS[k])) || '';
    if (!kind) throw bad('只能插入圖片（jpg、png、gif、webp）、影片（mp4、webm、mov）或聲音（mp3、m4a、wav）');
    if (file.size > MAX_MEDIA[kind] * 1024 * 1024) throw bad('檔案太大（' + { image: '圖片', video: '影片', audio: '聲音' }[kind] + '最多 ' + MAX_MEDIA[kind] + ' MB）');
    const e2 = ext || Object.keys(EXT_MIME).find((k) => EXT_MIME[k] === mime) || '.bin';
    const fn = hexTok(8) + e2;
    await blobPut(fn, file);
    BLOBS[fn] = URL.createObjectURL(file);
    const id = ins('media', { board_id: int(boardId), kind, name: name.slice(0, 200), file: fn, mime, size: file.size, cloud_url: '' });
    return { id, kind, name, file: fn, url: '/media/' + fn, mime, size: file.size };
  }

  // ================================================================ 發送批次
  const modeOf = (nb, ng) => (nb === 1 ? '1' : 'N') + ':' + (ng === 1 ? '1' : nb === 1 ? 'N' : 'M');
  function planBatch(boardIds, groupIds, pairs) {
    boardIds = (boardIds || []).map(int); groupIds = (groupIds || []).map(int);
    pairs = pairs && pairs.length ? pairs.map(([b, g]) => [int(b), int(g)]) : boardIds.flatMap((b) => groupIds.map((g) => [b, g]));
    if (!pairs.length) throw bad('請至少選一個留言板和一個社團');
    const warns = [], out = [];
    for (const [b, g] of pairs) {
      const bb = byId('board', b), gg = byId('group', g);
      if (!bb || !gg) throw bad('選到的留言板或社團不存在');
      out.push({ board_id: b, group_id: g, board: bb.title, group: gg.name });
    }
    for (const b of [...new Set(pairs.map((p) => p[0]))].sort((x, y) => x - y)) { const bb = byId('board', b); if (bb.status === 'closed') warns.push('「' + bb.title + '」已結束，發出去的連結不能留言'); }
    for (const g of [...new Set(pairs.map((p) => p[1]))].sort((x, y) => x - y)) {
      const grp = byId('group', g);
      if (!grp.url) warns.push('社團「' + grp.name + '」還沒填網址，發送時要自己打開社團');
      if (grp.gap_min) {
        const last = D.post.filter((p) => p.group_id === g && p.status === 'posted').map((p) => p.posted_at).filter(Boolean).sort().pop();
        if (last && (Date.now() - dt(last)) / 86400000 < grp.gap_min) warns.push('社團「' + grp.name + '」上次發文是 ' + f16(last) + '，版規建議隔 ' + grp.gap_min + ' 天');
      }
      const n = pairs.filter((p) => p[1] === g).length;
      if (n > 1) warns.push('同一個社團「' + grp.name + '」要發 ' + n + ' 則，建議分開幾天發，避免被管理員或 FB 判定洗版');
      if (grp.rules) warns.push('「' + grp.name + '」版規：' + grp.rules);
    }
    const nb = new Set(pairs.map((p) => p[0])).size, ng = new Set(pairs.map((p) => p[1])).size;
    return { pairs: out, mode: modeOf(nb, ng), boards: nb, groups: ng, warns };
  }
  function createBatch(d) {
    need('SEND');
    const plan = planBatch(d.board_ids, d.group_ids, d.pairs);
    const interval = Math.max(0, d.interval === undefined || d.interval === null || d.interval === '' ? int(cfg().default_interval) || 3 : int(d.interval));
    const start = d.start_at ? String(d.start_at).replace('T', ' ').slice(0, 16) + ':00' : nowS();
    if (isNaN(dt(start))) throw bad('開始時間不正確');
    let pairs = plan.pairs;
    if (d.order === 'board') pairs.sort((a, b) => a.board_id - b.board_id || a.group_id - b.group_id);
    else if (d.order === 'mix') {
      const byg = new Map();
      for (const p of pairs) { if (!byg.has(p.group_id)) byg.set(p.group_id, []); byg.get(p.group_id).push(p); }
      pairs = [];
      while ([...byg.values()].some((a) => a.length)) for (const a of byg.values()) if (a.length) pairs.push(a.shift());
    }
    const name = String(d.name || '').trim() || start.slice(5, 7) + '/' + start.slice(8, 10) + ' ' + start.slice(11, 16) + ' 發送（' + plan.mode + '）';
    const demo = d.demo ? 1 : 0;
    const bid = ins('batch', { name: name.slice(0, 80), mode: plan.mode, interval_min: interval, start_at: start, created_by: uidOf(), demo, created_at: nowS() });
    pairs.forEach((p, i) => ins('post', { batch_id: bid, board_id: p.board_id, group_id: p.group_id, code: newCode(), seq: i + 1, status: 'queued', due_at: addMin(start, interval * i),
      opened_at: null, posted_at: null, fb_url: '', fb_likes: 0, fb_comments: 0, fb_shares: 0, note: '', posted_by: '', demo, created_at: nowS() }));
    log('batch_create', bid, plan.mode + ' ' + pairs.length + ' 則');
    return { id: bid, count: pairs.length, mode: plan.mode };
  }
  function batches() {
    return D.batch.slice().sort((a, b) => b.id - a.id).slice(0, 60).map((b) => {
      const ps = D.post.filter((p) => p.batch_id === b.id);
      return Object.assign({}, b, { total: ps.length, posted: ps.filter((p) => p.status === 'posted').length, skipped: ps.filter((p) => p.status === 'skipped').length,
        waiting: ps.filter((p) => p.status === 'queued' || p.status === 'opened').length, start_at: f16(b.start_at), created_at: f16(b.created_at) });
    });
  }
  const waitingSt = (s) => s === 'queued' || s === 'opened';
  function posts(q) {
    q = q || {};
    let rows = D.post.filter((p) => (!q.batch_id || p.batch_id === int(q.batch_id)) && (!q.board_id || p.board_id === int(q.board_id)) && (!q.group_id || p.group_id === int(q.group_id)) &&
      (!q.status || (q.status === 'waiting' ? waitingSt(p.status) : p.status === q.status)));
    rows.sort((a, b) => (waitingSt(b.status) - waitingSt(a.status)) || (b.batch_id - a.batch_id) || (a.seq - b.seq));
    rows = rows.slice(0, q.limit || 500);
    return rows.map((p) => {
      const b = byId('board', p.board_id) || {}, g = byId('group', p.group_id) || {};
      return Object.assign({}, p, { board: b.title, slug: b.slug, grp: g.name, group_url: g.url, color: g.color, members: g.members,
        views: D.event.filter((e) => e.post_id === p.id && e.kind === 'view').length, comments: D.comment.filter((c) => c.post_id === p.id && !c.is_owner).length,
        due_at: f16(p.due_at), opened_at: f16(p.opened_at), posted_at: f16(p.posted_at), created_at: f16(p.created_at), status_name: STATUS_NAMES[p.status] || p.status });
    });
  }
  function postText(post, board, group, c) {
    c = c || cfg();
    const custom = String(board.fb_text || '').trim();
    let text = custom ? custom.split('{社團}').join(group.name).split('{標題}').join(board.title) : '【' + board.title + '】\n' + htmlToText(board.body);
    const greet = String(group.greeting || '').split('{社團}').join(group.name).trim();
    if (greet) text = greet + '\n\n' + text;
    const link = linkFor(board, post.code, c);
    const lt = String(c.link_text || '').trim();
    if (board.link_mode === 'top') text = lt + link + '\n\n' + text;
    else if (board.link_mode !== 'none') text = text + '\n\n' + lt + link;
    return [text, link];
  }
  async function openPost(pid) {
    need('SEND');
    const p = byId('post', pid);
    if (!p) throw bad('找不到這則發送');
    const board = boardGet(p.board_id), group = byId('group', p.group_id), c = cfg();
    let cloudMsg = '';
    if (board.link_mode !== 'none') { try { await publish(p.board_id, c); } catch (e) { cloudMsg = '線上留言板上傳失敗（連結暫時打不開）：' + e.message; } }
    const [text, link] = postText(p, boardGet(p.board_id), group, c);
    if (p.status === 'queued') { p.status = 'opened'; p.opened_at = nowS(); touch('post'); }
    log('post_open', p.id, board.title + ' → ' + group.name);
    const nxt = D.post.filter((x) => x.batch_id === p.batch_id && x.status === 'queued' && x.id !== p.id).sort((a, b) => a.seq - b.seq)[0];
    return { id: p.id, text, link, group: group.name, group_url: group.url, board: board.title, media: board.media.map((m) => Object.assign({}, m, { url: '/media/' + m.file })),
      cloud_error: cloudMsg, rules: group.rules, next: nxt ? { id: nxt.id, group: (byId('group', nxt.group_id) || {}).name, due: f16(nxt.due_at) } : null };
  }
  const FB_RE = /^https?:\/\/([a-z]+\.)?facebook\.com\//i;
  function batchProgress(pid) {
    const p = byId('post', pid); const bid = p ? p.batch_id : null;
    const ps = D.post.filter((x) => x.batch_id === bid);
    const q = ps.filter((x) => x.status === 'queued').map((x) => x.id);
    const b = bid ? byId('batch', bid) : null;
    return { total: ps.length, posted: ps.filter((x) => x.status === 'posted').length, waiting: ps.filter((x) => waitingSt(x.status)).length,
      next_id: q.length ? Math.min(...q) : null, interval: b ? b.interval_min : 0 };
  }
  function markPosted(pid, url, note) {
    need('SEND');
    url = String(url || '').trim();
    if (url && !FB_RE.test(url)) throw bad('FB 貼文網址要是 https://www.facebook.com/… 開頭（不知道可以先空白）');
    const p = byId('post', pid); if (!p) throw bad('找不到這則發送');
    Object.assign(p, { status: 'posted', posted_at: p.posted_at || nowS(), fb_url: url.slice(0, 400), note: String(note || '').slice(0, 400), posted_by: uidOf() }); touch('post');
    log('post_done', pid, url);
    return batchProgress(pid);
  }
  function editPost(pid, d) {
    const keys = Object.keys(d);
    if (keys.every((k) => ['fb_likes', 'fb_comments', 'fb_shares'].includes(k))) need('STAT'); else need('SEND');
    const p = byId('post', pid); if (!p) throw bad('找不到這則發送');
    const vals = {};
    for (const k of ['fb_likes', 'fb_comments', 'fb_shares']) if (k in d) vals[k] = Math.max(0, int(d[k]));
    if ('fb_url' in d) { const u = String(d.fb_url || '').trim(); if (u && !FB_RE.test(u)) throw bad('FB 貼文網址要是 https://www.facebook.com/… 開頭'); vals.fb_url = u.slice(0, 400); }
    if ('note' in d) vals.note = String(d.note || '').slice(0, 400);
    if (d.posted_at) vals.posted_at = String(d.posted_at).replace('T', ' ').slice(0, 16) + ':00';
    if (Object.keys(vals).length) { Object.assign(p, vals); touch('post'); log('post_edit', pid, JSON.stringify(vals)); }
    return true;
  }
  function deletePost(pid) {
    need('SEND');
    pid = int(pid);
    const p = byId('post', pid);
    if (p && p.status === 'posted' && (D.event.some((e) => e.post_id === pid) || D.comment.some((c) => c.post_id === pid))) throw bad('這則已經有人瀏覽或留言，不能刪除（統計會對不起來）');
    delWhere('post', (x) => x.id === pid); log('post_delete', pid);
  }
  function deleteBatch(bid) {
    need('SEND');
    bid = int(bid);
    if (D.post.some((p) => p.batch_id === bid && p.status === 'posted')) { delWhere('post', (p) => p.batch_id === bid && p.status !== 'posted'); log('batch_trim', bid); return 'trim'; }
    delWhere('post', (p) => p.batch_id === bid); delWhere('batch', (b) => b.id === bid); log('batch_delete', bid);
    return 'deleted';
  }

  // ================================================================ 上傳到雲端
  function cloudHtml(html, media) {
    return String(html || '').replace(/<(img|video|audio)\b[^>]*>(?:\s*<\/\1>)?/gi, (tag) => {
      const mm = tag.match(/data-mid="(\d+)"/);
      const info = mm ? media[int(mm[1])] : null;
      if (!info || !info.cloud_url) return tag;
      if (info.embed && (info.kind === 'video' || info.kind === 'audio')) return '<iframe class="mv" src="' + escH(info.embed) + '" allow="autoplay" allowfullscreen loading="lazy"></iframe>';
      return tag.replace(/src="[^"]*"/, 'src="' + escH(info.cloud_url) + '"');
    });
  }
  async function publish(bid, c, force) {
    c = c || cfg();
    const b = boardGet(bid);
    const cl = cloudFor(b, c);
    const media = {};
    for (const m of b.media) {
      const row = byId('media', m.id);
      let url = m.cloud_url || '', embed = '';
      if (force || !url || (cl.kind === 'local') !== url.startsWith('/cmedia/')) {
        const blob = await blobGet(m.file);
        if (!blob) continue;
        if (cl.kind === 'gas' && blob.size > GAS_MAX_MEDIA) throw bad('「' + m.name + '」太大（' + Math.floor(blob.size / 1048576) + ' MB），Google 雲端一次最多約 35 MB：影片請先上傳 YouTube，再在留言板插入 YouTube 超連結');
        const r = await cl.put_media(b.slug + '-' + m.id, m.mime, m.file);
        url = r.url || ''; embed = r.embed || '';
        row.cloud_url = (url + (embed ? '|' + embed : '')).slice(0, 400); touch('media');
      } else [url, embed] = [url.split('|')[0], url.split('|')[1] || ''];
      media[m.id] = Object.assign({}, m, { cloud_url: url, embed });
    }
    const codes = Object.fromEntries(D.post.filter((p) => p.board_id === b.id).map((p) => [p.code, (byId('group', p.group_id) || {}).name || '']));
    await cl.put_board(b.slug, b.title, cloudHtml(b.body, media), b.allow_comment && b.status !== 'closed', codes);
    const row = byId('board', b.id); row.cloud_rev = row.rev; touch('board');
    return { link: linkFor(b, '', c), media: b.media.length };
  }

  // ================================================================ 同步（雲端 → 這台裝置的統計）
  let syncError = '', syncedAt = 0;
  async function sync(cl) {
    cl = cl || cloud();
    let since = int(D.meta.sync[cl.kind]);
    let ne = 0, nc = 0;
    const slugs = new Map(D.board.map((b) => [b.slug, b]));
    const codes = new Map(D.post.map((p) => [p.code, p.id]));
    const cloudIds = new Set(D.event.map((e) => e.cloud_id));
    const cmMap = new Map(D.comment.map((c) => [c.cloud_id, c]));
    for (let i = 0; i < 20; i++) {
      const [rows, nxt] = await cl.events(since);
      if (!rows.length) break;
      for (const r of rows) {
        const b = slugs.get(r.slug);
        if (!b) continue;
        const pid = codes.get(r.code || '') || null;
        if (r.kind === 'comment') {
          const old = cmMap.get(r.uid);
          if (old) { old.hidden = int(r.hidden); touch('comment'); continue; }
          const c = { cloud_id: r.uid, board_id: b.id, post_id: pid, parent: r.parent || '', name: r.name || '', content: r.content || '', is_owner: int(r.owner), hidden: int(r.hidden), is_read: int(r.owner), at: r.at, demo: b.demo };
          ins('comment', c); cmMap.set(r.uid, c);
          if (!r.owner) nc++;
        } else if (!cloudIds.has(r.uid)) {
          ins('event', { cloud_id: r.uid, board_id: b.id, post_id: pid, kind: r.kind, visitor: r.visitor || '', at: r.at, demo: b.demo });
          cloudIds.add(r.uid); ne++;
        }
      }
      since = nxt;
      D.meta.sync[cl.kind] = since; dirty.add('meta');
      if (rows.length < 2000) break;
    }
    D.meta.sync.at = nowS(); dirty.add('meta');
    return { events: ne, comments: nc, since };
  }
  async function doSync(gasToo) {
    const c = cfg();
    let out = { events: 0, comments: 0 };
    const add = (r) => { out.events += r.events; out.comments += r.comments; };
    if (c.cloud_mode === 'gas' && gasToo) add(await sync(GasCloud(c.gas_url, c.gas_secret)));
    add(await sync(LocalCloud));
    if (c.cloud_mode !== 'gas' || gasToo) { syncError = ''; syncedAt = Date.now(); }
    return out;
  }

  // ================================================================ 留言
  function comments(q) {
    q = q || {};
    const kw = String(q.q || '');
    return D.comment.filter((c) => (!q.board_id || c.board_id === int(q.board_id)) && (!q.unread || (!c.is_read && !c.is_owner)) && (!kw || String(c.content).includes(kw) || String(c.name).includes(kw)))
      .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id)).slice(0, q.limit || 300)
      .map((c) => { const b = byId('board', c.board_id) || {}, p = c.post_id ? byId('post', c.post_id) : null, g = p ? byId('group', p.group_id) : null;
        return Object.assign({}, c, { board: b.title, grp: g ? g.name : null, color: g ? g.color : null, at: f16(c.at) }); });
  }
  async function reply(boardId, parent, content) {
    need('STAT');
    content = String(content || '').trim();
    if (!content) throw bad('請輸入回覆內容');
    const b = boardGet(boardId);
    if (!b.cloud_rev) await publish(b.id);
    const c = cfg(), name = c.owner_name || '版主';
    const uid = await cloudFor(b, c).comment(b.slug, parent || '', name, content);
    if (!D.comment.some((x) => x.cloud_id === uid)) ins('comment', { cloud_id: uid, board_id: b.id, post_id: null, parent: parent || '', name, content: content.slice(0, 1000), is_owner: 1, hidden: 0, is_read: 1, at: nowS(), demo: b.demo });
    if (parent) { D.comment.filter((x) => x.cloud_id === parent).forEach((x) => (x.is_read = 1)); touch('comment'); }
    log('reply', b.id, content.slice(0, 80));
    return uid;
  }
  async function hideComment(cid, hidden) {
    need('STAT');
    const c = byId('comment', cid);
    if (!c) throw bad('找不到留言');
    await cloudFor(byId('board', c.board_id) || {}).hide(c.cloud_id, hidden);
    c.hidden = hidden ? 1 : 0; c.is_read = 1; touch('comment');
    log(hidden ? 'comment_hide' : 'comment_show', cid, String(c.content || '').slice(0, 60));
  }
  function markRead(ids, boardId) {
    need('STAT', 1);
    const set = new Set((ids || []).map(int));
    D.comment.forEach((c) => { if (set.size ? set.has(c.id) : !boardId || c.board_id === int(boardId)) c.is_read = 1; });
    touch('comment');
    return true;
  }

  // ================================================================ 統計
  const likeVal = (e) => (e.kind === 'like' ? 1 : e.kind === 'unlike' ? -1 : 0);
  function stats(boardId, days) {
    boardId = boardId ? int(boardId) : null; days = int(days) || 14;
    const ev = D.event.filter((e) => !boardId || e.board_id === boardId);
    const cm = D.comment.filter((c) => !c.is_owner && (!boardId || c.board_id === boardId));
    const ps = D.post.filter((p) => !boardId || p.board_id === boardId);
    const today = todayS();
    const views = ev.filter((e) => e.kind === 'view');
    const kpi = { views: views.length, visitors: new Set(views.map((e) => e.visitor)).size, likes: sum(ev, likeVal), shares: ev.filter((e) => e.kind === 'share').length,
      views_today: views.filter((e) => e.at >= today).length, comments: cm.length, unread: cm.filter((c) => !c.is_read).length, comments_today: cm.filter((c) => c.at >= today).length,
      posted: ps.filter((p) => p.status === 'posted').length, waiting: ps.filter((p) => waitingSt(p.status)).length,
      fb_likes: sum(ps, (p) => int(p.fb_likes)), fb_comments: sum(ps, (p) => int(p.fb_comments)), fb_shares: sum(ps, (p) => int(p.fb_shares)) };
    const postGroup = new Map(D.post.map((p) => [p.id, p.group_id]));
    const byGroup = [];
    for (const g of D.group) {
      const gp = ps.filter((p) => p.group_id === g.id && p.status === 'posted');
      if (!gp.length) continue;
      const ge = ev.filter((e) => e.post_id && postGroup.get(e.post_id) === g.id), gc = cm.filter((c) => c.post_id && postGroup.get(c.post_id) === g.id);
      const v = ge.filter((e) => e.kind === 'view').length;
      byGroup.push({ id: g.id, name: g.name, color: g.color, members: g.members, posts: gp.length, views: v, likes: sum(ge, likeVal), comments: gc.length,
        fb_likes: sum(gp, (p) => int(p.fb_likes)), fb_comments: sum(gp, (p) => int(p.fb_comments)), last_posted: f16(gp.map((p) => p.posted_at).filter(Boolean).sort().pop() || ''),
        rate: g.members ? Math.round(v * 1000 / g.members) / 10 : null });
    }
    byGroup.sort((a, b) => b.views - a.views);
    const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
    const sinceS = fmt(start);
    const daily = [], dmap = {};
    for (let i = 0; i < days; i++) { const d = new Date(start); d.setDate(d.getDate() + i); const key = z2(d.getMonth() + 1) + '/' + z2(d.getDate()); const o = { day: key, views: 0, likes: 0, comments: 0 }; daily.push(o); dmap[fmt(d).slice(0, 10)] = o; }
    const hours = new Array(24).fill(0);
    for (const e of ev) {
      if (e.at < sinceS) continue;
      const o = dmap[e.at.slice(0, 10)];
      if (e.kind === 'view') { if (o) o.views++; hours[int(e.at.slice(11, 13))]++; }
      if (o) o.likes += likeVal(e);
    }
    for (const c of cm) { if (c.at >= sinceS) { const o = dmap[c.at.slice(0, 10)]; if (o) o.comments++; } }
    const byBoard = boardId ? [] : boards().map((b) => ({ id: b.id, title: b.title, views: b.views, likes: b.likes, comments: b.comments, unread: b.unread, posted: b.posted, status: b.status, tag: b.tag }));
    return { kpi, by_group: byGroup, by_board: byBoard, by_cat: boardId ? [] : statsByCategory(), posts: boardId ? posts({ board_id: boardId, status: 'posted', limit: 200 }) : [], daily, hours,
      latest: comments({ board_id: boardId, limit: 8 }), last_sync: D.meta.sync.at || '' };
  }
  function live() {
    const n = nowS(), t = todayS();
    const ev = D.event.length ? Math.max(...D.event.map((e) => e.id)) : 0, cm = D.comment.length ? Math.max(...D.comment.map((c) => c.id)) : 0;
    return { unread: D.comment.filter((c) => !c.is_read && !c.is_owner).length, waiting: D.post.filter((p) => waitingSt(p.status)).length,
      due: D.post.filter((p) => p.status === 'queued' && p.due_at <= n).length, views_today: D.event.filter((e) => e.kind === 'view' && e.at >= t).length,
      ev, cm, seq: ev + '-' + cm, visit: VISIT.status(), sync_error: syncError, synced: syncedAt ? Math.round((Date.now() - syncedAt) / 1000) : -1 };
  }
  function csvCell(v) { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function exportCsv(boardId) {
    need('STAT');
    const rows = [['留言板', '社團', '發佈時間', 'FB 貼文網址', '線上瀏覽', '線上留言', 'FB 心情', 'FB 留言', 'FB 分享']];
    for (const p of posts({ board_id: boardId, status: 'posted', limit: 5000 })) rows.push([p.board, p.grp, p.posted_at, p.fb_url, p.views, p.comments, p.fb_likes, p.fb_comments, p.fb_shares]);
    rows.push([]);
    rows.push(['留言板', '來自社團', '留言日期', '稱呼', '內容', '版主回覆', '已隱藏']);
    for (const c of comments({ board_id: boardId, limit: 100000 })) rows.push([c.board, c.grp || '', c.at, c.name, c.content, c.is_owner ? '是' : '', c.hidden ? '是' : '']);
    return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function saveFile(name, text, mime) {
    if (IOS) { fetch('/__save?name=' + encodeURIComponent(name), { method: 'POST', body: text }).catch((e) => console.error(e)); return name + '（請在跳出的分享選單選「儲存到檔案」）'; }
    if (AND && AND.saveText) { const r = JSON.parse(AND.saveText(name, text)); if (r.status !== 'ok') throw bad('存檔失敗：' + r.message); return r.path; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
    return name + '（已下載到這台裝置的「下載」資料夾）';
  }

  // ================================================================ 虛擬測試範例（照 fbb/demo.py）
  const DEMO_GROUPS = [
    { name: '長照學園', url: 'https://www.facebook.com/groups/1817991231770115', members: 2600, tag: '長照,學習', color: '#2f9e44', greeting: '長照學園的夥伴們好～', rules: '分享長照知識為主，勿發商業廣告', gap_min: 3 },
    { name: '社區人文資訊團隊', url: 'https://www.facebook.com/groups/achir1015', members: 850, tag: '社區,資訊', color: '#1877f2', greeting: '各位社區夥伴好，分享一則訊息：', rules: '', gap_min: 0 },
    { name: '樹林慈濟人', url: 'https://www.facebook.com/groups/218094758388662', members: 1400, tag: '慈濟,志工', color: '#e8590c', greeting: '感恩樹林的師兄師姊們：', rules: '活動訊息請註明時間地點', gap_min: 1 },
    { name: '慈園第八屆同學會', url: 'https://www.facebook.com/groups/1721857591432979', members: 120, tag: '同學會', color: '#ae3ec9', greeting: '親愛的同學們好！', rules: '', gap_min: 0 },
  ];
  const DEMO_BOARDS = [
    { title: '長照 2.0 喘息服務怎麼申請？一張圖看懂', tag: '長照', img: 'demo-care.jpg', video: 'demo-clip.mp4',
      html: '<h2>家裡有長輩需要照顧，照顧者也需要休息</h2><p>長照 2.0 的<b>喘息服務</b>，可以請照顧服務員到家裡幫忙，或讓長輩到日照中心、機構住幾天，讓主要照顧者喘口氣。</p>{img}' +
        '<h3>申請三步驟</h3><ol><li>撥打長照專線 <b>1966</b>（前 5 分鐘免費）</li><li>照管專員到家評估失能等級</li><li>個管師幫你擬定照顧計畫、安排服務</li></ol>' +
        '<p>詳細說明請看衛福部長照專區：<a href="https://1966.gov.tw/">長照 2.0 官方網站</a></p><p>下面是一段 5 秒的示範影片：</p>{video}<p>有問題歡迎在下面留言，我們會一一回覆 🙏</p>' },
    { title: '樹林社區歲末祈福暨環保市集', tag: '其他', img: 'demo-market.jpg',
      html: '<h2>🎍 歲末祈福・環保市集・二手義賣</h2><p>時間：<b>12 月 21 日（星期日）上午 9 點到 12 點</b><br>地點：樹林區社區活動中心前廣場</p>{img}' +
        '<ul><li>環保餐具 DIY</li><li>二手衣物、書籍義賣（所得全數捐助急難救助）</li><li>祈福卡書寫與點燈</li></ul><p>請自備環保杯與購物袋，一起疼惜大地 🌏</p>' +
        '<p>報名表單：<a href="https://forms.gle/">點這裡填寫報名表</a></p>' },
    { title: '慈園第八屆同學會 報名開跑！', tag: '其他', img: 'demo-reunion.jpg', audio: 'demo-voice.mp3',
      html: '<h2>畢業好多年了，一起回來聚聚吧！</h2><p>日期：明年 1 月 18 日（星期六）中午<br>地點：板橋某餐廳（確定後公告）<br>費用：每人 800 元</p>{img}' +
        '<p>請在下面留言「+1」並寫上姓名，方便統計人數；也歡迎留下近況、想念的老師 😊</p><p>聽聽班代的邀請：</p>{audio}' },
  ];
  const DEMO_COMMENTS = [
    ['請問喘息服務一年可以用幾天？', '感謝分享，正好需要！', '1966 打過了，專員下週來評估', '日照中心要排隊嗎？', '我媽是輕度失能也可以申請嗎？', '這張圖很清楚，已分享給家人', '外籍看護的家庭也可以用喘息服務嗎？'],
    ['感恩分享，當天會帶家人去', '請問可以捐二手玩具嗎？', '環保餐具 DIY 要報名嗎？', '去年參加過很溫馨', '我可以去當志工嗎？', '下雨會照常舉辦嗎？'],
    ['+1 王小明', '+1 陳美玲，好想大家！', '+1 林志豪 攜伴一位', '好懷念以前的日子', '+1 張雅婷，可以帶小孩嗎？', '想念導師！有邀請老師嗎？', '人在國外不能參加，祝大家玩得開心'],
  ];
  const HOURS = [7, 8, 9, 10, 12, 12, 13, 13, 17, 18, 19, 20, 20, 21, 21, 21, 22, 22, 23];
  const NAMES = ['阿美', '陳媽媽', '志明', '小芳', '林大哥', '春嬌', '王阿姨', 'Kevin', '雅婷', '老張', '淑芬', '建宏'];
  function rng32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  async function demoClear() {
    need('SYS');
    VISIT.stop();
    const demoBoards = D.board.filter((b) => b.demo);
    const slugs = new Set(demoBoards.map((b) => b.slug)), bids = new Set(demoBoards.map((b) => b.id));
    delWhere('cl_event', (e) => slugs.has(e.slug));
    delWhere('cl_board', (b) => slugs.has(b.slug));
    delWhere('cl_media', (m) => slugs.has(String(m.id).replace(/-\d+$/, '')));
    delWhere('comment', (c) => c.demo); delWhere('event', (e) => e.demo); delWhere('post', (p) => p.demo); delWhere('batch', (b) => b.demo);
    delWhere('media', (m) => bids.has(m.board_id)); delWhere('board', (b) => b.demo);
    delWhere('group', (g) => g.demo && !D.post.some((p) => p.group_id === g.id));
    log('demo_clear', '', String(slugs.size));
    return slugs.size;
  }
  async function demoAsset(name) {
    const file = 'demo-' + name;
    if (!(await blobGet(file))) {
      let r;
      try { r = await fetch((W.FBB_ASSET_BASE || 'assets/') + 'demo/' + name); } catch (e) { return null; }
      if (!r.ok) return null;
      await blobPut(file, await r.blob());
    }
    const b = await blobGet(file);
    if (!BLOBS[file]) BLOBS[file] = URL.createObjectURL(b);
    return [file, b.size];
  }
  async function demoLoad(history) {
    need('SYS');
    await demoClear();
    const gids = [];
    DEMO_GROUPS.forEach((g, i) => {
      const old = D.group.find((x) => x.url === g.url);
      gids.push(old ? old.id : ins('group', Object.assign({}, g, { note: '', sort: i + 1, active: 1, demo: 1, created_at: nowS() })));
    });
    const bids = [];
    for (const spec of DEMO_BOARDS) {
      const bid = ins('board', { slug: newSlug(), title: spec.title, body: '', fb_text: '', tag: spec.tag, allow_comment: 1, link_mode: 'end', status: 'ready', created_by: uidOf(), demo: 1, cloud_rev: 0, rev: 0, created_at: nowS(), updated_at: nowS() });
      let html = spec.html;
      for (const [kind, key] of [['image', 'img'], ['video', 'video'], ['audio', 'audio']]) {
        let tag = '';
        if (spec[key]) {
          const got = await demoAsset(spec[key]);
          if (got) {
            const mime = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg' }[kind];
            const mid = ins('media', { board_id: bid, kind, name: spec[key], file: got[0], mime, size: got[1], cloud_url: '' });
            const u = '/media/' + got[0];
            tag = kind === 'image' ? '<p><img src="' + u + '" data-mid="' + mid + '" alt=""></p>' : kind === 'video' ? '<p><video src="' + u + '" data-mid="' + mid + '" controls playsinline></video></p>' : '<p><audio src="' + u + '" data-mid="' + mid + '" controls></audio></p>';
          }
        }
        html = html.replace('{' + key + '}', tag);
      }
      byId('board', bid).body = html;
      bids.push(bid);
    }
    const rng = rng32(20261206);
    const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
    const ago = (d) => { const t = new Date(Date.now() - d * 86400000); return fmt(t).slice(0, 16); };
    const plans = [['長照懶人包 一板多社團', [bids[0]], [gids[0], gids[1]], 13], ['歲末祈福 多板多社團', [bids[1], bids[0]], [gids[2], gids[1]], 8], ['同學會 多板一社團', [bids[2], bids[1]], [gids[3]], 5]];
    for (const [name, bl, gl, d] of plans) {
      const r = createBatch({ name, board_ids: bl, group_ids: gl, interval: 4, demo: 1, start_at: ago(d) });
      for (const p of D.post.filter((x) => x.batch_id === r.id)) Object.assign(p, { status: 'posted', opened_at: p.due_at, posted_at: addMin(p.due_at, 2), posted_by: uidOf(), fb_likes: ri(5, 60), fb_comments: ri(1, 15), fb_shares: ri(0, 6), note: '虛擬範例（沒有真的貼到 FB）' });
    }
    touch('post');
    createBatch({ name: '練習：同學會報名 一板一社團', board_ids: [bids[2]], group_ids: [gids[1]], interval: 3, demo: 1 });
    for (const bid of bids) await publish(bid);
    if (history !== false) demoHistory(bids, rng);
    await sync(LocalCloud);
    log('demo_load');
    return { groups: gids.length, boards: bids.length };
  }
  function demoHistory(bids, rng) {
    const now = Date.now();
    const rows = [];
    for (const p of D.post.filter((x) => x.demo && x.status === 'posted')) {
      const b = byId('board', p.board_id), g = byId('group', p.group_id), bi = bids.indexOf(p.board_id);
      const total = Math.max(12, Math.floor(g.members * (0.03 + rng() * 0.06)));
      const visitors = Array.from({ length: Math.floor(total * 0.8) }, () => 'v' + String(Math.floor(rng() * 1e6)).padStart(6, '0'));
      const pool = DEMO_COMMENTS[bi].slice().sort(() => rng() - 0.5);
      const t0 = dt(p.posted_at).getTime();
      for (let i = 0; i < total; i++) {
        const hrs = Math.min(-Math.log(1 - rng()) * 30, (now - t0) / 3600000 - 0.1);
        let t = new Date(t0 + Math.max(0.05, hrs) * 3600000);
        if (fmt(t).slice(0, 10) > p.posted_at.slice(0, 10)) t.setHours(HOURS[Math.floor(rng() * HOURS.length)], Math.floor(rng() * 60));
        if (t.getTime() > now || t.getTime() < t0) continue;
        const v = visitors[Math.floor(rng() * visitors.length)];
        rows.push({ uid: newUid(), slug: b.slug, code: p.code, kind: 'view', visitor: v, name: '', content: '', parent: '', owner: 0, hidden: 0, at: fmt(t) });
        if (rng() < 0.22) rows.push({ uid: newUid(), slug: b.slug, code: p.code, kind: 'like', visitor: v, name: '', content: '', parent: '', owner: 0, hidden: 0, at: fmt(new Date(t.getTime() + 40000)) });
        if (pool.length && rng() < 0.06) rows.push({ uid: newUid('c'), slug: b.slug, code: p.code, kind: 'comment', visitor: v, name: NAMES[Math.floor(rng() * NAMES.length)], content: pool.pop(), parent: '', owner: 0, hidden: 0, at: fmt(new Date(t.getTime() + 120000)) });
      }
    }
    rows.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    rows.forEach((r) => ins('cl_event', r));
    const owner = cfg().owner_name || '版主';
    const slugs = new Set(D.board.filter((b) => b.demo).map((b) => b.slug));
    for (const r of D.cl_event.filter((e) => e.kind === 'comment' && slugs.has(e.slug)).slice(0, 3))
      ins('cl_event', { uid: newUid('c'), slug: r.slug, code: r.code, kind: 'comment', visitor: '', name: owner, content: '謝謝您的留言，已私訊說明 🙏', parent: r.uid, owner: 1, hidden: 0, at: fmt(new Date(dt(r.at).getTime() + 35 * 60000)) });
  }

  // 虛擬訪客模擬（只在開始模擬的這個分頁執行）
  const VISIT = {
    timer: null, count: 0, end: 0,
    status() { return { running: !!this.timer, count: this.count, left: this.timer ? Math.max(0, Math.round((this.end - Date.now()) / 1000)) : 0 }; },
    start(interval, minutes) {
      this.stop();
      this.count = 0; this.end = Date.now() + Math.max(1, int(minutes) || 5) * 60000;
      this.timer = setInterval(() => this.tick(), Math.max(2, int(interval) || 5) * 1000);
    },
    stop() { clearInterval(this.timer); this.timer = null; },
    tick() {
      if (Date.now() > this.end) return this.stop();
      withLock(async () => {
        await syncIn();
        const ps = D.post.filter((p) => p.demo && p.status === 'posted');
        if (!ps.length) return;
        const p = ps[Math.floor(Math.random() * ps.length)], b = byId('board', p.board_id);
        const v = 'sim' + String(Math.floor(Math.random() * 1e5)).padStart(5, '0');
        try {
          LocalCloud.pub_event(b.slug, p.code, 'view', v);
          if (Math.random() < 0.3) LocalCloud.pub_event(b.slug, p.code, 'like', v);
          if (Math.random() < 0.15) { const bi = D.board.filter((x) => x.demo).sort((a, c) => a.id - c.id).findIndex((x) => x.id === b.id); const pool = DEMO_COMMENTS[(bi < 0 ? 0 : bi) % 3]; LocalCloud.pub_comment(b.slug, p.code, v, NAMES[Math.floor(Math.random() * NAMES.length)], pool[Math.floor(Math.random() * pool.length)]); }
          await sync(LocalCloud);
          this.count++;
          await flush();
        } catch (e) { console.warn('visitor sim', e); }
        if (W.BF && W.BF.refreshLive) W.BF.refreshLive();
      });
    },
  };

  // ================================================================ 備份與還原（JSON 檔，含圖片影音）
  async function backupFile() {
    need('SYS');
    const media = {};
    let total = 0;
    for (const f of await blobKeys()) {
      const b = await blobGet(f);
      if (!b) continue;
      total += b.size;
      if (total > 300 * 1048576) throw bad('圖片影音超過 300 MB，線上版沒辦法一次備份；請刪掉不用的影片或改用電腦版');
      media[f] = { type: b.type, data: await blobToB64(b) };
    }
    const data = JSON.stringify({ app: 'zms-fbboard', version: VERSION, at: nowS(), data: Object.fromEntries(KEYS.filter((k) => k !== 'sessions').map((k) => [k, D[k]])), media });
    const name = 'FB留言板備份_' + nowS().replace(/[-: ]/g, '').replace(/^(\d{8})(\d{6})$/, '$1_$2') + '.json';
    log('backup', name);
    return { path: saveFile(name, data, 'application/json'), size: data.length };
  }
  async function restoreFile(text) {
    need('SYS');
    let j;
    try { j = JSON.parse(text); } catch (e) { throw bad('備份檔格式不正確'); }
    if (!j || j.app !== 'zms-fbboard' || !j.data) throw bad('這不是 FB 留言板的備份檔（線上版只能還原線上版備份的 .json 檔）');
    for (const [f, m] of Object.entries(j.media || {})) {
      const bin = atob(m.data || ''), arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      await blobPut(f, new Blob([arr], { type: m.type || '' }));
    }
    for (const k of KEYS) { if (k === 'sessions') continue; D[k] = j.data[k] !== undefined ? j.data[k] : (TABLES.includes(k) ? [] : {}); dirty.add(k); }
    D.sessions = {}; dirty.add('sessions');
    await refreshBlobs();
    return true;
  }

  // ================================================================ API（名稱與回傳格式同電腦版 fbb/server.py）
  const API = {
    async state() {
      const sid = W.BF ? W.BF.sid : '';
      const u = D.sessions[sid] ? userBy(D.sessions[sid]) : null;
      return { ready: true, error: '', app: APP, version: VERSION, platform: IOS ? 'ios' : AND ? 'android' : 'web', credit: CREDIT, native: false, zone: 'desk', web: true,
        funcs: FUNCS.map((f) => ({ id: f[0], name: f[1], desc: f[2] })), roles: ROLES, has_users: D.user.length > 0, company: D.meta.company.name || '',
        user: u && u.active ? pubUser(u) : undefined };
    },
    async setup(b) {
      if (D.user.length) throw bad('系統已有使用者');
      checkPw(b.pw);
      await insertUser(b.uid, b.name, b.pw, '系統管理員', true);
      return API.login(b);
    },
    async login(b) {
      const u = userBy(String(b.uid || '').trim());
      if (!u || !(await pwVerify(b.pw, u.pw_hash))) { U = null; log('login_fail', '', ''); D.audit[D.audit.length - 1].uid = b.uid || ''; throw bad('帳號或密碼錯誤'); }
      if (!u.active) throw bad('此帳號已停用，請洽系統管理員');
      u.last_login = nowS(); touch('user');
      U = u; log('login', u.uid);
      const sid = token(18);
      D.sessions[sid] = u.uid; dirty.add('sessions');
      D.meta.last_user = u.uid; dirty.add('meta');
      return { session: sid, uid: u.uid, name: u.name };
    },
    async logout() { const sid = W.BF ? W.BF.sid : ''; if (D.sessions[sid]) { log('logout', uidOf()); delete D.sessions[sid]; dirty.add('sessions'); } return {}; },
    async last_user() { return { uid: D.meta.last_user || '' }; },
    async password(b) {
      if (!(await pwVerify(b.old, U.pw_hash))) throw bad('舊密碼不正確');
      checkPw(b.new);
      U.pw_hash = await pwHash(b.new); touch('user');
      log('password', U.uid);
      return {};
    },
    async users() {
      need('SYS', 1);
      return D.user.slice().sort((a, b) => (a.uid < b.uid ? -1 : 1)).map((u) => ({ uid: u.uid, name: u.name, role: u.role, dept: u.dept, is_admin: u.is_admin, active: u.active, last_login: f16(u.last_login), perms: Object.assign({}, u.perms) }));
    },
    async user_save(b) {
      need('SYS');
      const uid = String(b.uid || '').trim();
      if (!uid || !String(b.name || '').trim()) throw bad('帳號與姓名必填');
      const isAdmin = !!b.is_admin, active = b.active === undefined ? true : !!int(b.active);
      if (b.is_new) {
        if (userBy(uid)) throw bad('帳號 ' + uid + ' 已存在');
        checkPw(b.pw);
        await insertUser(uid, b.name, b.pw, b.role || '', isAdmin, b.perms || {}, b.dept || '');
      } else {
        const u = userBy(uid); if (!u) throw bad('找不到帳號');
        if (uid === U.uid && (!isAdmin || !active) && U.is_admin) throw bad('不能取消自己的管理員身分或停用自己');
        if ((!isAdmin || !active) && !D.user.some((x) => x.is_admin && x.active && x.uid !== uid)) throw bad('至少要保留一位啟用中的系統管理員');
        Object.assign(u, { name: String(b.name).trim(), role: b.role || '', dept: b.dept || '', is_admin: isAdmin ? 1 : 0, active: active ? 1 : 0 });
        writePerms(u, b.perms || {});
        if (b.pw) { checkPw(b.pw); u.pw_hash = await pwHash(b.pw); }
        touch('user');
      }
      log('user_save', uid, JSON.stringify({ role: b.role, admin: isAdmin, perms: b.perms }));
      return {};
    },
    async user_delete(b) {
      need('SYS');
      if (b.uid === U.uid) throw bad('不能刪除自己');
      if (D.audit.some((r) => r.uid === b.uid && !['login', 'logout', 'login_fail'].includes(r.action))) throw bad('此帳號已有操作紀錄，請改為「停用」以保留稽核軌跡');
      D.user = D.user.filter((u) => u.uid !== b.uid); touch('user');
      log('user_delete', b.uid);
      return {};
    },
    async audit() { need('SYS', 1); return D.audit.slice(-300).reverse(); },
    async pref(b, method) {
      const cur = Object.assign({}, D.prefs[U.uid] || {});
      if (method === 'POST' && b && Object.keys(b).length) { Object.assign(cur, b); D.prefs[U.uid] = cur; dirty.add('prefs'); }
      return cur;
    },
    async cfg(b, method) {
      const c = method === 'POST' && b && Object.keys(b).length ? saveCfg(b) : cfg();
      if (!can('SYS', 1)) { delete c.tunnel_token; delete c.gas_secret; }
      c.local_base = pageBase();
      c.sync_error = syncError;
      return c;
    },
    // ---- 社團
    async groups() { if (!can('SEND', 1)) need('GROUP', 1); return groups(); },
    async group_save(b) { return { id: saveGroup(b) }; },
    async group_delete(b) { return { result: deleteGroup(b.id) }; },
    async categories() { return categories(); },
    async category_save(b) { return { id: saveCategory(b) }; },
    async category_delete(b) { return { result: deleteCategory(b.id) }; },
    async category_sort(b) { need('BOARD'); (b.ids || []).forEach((id, i) => { const c = byId('category', id); if (c) { c.sort = i + 1; touch('category'); } }); return { result: true }; },
    async group_import(b) { return groupImport(b.text); },
    // ---- 留言板
    async boards(q) { if (!(can('SEND', 1) || can('STAT', 1))) need('BOARD', 1); return boards(q.status || ''); },
    async board(q) { const b = boardGet(q.id); b.link = linkFor(b, ''); return b; },
    async board_save(b) { return { id: saveBoard(b) }; },
    async board_copy(b) { return { id: copyBoard(b.id) }; },
    async board_delete(b) { await deleteBoard(b.id); return {}; },
    async board_publish(b) { need('BOARD', 1); return publish(int(b.id), null, !!b.force); },
    async fb_preview(b) {
      const board = Object.assign({ slug: 'xxxxxxxx', title: '' }, b.board || {});
      const g = (b.group_id && byId('group', b.group_id)) || { name: '（社團名稱）', greeting: '' };
      const [text, link] = postText({ code: 'abc123' }, board, g);
      return { text, link };
    },
    // ---- 發送
    async plan_batch(b) { need('SEND', 1); return planBatch(b.board_ids, b.group_ids, b.pairs); },
    async batch_create(b) { return createBatch(b); },
    async batches() { need('SEND', 1); return batches(); },
    async batch_delete(b) { return { result: deleteBatch(b.id) }; },
    async posts(q) { if (!can('STAT', 1)) need('SEND', 1); return posts({ batch_id: q.batch, status: q.status || '', board_id: q.board, group_id: q.group }); },
    async post_open(b) { return openPost(int(b.id)); },
    async post_done(b) { return markPosted(int(b.id), b.fb_url, b.note); },
    async post_skip(b) { need('SEND'); const p = byId('post', b.id); if (!p) throw bad('找不到這則發送'); p.status = 'skipped'; p.note = String(b.note || '').slice(0, 400); touch('post'); log('post_skip', p.id, b.note); return batchProgress(p.id); },
    async post_reset(b) { need('SEND'); const p = byId('post', b.id); if (p && p.status !== 'posted') { p.status = 'queued'; p.opened_at = null; touch('post'); } return true; },
    async post_edit(b) { const pid = int(b.id); const d = Object.assign({}, b); delete d.id; return editPost(pid, d); },
    async post_delete(b) { deletePost(b.id); return {}; },
    // ---- 統計、留言
    async sync_now() { try { return await doSync(true); } catch (e) { syncError = e.message; throw bad('同步失敗：' + e.message); } },
    async stats(q) { need('STAT', 1); return stats(q.board, q.days); },
    async comments(q) { need('STAT', 1); return comments({ board_id: q.board, unread: q.unread === '1' || q.unread === 1, q: q.q || '' }); },
    async reply(b) { return { uid: await reply(int(b.board_id), b.parent, b.content) }; },
    async comment_hide(b) { await hideComment(int(b.id), b.hidden === undefined ? true : !!b.hidden); return {}; },
    async mark_read(b) { return markRead(b.ids, b.board_id); },
    async live() { return live(); },
    // ---- 範例與模擬
    async demo_load(b) { return demoLoad(b.history !== false); },
    async demo_clear() { return { removed: await demoClear() }; },
    async visit_start(b) {
      need('STAT', 1);
      if (!D.post.some((p) => p.demo && p.status === 'posted')) throw bad('還沒有範例：請先到「系統設定 → 虛擬測試範例」按「載入範例」');
      VISIT.start(b.interval || 5, b.minutes || 5);
      log('visit_start', '', JSON.stringify(b));
      return VISIT.status();
    },
    async visit_stop() { VISIT.stop(); return VISIT.status(); },
    // ---- 雲端設定
    async cloud_test(b) { need('SYS'); return b.gas_url ? GasCloud(b.gas_url, b.gas_secret).ping() : cloud().ping(); },
    async gas_code() { const r = await fetch((W.FBB_ASSET_BASE ? W.FBB_ASSET_BASE.replace(/assets\/$/, '') : '') + 'cloud/Code.gs'); if (!r.ok) throw bad('讀不到 Apps Script 程式碼'); return r.text(); },
    // ---- 網路（線上版沒有）
    async net_info() { return { web: true, lan_on: false, lan_error: '', port: 0, ips: [], board_base: linkBase(), qr: '', tunnel: { running: false, url: '', error: '', mode: 'off' } }; },
    async lan_set() { throw bad(NO_NET); },
    async tunnel_start() { throw bad(NO_NET); },
    async tunnel_stop() { return API.net_info(); },
    async qr() { return ''; },
    // ---- 系統
    async update_check() {
      if (!IOS && !AND) return { none: true, msg: '線上版每次開啟都會自動使用最新版本（目前 ' + VERSION + '）。電腦版請到 GitHub 發佈頁下載：https://github.com/' + REPO + '/releases' };
      let rel;
      try { const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } }); if (!r.ok) throw new Error(r.status); rel = await r.json(); } catch (e) { throw bad('無法檢查更新（請確認網路）：' + e.message); }
      const asset = (rel.assets || []).find((x) => (IOS ? /-ios\.ipa$/ : /-android\.apk$/).test(x.name));
      const ver = String(rel.tag_name || '').replace(/^v/i, '');
      const num = (v) => String(v).split('.').map((x) => +x || 0).reduce((t, x) => t * 1000 + x, 0);
      if (!asset || num(ver) <= num(VERSION)) return { none: true, msg: '目前已是最新版本（' + VERSION + '）' };
      return { version: ver, notes: rel.body || '', page: IOS ? PAGES + 'ios/' : asset.browser_download_url };
    },
    async update_install() { throw bad('線上版不需要安裝更新'); },
    async backup() { return backupFile(); },
    async restore(b) { await restoreFile(b.json || ''); return {}; },
    async shortcut() { throw bad('線上版請用瀏覽器的「加入主畫面／安裝應用程式」建立捷徑'); },
    async open_url(b) { const u = String(b.url || ''); if (!/^https?:\/\//.test(u)) throw bad('網址不正確'); if (IOS) iosCall('open_url', [u]); else if (AND && AND.openUrl) AND.openUrl(u); else W.open(u, '_blank'); return {}; },
    // ---- 線上留言板頁（不需登入；「這台裝置」雲端）
    async pub_board(q) { return LocalCloud.pub_board(q.s || '', q.g || ''); },
    async pub_event(b) { return LocalCloud.pub_event(b.s, b.g, b.kind, b.v); },
    async pub_comment(b) { return { uid: LocalCloud.pub_comment(b.s, b.g, b.v, b.name, b.content, b.parent) }; },
  };
  const NO_SESSION = new Set(['state', 'setup', 'login', 'logout', 'last_user', 'pub_board', 'pub_event', 'pub_comment']);

  async function call(name, body, method) {
    return withLock(async () => {
      await syncIn();
      const f = API[name];
      if (!f) throw bad('線上版沒有這個功能（' + name + '）');
      U = null;
      if (!NO_SESSION.has(name)) {
        const sid = W.BF ? W.BF.sid : '';
        const u = D.sessions[sid] ? userBy(D.sessions[sid]) : null;
        if (!u || !u.active) { const e = new Error('請先登入'); e.status = 401; if (W.BF && W.BF.onLoggedOut) setTimeout(() => W.BF.onLoggedOut(), 0); throw e; }
        U = u;
      }
      try {
        const out = await f(body || {}, method);
        await flush();
        return clone(out);
      } catch (e) {
        await flush().catch(() => 0);
        throw e;
      } finally { U = null; }
    });
  }

  // 排程：「這台裝置」雲端每 5 秒、Google 雲端依設定秒數，把瀏覽與留言同步回統計
  let lastGas = 0;
  async function tick() {
    if (!D) return;
    await withLock(async () => {
      await syncIn();
      if (!D.user.length) return;
      const c = cfg();
      const gasDue = c.cloud_mode === 'gas' && c.gas_url && Date.now() - lastGas > Math.max(15, int(c.sync_seconds) || 30) * 1000;
      U = SYSTEM;
      try {
        await doSync(gasDue);
        if (gasDue) lastGas = Date.now();
      } catch (e) { syncError = e.message; if (gasDue) lastGas = Date.now(); } finally { U = null; }
      await flush().catch(() => 0);
    });
  }

  // 線上留言板頁（b/）用
  W.FBB_PUB = (name, body) => call(name, body || {}, 'POST');

  // 管理畫面
  if (W.BF && !W.FBB_PUB_ONLY) {
    const BF = W.BF;
    BF.WEB = true;
    const fix = (html) => String(html || '').replace(/(src|href)="\/media\/([^"?#]+)"/g, (m, a, f) => (BLOBS[f] ? a + '="' + BLOBS[f] + '" data-file="' + f + '"' : m));
    const unfix = (html) => String(html || '').replace(/(src|href)="blob:[^"]*" data-file="([^"]+)"/g, '$1="/media/$2"').replace(/(src|href)="blob:[^"]*"/g, (m) => {
      const url = m.match(/"(blob:[^"]*)"/)[1];
      const f = Object.keys(BLOBS).find((k) => BLOBS[k] === url);
      return f ? m.replace(url, '/media/' + f) : m;
    });
    BF.LOCAL = {
      call, version: VERSION,
      mediaUrl: (u) => { const m = String(u || '').match(/^\/media\/([^?#]+)/); return m && BLOBS[m[1]] ? BLOBS[m[1]] : u; },
      fixHtml: fix, unfixHtml: unfix,
      upload: (file, boardId) => withLock(async () => {
        await syncIn();
        const sid = BF.sid, u = D.sessions[sid] ? userBy(D.sessions[sid]) : null;
        if (!u) throw new Error('請先登入');
        U = u;
        try { const r = await addMedia(boardId, file); await flush(); return r; } finally { U = null; }
      }),
      exportCsv: async (boardId) => {
        try {
          const csv = await withLock(async () => { await syncIn(); const sid = BF.sid; U = D.sessions[sid] ? userBy(D.sessions[sid]) : null; try { return exportCsv(boardId ? int(boardId) : null); } finally { U = null; } });
          const p = saveFile('FB留言板統計_' + todayS() + '.csv', csv, 'text/csv');
          if (BF.toast) BF.toast('已匯出：' + p, 'ok');
        } catch (e) { if (BF.err) BF.err(e); }
      },
    };
    setInterval(tick, 5000);
    W.addEventListener('storage', (e) => { if (e.key === 'fbb_rev' && BF.refreshLive) BF.refreshLive(); });
  }
})();
