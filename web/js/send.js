/* 發送中心：建立「留言板 × 社團」發送批次（一對一、一對多、多對一、多對多），再用「半自動發送助手」一則一則發：
 * 程式複製文字 → 用你已登入 FB 的瀏覽器打開社團 → 你在 FB 貼上、加圖片、按發佈 → 回來按「已發佈」。
 * （Meta 已在 2024 年關閉社團發文 API，任何程式都不能替你自動貼文；半自動也比較不會被 FB 判定為機器人。） */
(function () {
  const BF = window.BF;
  const { $, h, S } = BF;
  const st = { batch: null, status: 'waiting' };

  BF.views.send = { async show() { await draw(); }, hide() { stopTimer(); } };

  async function draw() {
    const root = $('#v-send');
    root.innerHTML = '';
    const [batches, posts] = await Promise.all([BF.get('batches'), BF.get('posts', Object.assign({ status: st.status }, st.batch ? { batch: st.batch } : {}))]);
    const can = BF.can('SEND', 2);
    const waiting = posts.filter((p) => p.status === 'queued' || p.status === 'opened');
    root.append(h('div', { class: 'toolbar', id: 'sd-bar' }, h('b', { style: { fontSize: '18px' } }, '🚀 發送中心'),
      h('div', { class: 'seg', id: 'sd-seg' }, [['waiting', '待發送'], ['posted', '已發佈'], ['skipped', '略過'], ['', '全部']].map(([v, t]) => h('button', { class: st.status === v ? 'on' : '', onclick: () => { st.status = v; draw(); } }, t))),
      h('div', { class: 'spacer' }),
      can ? h('button', { class: 'btn primary', id: 'sd-new', onclick: () => BF.newBatch({}) }, '＋ 建立發送批次') : null,
      can && waiting.length ? h('button', { class: 'btn ok big', id: 'sd-start', onclick: () => helper(waiting[0].id) }, '▶ 開始半自動發送（' + waiting.length + ' 則）') : null));
    const left = h('div', { class: 'card sd-batches', id: 'sd-batches' }, h('h3', {}, '發送批次'),
      h('div', { class: 'bt-item' + (!st.batch ? ' on' : ''), onclick: () => { st.batch = null; draw(); } }, h('b', {}, '全部批次')),
      batches.map((b) => h('div', { class: 'bt-item' + (st.batch === b.id ? ' on' : ''), onclick: () => { st.batch = b.id; draw(); } },
        h('div', { class: 'row' }, h('span', { class: 'badge info' }, b.mode), h('b', {}, b.name)),
        h('div', { class: 'hint' }, b.start_at + '・每則隔 ' + b.interval_min + ' 分'),
        h('div', { class: 'rbar' }, h('i', { style: { width: (b.total ? b.posted * 100 / b.total : 0) + '%', background: 'var(--ok)' } })),
        h('div', { class: 'hint' }, '已發 ' + b.posted + '／' + b.total + (b.waiting ? '・待發 ' + b.waiting : '') + (b.skipped ? '・略過 ' + b.skipped : ''),
          can ? h('button', { class: 'btn sm', style: { float: 'right' }, onclick: (e) => { e.stopPropagation(); delBatch(b); } }, '🗑') : null))));
    const tbl = h('table', { class: 'tbl', id: 'sd-posts' }, h('tr', {}, ['#', '留言板', '→ 社團', '預定時間', '狀態', '原先發佈日期', '瀏覽', '留言', ''].map((x) => h('th', {}, x))));
    posts.forEach((p) => tbl.append(h('tr', {}, h('td', {}, p.seq), h('td', {}, h('b', {}, p.board)), h('td', {}, h('i', { class: 'dot', style: { background: p.color } }), p.grp),
      h('td', {}, p.due_at), h('td', {}, h('span', { class: 'badge ' + ({ queued: 'warn', opened: 'info', posted: 'ok', skipped: '' }[p.status]) }, p.status_name)),
      h('td', {}, p.posted_at), h('td', { class: 'r' }, p.views), h('td', { class: 'r' }, p.comments),
      h('td', { style: { whiteSpace: 'nowrap' } },
        can && (p.status === 'queued' || p.status === 'opened') ? h('button', { class: 'btn sm ok', onclick: () => helper(p.id) }, '▶ 發這則') : null,
        p.fb_url ? h('button', { class: 'btn sm', onclick: () => BF.openUrl(p.fb_url) }, 'FB 貼文') : null,
        can ? h('button', { class: 'btn sm', onclick: (e) => more(p, e.currentTarget) }, '⋯') : null))));
    root.append(h('div', { class: 'sd-wrap' }, left, h('div', { class: 'scroll' }, posts.length ? tbl : h('div', { class: 'empty' }, st.status === 'waiting' ? '沒有待發送的貼文。按「建立發送批次」選好留言板與社團。' : '沒有資料'))));
  }
  function more(p, anchor) {
    BF.menu(anchor, [
      ['✎ 補登 FB 網址與數字', () => BF.fbCounts(p, draw)],
      p.status !== 'posted' ? ['✅ 直接標記為已發佈', async () => { await BF.api('post_done', { id: p.id }); draw(); }] : false,
      p.status === 'skipped' || p.status === 'opened' ? ['↺ 改回待發送', async () => { await BF.api('post_reset', { id: p.id }); draw(); }] : false,
      p.status === 'queued' ? ['⏭ 略過這則', async () => { await BF.api('post_skip', { id: p.id }); draw(); }] : false,
      null,
      ['🗑 刪除這則', async () => { if (await BF.confirm('刪除這則發送紀錄？', '刪除', true)) { try { await BF.api('post_delete', { id: p.id }); draw(); } catch (e) { BF.err(e); } } }],
    ].filter((x) => x !== false));
  }
  async function delBatch(b) {
    if (!(await BF.confirm('刪除批次「' + b.name + '」？已發佈的會保留（統計不受影響），只刪掉還沒發的。', '刪除', true))) return;
    try { await BF.api('batch_delete', { id: b.id }); if (st.batch === b.id) st.batch = null; draw(); } catch (e) { BF.err(e); }
  }

  // ================================================================ 建立發送批次
  BF.newBatch = async function (pre) {
    BF.go('send');
    const [boards, groups] = await Promise.all([BF.get('boards'), BF.get('groups')]);
    const pb = new Set(pre.boards || []), pg = new Set(pre.groups || []);
    const chkList = (items, set, label) => h('div', { class: 'pick-list' }, items.map((x) => {
      const c = h('input', { type: 'checkbox' }); c.checked = set.has(x.id);
      c.onchange = () => { c.checked ? set.add(x.id) : set.delete(x.id); plan(); };
      return h('label', { class: 'pick' }, c, label(x));
    }));
    const bl = chkList(boards.filter((b) => b.status !== 'closed'), pb, (b) => h('span', {}, BF.boardStatus(b.status), ' ', b.title));
    const gl = chkList(groups.filter((g) => g.active), pg, (g) => h('span', {}, h('i', { class: 'dot', style: { background: g.color } }), g.name, g.members ? h('small', { class: 'hint' }, ' ' + BF.num(g.members) + ' 人') : null));
    const name = BF.inp('', { placeholder: '空白＝自動命名' });
    const iv = BF.inp(S.cfg.default_interval || 3, { type: 'number', min: 0 });
    const now = new Date(); now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    const start = BF.inp(now.toISOString().slice(0, 16), { type: 'datetime-local' });
    const order = BF.sel([['group', '同一個社團的排在一起'], ['mix', '交錯（同社團不連續，建議多對多用）'], ['board', '同一個留言板的排在一起']], 'mix');
    const info = h('div', { class: 'plan', id: 'nb-plan' });
    let pt = null;
    function plan() { clearTimeout(pt); pt = setTimeout(async () => {
      info.innerHTML = '';
      if (!pb.size || !pg.size) { info.append(h('p', { class: 'hint' }, '勾選至少一個留言板和一個社團。')); return; }
      try {
        const r = await BF.api('plan_batch', { board_ids: [...pb], group_ids: [...pg] });
        const names = { '1:1': '一個留言板 → 一個社團', '1:N': '一個留言板 → 多個社團', 'N:1': '多個留言板 → 一個社團', 'N:M': '多個留言板 → 多個社團' };
        info.append(h('div', { class: 'row' }, h('span', { class: 'badge info big' }, r.mode), h('b', {}, names[r.mode] || r.mode), h('span', {}, '共 ' + r.pairs.length + ' 則貼文')));
        const mins = (r.pairs.length - 1) * (+iv.value || 0);
        info.append(h('p', { class: 'hint' }, '依每則間隔 ' + iv.value + ' 分鐘，全部發完約需 ' + mins + ' 分鐘。'));
        if (r.warns.length) info.append(h('ul', { class: 'warns' }, r.warns.map((w) => h('li', {}, '⚠ ' + w))));
      } catch (e) { info.append(h('p', { class: 'bad' }, e.message)); }
    }, 200); }
    iv.oninput = plan;
    plan();
    const r = await BF.dialog({ title: '🚀 建立發送批次', width: '900px', cls: 'nb-dlg', body: h('div', {},
      h('div', { class: 'grid2' }, h('div', {}, h('h4', {}, '① 選留言板（可多選）'), bl), h('div', {}, h('h4', {}, '② 選 FB 社團（可多選）'), gl)),
      h('div', { class: 'grid3' }, BF.field('每則間隔（分鐘）', iv, 'FB 對短時間大量發同樣內容很敏感，建議 3～10 分鐘'), BF.field('開始時間', start), BF.field('發送順序', order)),
      BF.field('批次名稱', name), info),
    buttons: [{ label: '取消', value: null }, { label: '建立批次', primary: true, onClick: async () => {
      if (!pb.size || !pg.size) { BF.toast('請至少選一個留言板和一個社團', 'err'); return false; }
      return BF.api('batch_create', { board_ids: [...pb], group_ids: [...pg], interval: iv.value, start_at: start.value, order: order.value, name: name.value });
    } }] });
    if (r) {
      st.batch = r.id; st.status = 'waiting';
      BF.toast('已建立 ' + r.count + ' 則（' + r.mode + '）', 'ok');
      await draw();
      BF.refreshLive();
      if (await BF.confirm('批次建立好了，要現在開始半自動發送第一則嗎？', '▶ 開始發送')) { const ps = await BF.get('posts', { batch: r.id, status: 'waiting' }); if (ps.length) helper(ps[0].id); }
    }
  };

  // ================================================================ 半自動發送助手
  let timer = null;
  function stopTimer() { clearInterval(timer); timer = null; }

  async function helper(pid) {
    stopTimer();
    const bb = BF.busy('準備中：上傳線上留言板…');
    let d;
    try { d = await BF.api('post_open', { id: pid }); } catch (e) { bb.close(); return BF.err(e); } finally { bb.close(); }
    const fbUrl = BF.inp('', { placeholder: '（可以不填）https://www.facebook.com/groups/…/posts/…', id: 'hp-url' });
    const step = (n, title, body) => h('div', { class: 'hp-step' }, h('div', { class: 'hp-n' }, n), h('div', { class: 'hp-b' }, h('b', {}, title), body));
    const textBox = h('pre', { class: 'fb-preview hp-text', id: 'hp-text' }, d.text);
    const copyBtn = h('button', { class: 'btn primary big', id: 'hp-go', onclick: async () => {
      const ok = await BF.copyText(d.text);
      BF.toast(ok ? '已複製文字，到 FB 按 ' + BF.mod + '+V 貼上' : '複製失敗，請手動選取上面的文字複製', ok ? 'ok' : 'err');
      if (d.group_url) BF.openUrl(d.group_url); else BF.toast('這個社團沒有網址，請自己在 FB 打開社團', 'err');
    } }, '📋 複製文字並開啟「' + d.group + '」');
    const media = d.media.length ? h('div', { class: 'row hp-media' }, d.media.map((m) => h('div', { class: 'mchip' },
      m.kind === 'image' ? h('img', { src: BF.mediaUrl(m.url) }) : h('span', { class: 'mi' }, m.kind === 'video' ? '🎬' : '🎵'),
      h('small', {}, m.name),
      m.kind === 'image' ? h('button', { class: 'btn sm', onclick: async () => { try { await BF.copyImage(m.url); BF.toast('已複製圖片，到 FB 發文框按 ' + BF.mod + '+V', 'ok'); } catch (e) { BF.err(new Error('這個瀏覽器不能複製圖片，請改用「顯示檔案」拖進 FB')); } } }, '📋 複製圖片') : null,
      BF.native ? h('button', { class: 'btn sm', onclick: () => BF.native.reveal_media(m.file) }, '📂 顯示檔案') : null))) : h('p', { class: 'hint' }, '這個留言板沒有圖片影音。');
    const body = h('div', { class: 'helper' },
      h('div', { class: 'row' }, h('span', { class: 'badge info' }, d.board), '→', h('b', { style: { fontSize: '18px' } }, d.group)),
      d.cloud_error ? h('p', { class: 'bad' }, '⚠ ' + d.cloud_error) : null,
      d.rules ? h('p', { class: 'warn' }, '📌 社團版規：' + d.rules) : null,
      step('1', '複製文字並打開社團', h('div', {}, textBox, copyBtn, h('p', { class: 'hint' }, '會用你平常的瀏覽器打開社團（請先在瀏覽器登入 FB）。連結：', h('code', {}, d.link)))),
      step('2', '在 FB 社團發文', h('div', {}, h('ol', { class: 'hp-ol' }, h('li', {}, '在社團頁面點「留個言…」（或「寫點什麼…」）'), h('li', {}, '按 ' + BF.mod + '+V 貼上文字'), h('li', {}, '要放圖片：回來按「複製圖片」，再到發文框按 ' + BF.mod + '+V；影片按「顯示檔案」拖進去'), h('li', {}, '確認無誤，按「發佈」')), media)),
      step('3', '回來記錄', h('div', {}, BF.field('FB 貼文網址（發佈後在貼文時間上按右鍵 → 複製連結）', h('div', { class: 'row' }, fbUrl, h('button', { class: 'btn sm', onclick: async () => { try { fbUrl.value = (await BF.pasteText()).trim(); } catch (e) { BF.toast('請直接在框內按 ' + BF.mod + '+V', 'err'); } } }, '📋 貼上'))))),
      d.next ? h('p', { class: 'hint' }, '下一則：' + d.next.group + (d.next.due ? '（預定 ' + d.next.due + '）' : '')) : h('p', { class: 'hint' }, '這是這個批次的最後一則。'));
    const r = await BF.dialog({ title: '🚀 半自動發送助手', width: '860px', cls: 'hp-dlg', body,
      buttons: [{ label: '略過這則', value: 'skip' }, { label: '稍後再發', value: null }, { label: '✅ 已發佈', primary: true, onClick: async () => BF.api('post_done', { id: d.id, fb_url: fbUrl.value }).then((x) => ({ done: x })) }] });
    if (r === 'skip') { const x = await BF.api('post_skip', { id: d.id }); await draw(); BF.refreshLive(); return afterOne(x); }
    if (r && r.done) { BF.toast('已記錄發佈 🎉', 'ok'); await draw(); BF.refreshLive(); return afterOne(r.done); }
    draw();
  }
  async function afterOne(x) {
    if (!x.next_id) { if (x.total) BF.toast('這個批次全部完成：已發佈 ' + x.posted + '／' + x.total, 'ok'); return; }
    let left = (x.interval || 0) * 60;
    if (left <= 0) return helper(x.next_id);
    // 間隔倒數：避免短時間連續發文被 FB 判定為垃圾訊息
    const lbl = h('div', { class: 'countdown', id: 'hp-count' });
    const tick = () => { lbl.textContent = BF.secs(left); if (left-- <= 0) { stopTimer(); close && close('go'); } };
    let close = null;
    timer = setInterval(tick, 1000); tick();
    const r = await BF.dialog({ title: '⏳ 休息一下再發下一則', width: '460px', body: h('div', { style: { textAlign: 'center' } }, h('p', {}, '為了不被 FB 當成洗版，建議間隔一段時間再發下一則（剩 ' + x.waiting + ' 則）。'), lbl, h('p', { class: 'hint' }, '倒數結束會自動打開下一則；可以先去做別的事。')),
      buttons: [{ label: '停止', value: null }, { label: '不等了，立即下一則', primary: true, value: 'go' }], onOpen: (b, c) => (close = c) });
    stopTimer();
    if (r === 'go') helper(x.next_id);
  }
})();
