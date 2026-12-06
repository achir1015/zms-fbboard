/* 即時統計：線上留言板的瀏覽、按讚、留言（從雲端同步，本機雲端約 5 秒、Google 雲端約 30 秒更新一次），
 * 各社團成效比較、每日趨勢、每小時熱度、最新留言；FB 上的心情／留言數可以手動補登。 */
(function () {
  const BF = window.BF;
  const { $, h, S } = BF;
  const st = { board: '', days: 14, data: null, cat: '' };

  BF.views.stats = {
    async show() { await draw(); },
    hide() {},
  };
  BF.on('changed', () => { if (S.view === 'stats') load().catch(() => 0); });
  BF.statsBoard = (id) => { st.board = String(id || ''); BF.go('stats'); };

  async function draw() {
    const root = $('#v-stats');
    root.innerHTML = '';
    let boards = [];
    try { boards = await BF.get('boards'); } catch (e) { BF.err(e); }
    const sel = BF.sel([['', '全部留言板']].concat(boards.map((b) => [b.id, b.title + (b.demo ? '（範例）' : '')])), st.board, { id: 'st-board', style: { maxWidth: '360px' } });
    sel.onchange = () => { st.board = sel.value; load(); };
    const seg = h('div', { class: 'seg', id: 'st-days' }, [[7, '7 天'], [14, '14 天'], [30, '30 天']].map(([d, t]) => h('button', { class: st.days === d ? 'on' : '', onclick: (e) => { st.days = d; [...seg.children].forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); load(); } }, t)));
    const syncInfo = h('span', { class: 'hint', id: 'st-sync' });
    root.append(h('div', { class: 'toolbar' }, h('b', { style: { fontSize: '18px' } }, '📊 即時統計'), sel, seg,
      h('button', { class: 'btn', onclick: syncNow }, '🔄 立即同步'), syncInfo, h('div', { class: 'spacer' }),
      h('button', { class: 'btn info', id: 'st-visit', onclick: visitDialog }, '🎭 虛擬訪客模擬'),
      BF.can('STAT', 2) ? h('button', { class: 'btn', onclick: exportCsv }, '⬇ 匯出 CSV') : null),
      h('div', { class: 'scroll', id: 'st-body' }, h('div', { class: 'empty' }, '讀取中…')));
    await load();
  }

  async function load() {
    const q = { days: st.days };
    if (st.board) q.board = st.board;
    const d = await BF.get('stats', q);
    st.data = d;
    const body = $('#st-body');
    if (!body) return;
    const y = body.scrollTop;
    body.innerHTML = '';
    const k = d.kpi;
    const kpi = (t, v, s, cls) => h('div', { class: 'card kpi ' + (cls || '') }, h('div', { class: 'kt' }, t), h('div', { class: 'kv' }, v), s ? h('div', { class: 'ks' }, s) : null);
    body.append(h('div', { class: 'kpis', id: 'st-kpis' },
      kpi('👁 線上瀏覽', BF.num(k.views), '今天 ' + k.views_today + '・不重複訪客 ' + k.visitors),
      kpi('👍 線上按讚', BF.num(k.likes), '分享 ' + k.shares + ' 次'),
      kpi('💬 線上留言', BF.num(k.comments), '今天 ' + k.comments_today + (k.unread ? '・未讀 ' + k.unread : ''), k.unread ? 'warnc' : ''),
      kpi('🚀 已發佈貼文', BF.num(k.posted), k.waiting ? '還有 ' + k.waiting + ' 則待發送' : '全部發完了'),
      kpi('📘 FB 上的互動', BF.num(k.fb_likes + k.fb_comments + k.fb_shares), '心情 ' + k.fb_likes + '・留言 ' + k.fb_comments + '・分享 ' + k.fb_shares + '（手動補登）')));
    if (!k.posted && !k.views) body.append(h('div', { class: 'card empty' }, '還沒有統計資料。', h('br'), '先到「留言板」建立內容、「發送中心」發到社團；或到「系統設定 → 虛擬測試範例」載入範例看看效果。'));
    const grid = h('div', { class: 'st-grid' });
    grid.append(h('div', { class: 'card', id: 'st-daily' }, h('h3', {}, '每日趨勢（藍＝瀏覽、綠＝按讚、紅點＝留言）'), dailyChart(d.daily)));
    grid.append(h('div', { class: 'card', id: 'st-hours' }, h('h3', {}, '哪個時段最多人看？（發文挑這個時間）'), hourChart(d.hours)));
    body.append(grid);
    // 分類統計（一個留言板有多個分類時，每個分類都算一次）
    if (d.by_cat && d.by_cat.length) {
      const maxC = Math.max(1, ...d.by_cat.map((c) => c.views));
      const ct = h('table', { class: 'tbl' }, h('tr', {}, ['分類', '留言板', '已發社團', '線上瀏覽', '按讚', '留言', '未讀', 'FB 互動'].map((x) => h('th', {}, x))));
      d.by_cat.forEach((c) => ct.append(h('tr', { class: 'click' + (st.cat === c.name ? ' on' : ''), title: '點一下：下面「各留言板」只看這個分類', onclick: () => { st.cat = st.cat === c.name ? '' : c.name; load(); } },
        h('td', {}, h('span', { class: 'cat-tag', style: { '--c': c.color } }, c.name)), h('td', { class: 'r' }, c.boards), h('td', { class: 'r' }, c.posted),
        h('td', {}, h('div', {}, BF.num(c.views)), h('div', { class: 'rbar' }, h('i', { style: { width: (c.views * 100 / maxC) + '%', background: c.color } }))),
        h('td', { class: 'r' }, c.likes), h('td', { class: 'r' }, c.comments), h('td', { class: 'r' }, c.unread ? h('span', { class: 'badge bad' }, c.unread) : ''), h('td', { class: 'r' }, c.fb))));
      body.append(h('div', { class: 'card', id: 'st-cats' }, h('h3', {}, '🏷 分類統計（哪一類內容反應最好）'), ct,
        h('p', { class: 'hint' }, '一個留言板屬於多個分類時，每個分類都會算到；點一下分類，下面的「各留言板」就只列這個分類。')));
    }
    // 各社團成效
    const maxV = Math.max(1, ...d.by_group.map((g) => g.views));
    const gt = h('table', { class: 'tbl' }, h('tr', {}, ['社團', '發佈', '線上瀏覽', '按讚', '留言', '觸及率', 'FB 心情／留言', '最近發佈'].map((x) => h('th', {}, x))));
    d.by_group.forEach((g) => gt.append(h('tr', {}, h('td', {}, h('i', { class: 'dot', style: { background: g.color } }), h('b', {}, g.name)), h('td', { class: 'r' }, g.posts),
      h('td', {}, h('div', {}, BF.num(g.views)), h('div', { class: 'rbar' }, h('i', { style: { width: (g.views * 100 / maxV) + '%', background: g.color } }))),
      h('td', { class: 'r' }, g.likes), h('td', { class: 'r' }, g.comments), h('td', { class: 'r', title: '線上瀏覽 ÷ 社團人數' }, g.rate === null ? '—' : g.rate + '%'),
      h('td', { class: 'r' }, g.fb_likes + '／' + g.fb_comments), h('td', {}, g.last_posted))));
    body.append(h('div', { class: 'card', id: 'st-groups' }, h('h3', {}, '👥 各社團成效（哪個社團反應最好）'), d.by_group.length ? gt : h('p', { class: 'hint' }, '還沒有發佈到社團的貼文')));
    // 各留言板 或 這個留言板的每一則發送
    const tagsOf = (b) => String(b.tag || '').split(',').map((t) => t.trim()).filter(Boolean);
    const boardsShown = d.by_board.filter((b) => !st.cat || (st.cat === '（未分類）' ? !tagsOf(b).length : tagsOf(b).includes(st.cat)));
    if (d.by_board.length) {
      const bt = h('table', { class: 'tbl' }, h('tr', {}, ['留言板', '狀態', '已發社團', '瀏覽', '按讚', '留言', '未讀'].map((x) => h('th', {}, x))));
      boardsShown.forEach((b) => bt.append(h('tr', { class: 'click', onclick: () => { st.board = String(b.id); $('#st-board').value = st.board; load(); } },
        h('td', {}, h('b', {}, b.title)), h('td', {}, BF.boardStatus(b.status)), h('td', { class: 'r' }, b.posted), h('td', { class: 'r' }, b.views), h('td', { class: 'r' }, b.likes), h('td', { class: 'r' }, b.comments),
        h('td', { class: 'r' }, b.unread ? h('span', { class: 'badge bad' }, b.unread) : ''))));
      body.append(h('div', { class: 'card', id: 'st-boards' }, h('h3', {}, '📝 各留言板（點一下看細節）' + (st.cat ? '：只看「' + st.cat + '」' : ''),
        st.cat ? h('button', { class: 'btn sm', style: { marginLeft: '8px' }, onclick: () => { st.cat = ''; load(); } }, '看全部') : null), bt));
    }
    if (d.posts.length) {
      const pt = h('table', { class: 'tbl' }, h('tr', {}, ['社團', '原先發佈日期', '線上瀏覽', '線上留言', 'FB 心情', 'FB 留言', 'FB 分享', ''].map((x) => h('th', {}, x))));
      d.posts.forEach((p) => pt.append(h('tr', {}, h('td', {}, h('i', { class: 'dot', style: { background: p.color } }), p.grp), h('td', {}, p.posted_at), h('td', { class: 'r' }, p.views), h('td', { class: 'r' }, p.comments),
        h('td', { class: 'r' }, p.fb_likes), h('td', { class: 'r' }, p.fb_comments), h('td', { class: 'r' }, p.fb_shares),
        h('td', {}, p.fb_url ? h('button', { class: 'btn sm', onclick: () => BF.openUrl(p.fb_url) }, '開 FB 貼文') : null, BF.can('STAT', 2) ? h('button', { class: 'btn sm', onclick: () => BF.fbCounts(p, load) }, '✎ 補登 FB 數字') : null))));
      body.append(h('div', { class: 'card' }, h('h3', {}, '🚀 這個留言板發到哪些社團'), pt));
    }
    // 最新留言
    body.append(h('div', { class: 'card', id: 'st-latest' }, h('div', { class: 'row' }, h('h3', { style: { margin: 0 } }, '💬 最新留言'), h('div', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: () => BF.go('comments') }, '全部留言與回覆 ▶')),
      d.latest.length ? d.latest.map((c) => BF.commentRow(c, true)) : h('p', { class: 'hint' }, '還沒有留言')));
    body.scrollTop = y;
    const si = $('#st-sync');
    if (si) si.textContent = d.last_sync ? '上次同步 ' + d.last_sync.slice(11) + '（' + (S.cfg.cloud_mode === 'gas' ? 'Google 雲端' : '本機雲端') + '）' : '';
  }

  function dailyChart(rows) {
    const W = 640, H = 200, pl = 34, pb = 24, n = rows.length;
    const max = Math.max(4, ...rows.map((r) => r.views));
    const bw = (W - pl - 6) / n;
    const yv = (v) => H - pb - (v / max) * (H - pb - 10);
    let s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">';
    for (let i = 0; i <= 4; i++) { const v = Math.round(max * i / 4), yy = yv(v); s += '<line x1="' + pl + '" x2="' + W + '" y1="' + yy + '" y2="' + yy + '" stroke="#e4e8ef"/><text x="' + (pl - 4) + '" y="' + (yy + 4) + '" font-size="10" text-anchor="end" fill="#65676b">' + v + '</text>'; }
    rows.forEach((r, i) => {
      const x = pl + i * bw;
      s += '<rect x="' + (x + bw * 0.15) + '" y="' + yv(r.views) + '" width="' + bw * 0.7 + '" height="' + (H - pb - yv(r.views)) + '" rx="3" fill="#1877f2"><title>' + r.day + ' 瀏覽 ' + r.views + '、按讚 ' + r.likes + '、留言 ' + r.comments + '</title></rect>';
      if (r.likes > 0) s += '<rect x="' + (x + bw * 0.3) + '" y="' + yv(r.likes) + '" width="' + bw * 0.4 + '" height="' + (H - pb - yv(r.likes)) + '" rx="2" fill="#40c057"/>';
      if (r.comments) s += '<circle cx="' + (x + bw / 2) + '" cy="' + (yv(r.views) - 9) + '" r="' + Math.min(9, 3 + r.comments) + '" fill="#e03131"><title>留言 ' + r.comments + '</title></circle>';
      if (n <= 14 || i % 3 === 0) s += '<text x="' + (x + bw / 2) + '" y="' + (H - 7) + '" font-size="10" text-anchor="middle" fill="#65676b">' + r.day + '</text>';
    });
    return h('div', { html: s + '</svg>' });
  }
  function hourChart(hours) {
    const W = 640, H = 200, pb = 24, max = Math.max(1, ...hours);
    const bw = (W - 10) / 24;
    const best = hours.indexOf(Math.max(...hours));
    let s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">';
    hours.forEach((v, i) => {
      const hh = (v / max) * (H - pb - 16);
      s += '<rect x="' + (5 + i * bw + 2) + '" y="' + (H - pb - hh) + '" width="' + (bw - 4) + '" height="' + hh + '" rx="3" fill="' + (i === best && v ? '#f08c00' : '#9ec5fe') + '"><title>' + i + ' 點：' + v + ' 次瀏覽</title></rect>';
      if (i % 3 === 0) s += '<text x="' + (5 + i * bw + bw / 2) + '" y="' + (H - 7) + '" font-size="10" text-anchor="middle" fill="#65676b">' + i + '時</text>';
    });
    if (hours[best]) s += '<text x="' + (W - 8) + '" y="14" font-size="12" text-anchor="end" fill="#c25e00">最熱門：' + best + ' 點～' + (best + 1) + ' 點</text>';
    return h('div', { html: s + '</svg>' });
  }

  async function syncNow() {
    try { const r = await BF.api('sync_now'); BF.toast('同步完成：新的瀏覽／按讚 ' + r.events + '、新留言 ' + r.comments, 'ok'); await load(); BF.refreshLive(); } catch (e) { BF.err(e); }
  }
  function exportCsv() {
    const q = new URLSearchParams({ k: BF.key, s: BF.sid });
    if (st.board) q.set('board', st.board);
    if (BF.LOCAL) return BF.LOCAL.exportCsv(st.board);
    const a = h('a', { href: '/api/export?' + q, download: 'FB留言板統計.csv' });
    document.body.append(a); a.click(); a.remove();
  }
  async function visitDialog() {
    const L = S.live || {};
    if (L.visit && L.visit.running) { await BF.api('visit_stop'); BF.refreshLive(); return BF.toast('已停止虛擬訪客模擬', 'ok'); }
    const iv = BF.inp(4, { type: 'number', min: 2 }), mn = BF.inp(5, { type: 'number', min: 1 });
    await BF.dialog({ title: '🎭 虛擬訪客模擬', width: '520px', body: h('div', {},
      h('p', {}, '模擬社團成員點進「範例留言板」：每隔幾秒來一位訪客，會瀏覽、有時按讚、偶爾留言。可以看「即時統計」數字跳動、「留言回覆」收到新留言，練習回覆。'),
      h('p', { class: 'hint' }, '只會動到虛擬範例資料，不會碰到你真正的留言板。'),
      h('div', { class: 'grid2' }, BF.field('每幾秒來一位', iv), BF.field('模擬幾分鐘', mn))),
    buttons: [{ label: '取消', value: null }, { label: '開始模擬', primary: true, onClick: async () => { await BF.api('visit_start', { interval: +iv.value, minutes: +mn.value }); BF.refreshLive(); BF.toast('開始模擬，看看數字跳動吧！', 'ok'); } }] });
  }

  // 補登 FB 上的數字（Meta 已不開放程式讀取社團貼文，所以手動補）
  BF.fbCounts = async function (p, after) {
    const l = BF.inp(p.fb_likes, { type: 'number', min: 0 }), c = BF.inp(p.fb_comments, { type: 'number', min: 0 }), s = BF.inp(p.fb_shares, { type: 'number', min: 0 });
    const u = BF.inp(p.fb_url || '', { placeholder: 'https://www.facebook.com/groups/…/posts/…' });
    await BF.dialog({ title: '✎ 補登 FB 上的數字：' + p.grp, width: '560px', body: h('div', {},
      h('p', { class: 'hint' }, 'FB 已不開放程式讀取社團貼文的心情與留言數，請打開 FB 貼文看一下，把數字填進來（線上留言板的數字是自動的）。'),
      BF.field('FB 貼文網址', u), h('div', { class: 'grid3' }, BF.field('心情（讚）', l), BF.field('留言', c), BF.field('分享', s))),
    buttons: [p.fb_url ? { label: '開 FB 貼文', onClick: () => { BF.openUrl(u.value); return false; } } : null, { label: '取消', value: null }, { label: '儲存', primary: true, onClick: async () => { await BF.api('post_edit', { id: p.id, fb_likes: l.value, fb_comments: c.value, fb_shares: s.value, fb_url: u.value }); BF.toast('已儲存', 'ok'); if (after) after(); } }].filter(Boolean) });
  };
  BF.boardStatus = (s) => h('span', { class: 'badge ' + ({ draft: 'warn', ready: 'ok', closed: '' }[s] || '') }, { draft: '草稿', ready: '可發送', closed: '已結束' }[s] || s);
})();
