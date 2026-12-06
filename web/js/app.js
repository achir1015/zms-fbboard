/* 主程式：啟動、登入、左側功能選單、即時狀態列、使用者選單。 */
(function () {
  const BF = window.BF;
  const { $, $$, h } = BF;
  const S = (BF.S = { state: null, user: null, cfg: {}, view: '', pref: {}, live: {} });
  BF.views = {};            // 各畫面註冊：BF.views.pos = { show(), hide() }

  // ================================================================ 啟動
  BF.boot = async function () {
    if (!BF.key && !BF.LOCAL && location.protocol === 'file:') { $('#splash-msg').textContent = '請從程式開啟'; return; }
    for (let i = 0; i < 240; i++) {
      try {
        const st = await BF.get('state');
        S.state = st;
        $('#credit').textContent = st.credit + '　版本 ' + st.version;
        if (st.error) { $('#splash-msg').textContent = st.error; return; }
        if (st.ready) break;
      } catch (e) { $('#splash-msg').textContent = e.message; }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (S.state.user) { S.user = S.state.user; return enter(false); }
    BF.showLogin();
  };
  function fitZoom() {
    // 筆電螢幕縮放 150%、175% 時畫面裝不下 → 整體縮小；平板／手機不縮
    if (window.innerWidth < 900) { document.documentElement.style.zoom = ''; return; }
    const z = Math.min(1, window.innerWidth / 1280, window.innerHeight / 720);
    document.documentElement.style.zoom = z < 0.98 ? Math.max(0.62, z).toFixed(3) : '';
  }
  window.addEventListener('resize', fitZoom);
  fitZoom();
  BF.screen = (id) => $$('.screen').forEach((s) => s.classList.toggle('show', s.id === id));
  BF.onLoggedOut = () => { if (!S.user) return; BF.setSession(''); S.user = null; stopLive(); BF.showLogin(); };
  BF.can = (f, lvl) => !!S.user && (S.user.is_admin || (S.user.perms[f] || 0) >= (lvl || 1));
  BF.savePref = (p) => { Object.assign(S.pref, p); BF.api('pref', p).catch(() => 0); };
  BF.loadCfg = async () => (S.cfg = await BF.get('cfg'));

  // ================================================================ 登入
  BF.showLogin = async function () {
    BF.screen('login');
    const f = $('#login-form');
    f.innerHTML = '';
    const first = !S.state.has_users;
    if (first && S.state.zone !== 'desk') { $('#login-sub').textContent = '請先在安裝程式的電腦建立系統管理員'; return; }
    $('#login-sub').textContent = first ? '第一次使用：請建立系統管理員帳號' : (S.state.company ? S.state.company + '　請登入' : '請登入');
    const uid = h('input', { class: 'inp', id: 'lg-uid', autocomplete: 'username' });
    const name = h('input', { class: 'inp', id: 'lg-name' });
    const pw = h('input', { class: 'inp', type: 'password', id: 'lg-pw', autocomplete: first ? 'new-password' : 'current-password' });
    const pw2 = h('input', { class: 'inp', type: 'password', id: 'lg-pw2' });
    const go = async () => {
      try {
        let r;
        if (first) {
          if (pw.value !== pw2.value) throw new Error('兩次輸入的密碼不一樣');
          r = await BF.api('setup', { uid: uid.value.trim(), name: name.value.trim() || uid.value.trim(), pw: pw.value });
        } else r = await BF.api('login', { uid: uid.value.trim(), pw: pw.value });
        BF.setSession(r.session);
        S.state = await BF.get('state');
        S.user = S.state.user;
        enter(true);
      } catch (e) { BF.err(e); }
    };
    [uid, name, pw, pw2].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    f.append(h('label', { class: 'fld' }, '帳號', uid));
    if (first) f.append(h('label', { class: 'fld' }, '姓名', name));
    f.append(h('label', { class: 'fld' }, '密碼' + (first ? '（至少 6 個字）' : ''), pw));
    if (first) f.append(h('label', { class: 'fld' }, '再輸入一次密碼', pw2));
    f.append(h('button', { class: 'btn primary', id: 'lg-go', onclick: go }, first ? '建立並開始使用' : '登入'));
    try { const lu = await BF.get('last_user'); if (lu.uid && !first) { uid.value = lu.uid; pw.focus(); } else uid.focus(); } catch (e) { uid.focus(); }
  };

  async function enter(fromLogin) {
    try { S.pref = await BF.get('pref'); } catch (e) { S.pref = {}; }
    try { await BF.loadCfg(); } catch (e) { BF.err(e); }
    $$('.uname').forEach((e) => (e.textContent = S.user.name));
    $('#tb-sub').textContent = '資料助秘・' + S.user.name;
    BF.screen('main');
    document.body.classList.toggle('standalone', !!BF.view);
    $$('#nav button').forEach((b) => {
      const f = b.dataset.f;
      b.classList.toggle('hidden', f !== '*' && !BF.can(f, 1));
      b.onclick = () => BF.go(b.dataset.v);
    });
    let first = BF.view || S.pref.lastView || 'stats';
    const btn = $('#nav button[data-v="' + first + '"]');
    if (!btn || btn.classList.contains('hidden')) first = $$('#nav button:not(.hidden)')[0].dataset.v;
    BF.go(first);
    startLive();
    if (fromLogin && !BF.view) BF.Guide && BF.Guide.autoStart();
  }

  BF.go = function (v) {
    if (S.view && BF.views[S.view] && BF.views[S.view].hide) BF.views[S.view].hide();
    S.view = v;
    $$('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === v));
    $$('.view').forEach((s) => s.classList.toggle('show', s.id === 'v-' + v));
    if (!BF.view) BF.savePref({ lastView: v });
    const m = BF.views[v];
    if (m) Promise.resolve(m.show()).catch(BF.err);
  };

  // ================================================================ 即時狀態（每 3 秒）
  let liveT = null;
  function stopLive() { clearInterval(liveT); liveT = null; }
  function startLive() { stopLive(); tickLive(); liveT = setInterval(tickLive, 3000); }
  async function tickLive() {
    $('#clock').textContent = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (!S.user) return;
    let L;
    try { L = await BF.get('live'); } catch (e) { $('#live').innerHTML = '<span class="badge bad">⚠ 連線中斷</span>'; return; }
    const old = S.live;
    S.live = L;
    const box = $('#live');
    box.innerHTML = '';
    const chip = (cls, txt, v, title) => h('button', { class: 'chip ' + cls, title, onclick: () => BF.go(v) }, txt);
    box.append(chip('', '👁 今日瀏覽 ' + L.views_today, 'stats', '線上留言板今天被看了幾次'));
    if (L.unread) box.append(chip('bad blink', '💬 新留言 ' + L.unread, 'comments', '還沒讀的留言，點一下去回覆'));
    if (L.due) box.append(chip('warn blink', '🚀 該發送了 ' + L.due, 'send', '已到預定時間、還沒發的貼文'));
    else if (L.waiting) box.append(chip('info', '🚀 待發送 ' + L.waiting, 'send', '發送中心還沒發完的貼文'));
    if (L.sync_error) box.append(h('button', { class: 'chip bad', title: L.sync_error, onclick: () => BF.toast('雲端同步失敗：' + L.sync_error, 'err') }, '⚠ 同步失敗'));
    if (old && old.unread !== undefined && L.unread > old.unread && S.cfg.notify_comment) { BF.chime('new'); BF.toast('有 ' + (L.unread - old.unread) + ' 則新留言', 'ok'); }
    const vb = $('#visit-badge');
    vb.classList.toggle('hidden', !L.visit.running);
    vb.textContent = '🎭 虛擬訪客模擬中 已來 ' + L.visit.count + ' 位（剩 ' + Math.ceil(L.visit.left / 60) + ' 分）';
    BF.emit('live', L);
    if (old && L.seq !== old.seq) BF.emit('changed', L);
  }
  BF.refreshLive = tickLive;
  $('#visit-badge').addEventListener('click', async () => { if (await BF.confirm('要停止虛擬訪客模擬嗎？', '停止')) { await BF.api('visit_stop').catch(BF.err); tickLive(); } });

  // ================================================================ 使用者選單
  $('#btn-user').addEventListener('click', (e) => {
    const items = [['🔊 語音動態教學', () => BF.Guide.menu()], ['🔑 變更密碼', changePw]];
    if (!BF.native) items.push(null, ['⛶ 全螢幕', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => 0)]);
    items.push(null, ['ℹ 關於', () => BF.Settings.about()], ['🚪 登出', logout]);
    BF.menu(e.currentTarget, items);
  });
  $('#btn-guide').addEventListener('click', () => BF.Guide.menu());
  async function changePw() {
    const o = h('input', { class: 'inp', type: 'password' }), n = h('input', { class: 'inp', type: 'password' }), n2 = h('input', { class: 'inp', type: 'password' });
    await BF.dialog({ title: '變更密碼', body: h('div', {}, BF.field('舊密碼', o), BF.field('新密碼（至少 6 個字）', n), BF.field('再輸入一次', n2)),
      buttons: [{ label: '取消', value: null }, { label: '變更', primary: true, onClick: async () => { if (n.value !== n2.value) throw new Error('兩次新密碼不一樣'); await BF.api('password', { old: o.value, new: n.value }); BF.toast('密碼已變更', 'ok'); } }] });
  }
  async function logout() {
    if (BF.Guide) BF.Guide.stop();
    if (S.view && BF.views[S.view] && BF.views[S.view].hide) BF.views[S.view].hide();
    await BF.api('logout').catch(() => 0);
    BF.setSession(''); S.user = null; stopLive();
    S.state = await BF.get('state');
    BF.showLogin();
  }

  // 頁面離開：停止輪詢與聲音
  window.addEventListener('pagehide', () => { stopLive(); if (BF.Guide) BF.Guide.stop(); });
})();
