/* 系統設定：雲端留言板（本機／Google 雲端）、同一個網路與外出連線、發文偏好、虛擬測試範例、使用者權限、備份、更新、關於。 */
(function () {
  const BF = window.BF;
  const { $, h, S } = BF;
  const St = (BF.Settings = {});

  BF.views.settings = {
    async show() {
      const root = $('#v-settings');
      root.innerHTML = '';
      await BF.loadCfg();
      const sys2 = BF.can('SYS', 2), sys1 = BF.can('SYS', 1);
      const card = (icon, title, desc, btns, id) => h('div', { class: 'card scard', id: id || null }, h('div', { class: 'si' }, icon), h('div', { class: 'sb' }, h('h3', {}, title), h('p', { class: 'hint' }, desc), h('div', { class: 'row' }, btns)));
      const B = (label, fn, cls) => h('button', { class: 'btn ' + (cls || ''), onclick: fn }, label);
      const grid = h('div', { class: 'sgrid' });
      const cm = S.cfg.cloud_mode === 'gas' ? '☁ 目前：Google 雲端（24 小時，電腦關機也能看）' : BF.WEB ? '💻 目前：這台裝置（只有這個瀏覽器看得到，FB 上的人點不開；正式發文請改用 Google 雲端）' : '💻 目前：本機雲端（電腦開著時才能看）';
      grid.append(card('🎓', '虛擬測試範例（學習與測試）', '載入你的 4 個 FB 社團、3 個示範留言板（含圖片、影片、聲音）與 14 天的瀏覽、按讚、留言紀錄；「虛擬訪客模擬」會即時來訪客，練習看統計和回覆留言。範例不會真的貼到 FB，可一鍵清除。',
        [sys2 ? B('載入範例', St.loadDemo, 'primary') : null, B('🎭 虛擬訪客模擬', () => { BF.go('stats'); setTimeout(() => $('#st-visit') && $('#st-visit').click(), 400); }, 'info'), sys2 ? B('清除範例', clearDemo) : null], 'set-demo'));
      if (sys1) grid.append(card('☁', '雲端留言板', 'FB 貼文附上的「線上留言板」連結要放在哪裡。' + cm, [sys2 ? B('設定', St.cloud, 'primary') : null, B('立即同步', async () => { try { const r = await BF.api('sync_now'); BF.toast('同步完成：新瀏覽 ' + r.events + '、新留言 ' + r.comments, 'ok'); } catch (e) { BF.err(e); } })], 'set-cloud'));
      if (sys1 && !BF.WEB) grid.append(card('📱', '同一個網路與外出連線', '用本機雲端時：開放同一個 Wi-Fi 的手機看線上留言板（測試用）；或啟動 Cloudflare 外出連線，讓 FB 上的人也點得開（電腦要開著）。', [B('設定與 QR 碼', St.network, 'primary')]));
      grid.append(card('✍', '發文偏好', '版主稱呼（回覆留言時顯示）、FB 貼文連結前的提示文字、預設發文間隔、新留言通知。', [BF.can('SEND', 2) || sys2 ? B('設定', prefDialog, 'primary') : null]));
      if (sys1) grid.append(card('👥', '使用者與權限', '小編、內容編輯、發文助理、客服各自的帳號；權限分「留言板、FB 社團、發送、統計與留言、系統」，每項可設無／查詢／維護。', [B('使用者', users, 'primary'), B('操作紀錄', audit)]));
      if (sys2) grid.append(card('💾', '備份與還原', BF.WEB ? '線上版的資料只存在這台裝置的瀏覽器裡（清除瀏覽器資料會不見）：請常備份，備份檔會下載成 .json 檔。' : '定期備份（也可以存到隨身碟）。資料在：%LOCALAPPDATA%\\ZMSFbBoard（圖片影音在 media 資料夾）', [B('立即備份', backup, 'primary'), BF.native || BF.WEB ? B('還原…', restore) : null]));
      grid.append(card('⬆', '版本更新', '從 GitHub 檢查有沒有新版本，一鍵下載安裝（資料不會被刪除）。', [B('檢查更新', St.update, 'primary'), BF.native ? B('🖥 建立桌面捷徑', shortcut) : null]));
      grid.append(card('ℹ', '關於與語音教學', '使用說明、真人語音動態教學、版本資訊。', [B('🔊 語音教學', () => BF.Guide.menu(), 'info'), B('關於', St.about)]));
      root.append(h('div', { class: 'scroll' }, grid));
    },
  };

  // ---------------------------------------------------------------- 雲端留言板
  St.cloud = async function () {
    const c = S.cfg;
    const mode = BF.sel([['local', BF.WEB ? '💻 這台裝置（只有這個瀏覽器看得到；測試、範例用）' : '💻 本機雲端（測試、範例；電腦開著才看得到）'], ['gas', '☁ Google 雲端（免費、24 小時；資料在你自己的 Google 帳號）']], c.cloud_mode);
    const url = BF.inp(c.gas_url, { placeholder: 'https://script.google.com/macros/s/……/exec' });
    const sec = BF.inp(c.gas_secret, { type: 'password', placeholder: '和 Apps Script 程式碼裡的 SECRET 一樣' });
    const base = BF.inp(c.board_base, { placeholder: '空白＝自動（Google 雲端用 GitHub Pages 的留言板頁）' });
    const sync = BF.inp(c.sync_seconds, { type: 'number', min: 15 });
    const gasBox = h('div', {},
      h('ol', { class: 'steps' },
        h('li', {}, '用你的 Google 帳號打開 ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); BF.openUrl('https://script.google.com/home/projects/create'); } }, 'script.google.com（建立新專案）'), '。'),
        h('li', {}, '按這裡 ', h('button', { class: 'btn sm primary', onclick: copyCode }, '📋 複製 Apps Script 程式碼'), '，到 Apps Script 編輯器全選後貼上，取代原本的內容。'),
        h('li', {}, '把程式碼最上面 SECRET 的「請改成你的管理密碼」換成自己的密碼，下面「管理密碼」也填一樣的。'),
        h('li', {}, '儲存後，上方函式選「授權與測試」按「執行」，跳出授權視窗時選你的帳號 →「進階」→ 前往（不安全）→ 允許（這是你自己的程式）。直接執行 doGet 會出現 parameter 錯誤，是正常的。'),
        h('li', {}, '按「部署 → 新增部署作業」，類型選「網頁應用程式」，執行身分「我」，誰可以存取「所有人」，按部署。'),
        h('li', {}, '複製「網頁應用程式網址」（…/exec 結尾）貼到下面，按「測試連線」。')),
      BF.field('Apps Script 網頁應用程式網址', url), h('div', { class: 'grid2' }, BF.field('管理密碼', sec), BF.field('多久同步一次（秒）', sync)),
      BF.field('線上留言板網頁位址（進階）', base, '預設是 https://achir1015.github.io/zms-fbboard/b/，網址會自動加上你的雲端代碼'));
    const sw = () => gasBox.classList.toggle('hidden', mode.value !== 'gas');
    mode.onchange = sw; sw();
    await BF.dialog({ title: '☁ 雲端留言板', width: '780px', body: h('div', {},
      h('p', { class: 'hint' }, 'FB 社團貼文只能放文字，所以程式會在每則貼文後面附上「線上留言板」連結：大家點進來看完整內容（圖片、影片、超連結），在那裡按讚、留言，程式就能即時統計（Meta 已不開放程式讀取社團貼文的留言）。'),
      BF.field('留言板放在哪裡', mode), gasBox),
    buttons: [{ label: '測試連線', onClick: async () => { const r = await BF.api('cloud_test', mode.value === 'gas' ? { gas_url: url.value.trim(), gas_secret: sec.value } : {}); BF.toast('連線成功！目前雲端上有 ' + (r.boards || 0) + ' 個留言板', 'ok'); return false; } },
      { label: '取消', value: null }, { label: '儲存', primary: true, onClick: async () => {
        S.cfg = await BF.api('cfg', { cloud_mode: mode.value, gas_url: url.value.trim(), gas_secret: sec.value, board_base: base.value.trim(), sync_seconds: sync.value });
        BF.toast('已儲存。之後發送時會自動把留言板上傳到' + (mode.value === 'gas' ? ' Google 雲端' : BF.WEB ? '這台裝置' : '本機雲端'), 'ok');
        BF.views.settings.show();
      } }] });
  };
  async function copyCode() {
    try { const code = await BF.get('gas_code'); await BF.copyText(code); BF.toast('已複製 Apps Script 程式碼', 'ok'); } catch (e) { BF.err(e); }
  }

  // ---------------------------------------------------------------- 同一個網路、外出連線
  St.network = async function () {
    let n;
    try { n = await BF.get('net_info'); } catch (e) { return BF.err(e); }
    const body = h('div', { class: 'netdlg' });
    const sys2 = BF.can('SYS', 2);
    const draw = () => {
      body.innerHTML = '';
      const port = BF.inp(n.port, { type: 'number', style: { width: '100px' } });
      body.append(h('h3', {}, '① 同一個網路（同一個 Wi-Fi）'),
        h('p', { class: 'hint' }, '開啟後，連同一個 Wi-Fi 的手機掃 QR 碼就能看線上留言板，測試按讚、留言。第一次開啟 Windows 會詢問防火牆，請按「允許」。'),
        h('div', { class: 'row' }, n.lan_on ? h('span', { class: 'badge ok' }, '🟢 已開放') : h('span', { class: 'badge' }, '⚪ 未開放'), '連接埠', port,
          sys2 ? h('button', { class: 'btn ' + (n.lan_on ? '' : 'primary'), onclick: async () => { try { n = await BF.api('lan_set', { on: !n.lan_on, port: port.value }); draw(); } catch (e) { BF.err(e); } } }, n.lan_on ? '關閉' : '開放同一個網路') : null),
        n.lan_error ? h('p', { class: 'bad' }, n.lan_error) : null);
      body.append(h('div', { class: 'qr card', style: { width: '280px' } }, h('b', {}, '線上留言板（目前別人用的網址）'), h('div', { class: 'qrimg', html: n.qr }), h('code', {}, n.board_base)));
      body.append(h('h3', {}, '② 外出連線（讓 FB 上的人也點得開，電腦要開著）'),
        h('p', { class: 'hint' }, '用 Cloudflare 免費加密通道把「線上留言板」開放到網際網路（只開放留言板頁，管理功能不會被看到）。快速通道免帳號，但每次開程式網址會變（已發出去的舊連結會失效）；要長期使用建議改用「Google 雲端」。'));
      const mode = BF.sel([['quick', '快速通道（免帳號，網址每次不同）'], ['token', '固定網址（Cloudflare 具名通道）']], n.tunnel.mode === 'token' ? 'token' : 'quick', { style: { width: '320px' } });
      const tok = BF.inp(S.cfg.tunnel_token || '', { placeholder: '通道權杖' }), url = BF.inp(S.cfg.tunnel_url || '', { placeholder: 'https://board.你的網域.com' });
      const tokBox = h('div', { class: 'grid2' }, BF.field('通道權杖', tok), BF.field('公開網址', url));
      const sync = () => tokBox.classList.toggle('hidden', mode.value !== 'token');
      mode.onchange = sync; sync();
      if (n.tunnel.running) {
        body.append(h('div', { class: 'row' }, h('span', { class: 'badge ok' }, '🟢 外出連線中'), h('code', {}, n.tunnel.board), sys2 ? h('button', { class: 'btn', onclick: async () => { n = await BF.api('tunnel_stop').catch(BF.err) || n; draw(); } }, '停止') : null));
      } else if (sys2) {
        body.append(h('div', { class: 'row' }, mode, h('button', { class: 'btn primary', onclick: async () => { const b = BF.busy('啟動外出連線（第一次會下載 Cloudflare 官方程式，約 1 分鐘）…'); try { n = await BF.api('tunnel_start', { mode: mode.value, token: tok.value, url: url.value }); BF.toast('外出連線已啟動', 'ok'); } catch (e) { BF.err(e); } b.close(); draw(); } }, '啟動外出連線')), tokBox,
          n.tunnel.error ? h('p', { class: 'bad' }, n.tunnel.error) : null);
      }
    };
    draw();
    await BF.dialog({ title: '📱 同一個網路與外出連線', width: '860px', body, buttons: [{ label: '關閉', value: null }] });
  };

  // ---------------------------------------------------------------- 發文偏好
  async function prefDialog() {
    const c = S.cfg;
    const on = BF.inp(c.owner_name), lt = BF.inp(c.link_text), iv = BF.inp(c.default_interval, { type: 'number', min: 0 });
    const [nl, nc] = BF.chk('有新留言時跳通知、響提示音', c.notify_comment);
    await BF.dialog({ title: '✍ 發文偏好', width: '600px', body: h('div', {}, BF.field('版主稱呼（線上留言板回覆時顯示）', on), BF.field('FB 貼文中連結前面的文字', lt, '例：👉 看完整內容、圖片影片和留言：'),
      BF.field('發送批次預設間隔（分鐘）', iv), nl),
    buttons: [{ label: '取消', value: null }, { label: '儲存', primary: true, onClick: async () => { S.cfg = await BF.api('cfg', { owner_name: on.value.trim() || '版主', link_text: lt.value, default_interval: iv.value, notify_comment: nc.checked ? 1 : 0 }); BF.toast('已儲存', 'ok'); } }] });
  }

  // ---------------------------------------------------------------- 範例
  St.loadDemo = async function () {
    if (!(await BF.confirm('載入虛擬測試範例：你的 4 個 FB 社團（長照學園、社區人文資訊團隊、樹林慈濟人、慈園第八屆同學會）、3 個示範留言板、14 天的瀏覽與留言紀錄。舊的範例會先清除；你自己建立的資料不受影響。', '載入範例'))) return;
    const b = BF.busy('載入範例中…');
    try { const r = await BF.api('demo_load', { history: true }); b.close(); BF.toast('已載入：' + r.groups + ' 個社團、' + r.boards + ' 個留言板', 'ok'); BF.refreshLive(); BF.go('stats'); } catch (e) { b.close(); BF.err(e); }
  };
  async function clearDemo() {
    if (!(await BF.confirm('清除所有虛擬範例（範例留言板、發送紀錄、統計與留言）？你自己建立的資料不受影響。', '清除', true))) return;
    try { const r = await BF.api('demo_clear'); BF.toast('已清除 ' + r.removed + ' 個範例留言板', 'ok'); BF.refreshLive(); } catch (e) { BF.err(e); }
  }

  // ---------------------------------------------------------------- 使用者
  async function users() {
    let rows;
    try { rows = await BF.get('users'); } catch (e) { return BF.err(e); }
    const tbl = h('table', { class: 'tbl' }, h('tr', {}, ['帳號', '姓名', '角色', '部門', '狀態', '最近登入'].map((x) => h('th', {}, x))),
      rows.map((u) => h('tr', { class: 'click', onclick: () => editUser(u) }, h('td', {}, u.uid), h('td', {}, u.name, u.is_admin ? h('span', { class: 'badge warn' }, '管理員') : null), h('td', {}, u.role), h('td', {}, u.dept), h('td', {}, u.active ? '啟用' : h('span', { class: 'bad' }, '停用')), h('td', { class: 'hint' }, u.last_login))));
    BF.dialog({ title: '👥 使用者與權限', width: '760px', body: tbl, buttons: [{ label: '關閉', value: null }, BF.can('SYS', 2) ? { label: '＋ 新增使用者', primary: true, onClick: async () => { await editUser({ is_new: true, active: 1, perms: {} }); return true; } } : null].filter(Boolean) });
  }
  async function editUser(u) {
    if (!BF.can('SYS', 2)) return;
    const uid = BF.inp(u.uid || '', u.is_new ? {} : { disabled: true }), name = BF.inp(u.name || ''), pw = BF.inp('', { type: 'password', placeholder: u.is_new ? '至少 6 個字' : '不改請留空白' });
    const roles = S.state.roles;
    const role = BF.sel(Object.keys(roles).map((r) => [r, r]), u.role || '小編（全部發文工作）');
    const dept = BF.inp(u.dept || '', { placeholder: '例：行銷部' });
    const [ad, adC] = BF.chk('系統管理員（全部權限）', u.is_admin);
    const [ac, acC] = BF.chk('啟用', u.active);
    const perms = Object.assign({}, u.is_new ? roles[role.value] : u.perms);
    const pbox = h('table', { class: 'tbl' });
    const drawP = () => { pbox.innerHTML = ''; for (const f of S.state.funcs) { const s = BF.sel([[0, '無'], [1, '查詢'], [2, '維護']], perms[f.id] || 0, { style: { width: '90px' }, onchange: (e) => (perms[f.id] = +e.target.value) }); pbox.append(h('tr', {}, h('td', {}, h('b', {}, f.name), h('div', { class: 'hint' }, f.desc)), h('td', {}, s))); } };
    role.onchange = () => { Object.assign(perms, roles[role.value]); drawP(); };
    drawP();
    const btns = [{ label: '取消', value: null }, { label: '儲存', primary: true, onClick: async () => { await BF.api('user_save', { uid: uid.value, name: name.value, pw: pw.value, role: role.value, dept: dept.value, is_admin: adC.checked, active: acC.checked ? 1 : 0, perms, is_new: u.is_new }); BF.toast('已儲存', 'ok'); } }];
    if (!u.is_new) btns.unshift({ label: '刪除', danger: true, onClick: async () => { if (!(await BF.confirm('刪除帳號 ' + u.uid + '？', '刪除', true))) return false; await BF.api('user_delete', { uid: u.uid }); } });
    await BF.dialog({ title: u.is_new ? '新增使用者' : '修改使用者 ' + u.uid, width: '700px', body: h('div', {}, h('div', { class: 'grid3' }, BF.field('帳號', uid), BF.field('姓名', name), BF.field('密碼', pw)),
      h('div', { class: 'grid2' }, BF.field('角色範本（選了會套用權限）', role), BF.field('部門', dept)), ad, ac, pbox), buttons: btns });
  }
  async function audit() {
    let rows;
    try { rows = await BF.get('audit'); } catch (e) { return BF.err(e); }
    BF.dialog({ title: '📜 操作紀錄（最近 300 筆）', width: '820px', body: h('table', { class: 'tbl' }, rows.map((r) => h('tr', {}, h('td', { class: 'hint' }, r.at), h('td', {}, r.uid), h('td', {}, r.action), h('td', {}, r.target), h('td', { class: 'hint' }, (r.detail || '').slice(0, 80))))), buttons: [{ label: '關閉', value: null }] });
  }

  // ---------------------------------------------------------------- 備份、更新、捷徑、關於
  async function backup() {
    const b = BF.busy('備份中…');
    try { const r = await BF.api('backup', {}); b.close(); const ok = await BF.dialog({ title: '備份完成', body: h('div', {}, h('p', {}, '已備份到：'), h('code', {}, r.path), h('p', { class: 'hint' }, '大小 ' + Math.round(r.size / 1024) + ' KB。建議再複製一份到隨身碟或雲端硬碟。')), buttons: [BF.native ? { label: '📂 打開資料夾', value: 'open' } : null, { label: '確定', primary: true, value: true }].filter(Boolean) }); if (ok === 'open') BF.native.reveal(r.path); } catch (e) { b.close(); BF.err(e); }
  }
  async function restore() {
    if (BF.WEB) return restoreWeb();
    const p = await BF.native.pick_file('backup');
    if (!p) return;
    if (!(await BF.confirm('用「' + p + '」還原？目前所有資料會被備份檔的內容取代！', '還原', true))) return;
    const b = BF.busy('還原中…');
    try { await BF.api('restore', { path: p }); BF.toast('還原完成，請重新登入', 'ok'); setTimeout(() => location.reload(), 1200); } catch (e) { BF.err(e); }
    b.close();
  }
  function restoreWeb() {
    const inp = h('input', { type: 'file', accept: '.json,application/json' });
    inp.onchange = async () => {
      const f = inp.files[0];
      if (!f) return;
      if (!(await BF.confirm('用「' + f.name + '」還原？這台裝置目前所有資料會被備份檔的內容取代！', '還原', true))) return;
      const b = BF.busy('還原中…');
      try { await BF.api('restore', { json: await f.text() }); BF.toast('還原完成，請重新登入', 'ok'); setTimeout(() => location.reload(), 1200); } catch (e) { BF.err(e); }
      b.close();
    };
    inp.click();
  }
  St.update = async function () {
    const b = BF.busy('檢查更新…');
    let r;
    try { r = await BF.get('update_check'); } catch (e) { b.close(); return BF.err(e); }
    b.close();
    if (r.none) return BF.dialog({ title: '版本更新', body: h('p', {}, r.msg || '目前已是最新版本（' + S.state.version + '）'), buttons: [{ label: '確定', primary: true }] });
    const go = await BF.dialog({ title: '有新版本 ' + r.version, width: '560px', body: h('div', {}, h('p', {}, '目前版本 ' + S.state.version + '，最新版本 ' + r.version), h('pre', { class: 'notes' }, r.notes || '')),
      buttons: [{ label: '稍後', value: null }, r.page ? { label: BF.LOCAL && S.state.platform === 'ios' ? '前往安裝頁更新' : BF.LOCAL && S.state.platform === 'android' ? '下載新版 APK' : '前往發佈頁', primary: !BF.native, value: 'page' } : null, BF.native && r.name ? { label: '下載並安裝', primary: true, value: 'install' } : null].filter(Boolean) });
    if (go === 'page') BF.native ? BF.native.open_url(r.page) : BF.LOCAL ? BF.api('open_url', { url: r.page }).catch(BF.err) : window.open(r.page);
    if (go === 'install') {
      const bb = BF.busy('下載新版中，完成後程式會自動關閉並安裝…');
      try { await BF.api('update_install', { url: r.url }); } catch (e) { bb.close(); BF.err(e); }
    }
  };
  async function shortcut() { try { await BF.api('shortcut'); BF.toast('已在桌面建立捷徑', 'ok'); } catch (e) { BF.err(e); } }
  St.about = function () {
    BF.dialog({ title: '關於', width: '520px', body: h('div', { class: 'about' }, h('img', { src: 'assets/icon-256.png' }), h('h2', {}, '資料助秘建立FB留言板'), h('p', {}, '版本 ' + S.state.version),
      h('p', {}, '一個留言板發到多個 FB 社團、多個留言板發到同一個社團都可以；線上留言板即時統計瀏覽、按讚與留言，並記錄原先留言日期。'), h('p', { class: 'hint' }, S.state.credit),
      h('p', { class: 'hint' }, '教學語音：IndexTTS-2.5 真人聲音複製（台灣口音）。資料庫：MariaDB（GPL）。外出連線：Cloudflare cloudflared（Apache-2.0）。FB 社團發文為半自動（Meta 已關閉社團發文 API）。')), buttons: [{ label: '確定', primary: true }] });
  };
})();
