/* 留言回覆：線上留言板收到的所有留言（含原先留言日期、來自哪個社團），可以回覆（以版主身分顯示）、隱藏不當留言。 */
(function () {
  const BF = window.BF;
  const { $, h, S } = BF;
  const st = { board: '', unread: false, q: '' };

  BF.views.comments = { async show() { await draw(); } };
  BF.on('changed', () => { if (S.view === 'comments') load().catch(() => 0); });

  // 一則留言（統計頁「最新留言」也共用）
  BF.commentRow = function (c, compact) {
    const canEdit = BF.can('STAT', 2);
    return h('div', { class: 'cmt' + (c.is_owner ? ' owner' : '') + (c.hidden ? ' hid' : '') + (!c.is_read && !c.is_owner ? ' unread' : '') + (c.parent ? ' sub' : '') },
      h('div', { class: 'av', style: { background: c.is_owner ? 'var(--acc)' : (c.color || '#adb5bd') } }, (c.name || '訪')[0]),
      h('div', { class: 'cb' },
        h('div', { class: 'ch' }, h('b', {}, c.name || '訪客'), c.is_owner ? h('span', { class: 'badge info' }, '版主回覆') : null,
          c.grp ? h('span', { class: 'from', style: { borderColor: c.color, color: c.color } }, '來自 ' + c.grp) : null,
          h('span', { class: 'hint' }, '原先留言日期 ' + c.at), c.hidden ? h('span', { class: 'badge' }, '已隱藏') : null),
        h('div', { class: 'ct' }, c.content),
        h('div', { class: 'ca' }, h('span', { class: 'hint' }, '📝 ' + c.board),
          !compact && canEdit && !c.is_owner ? h('button', { class: 'btn sm primary', onclick: () => replyDialog(c) }, '↩ 回覆') : null,
          compact && !c.is_owner && canEdit ? h('button', { class: 'btn sm', onclick: () => replyDialog(c) }, '↩ 回覆') : null,
          !compact && canEdit ? h('button', { class: 'btn sm', onclick: () => hide(c) }, c.hidden ? '👁 恢復顯示' : '🙈 隱藏') : null)));
  };

  async function draw() {
    const root = $('#v-comments');
    root.innerHTML = '';
    let boards = [];
    try { boards = await BF.get('boards'); } catch (e) { BF.err(e); }
    const sel = BF.sel([['', '全部留言板']].concat(boards.map((b) => [b.id, b.title])), st.board, { style: { maxWidth: '320px' } });
    sel.onchange = () => { st.board = sel.value; load(); };
    const [ul, ulC] = BF.chk('只看未讀', st.unread);
    ulC.onchange = () => { st.unread = ulC.checked; load(); };
    const q = BF.inp(st.q, { placeholder: '🔍 搜尋留言內容或稱呼', style: { width: '220px' } });
    q.oninput = () => { clearTimeout(q._t); q._t = setTimeout(() => { st.q = q.value.trim(); load(); }, 300); };
    root.append(h('div', { class: 'toolbar', id: 'cm-bar' }, h('b', { style: { fontSize: '18px' } }, '💬 留言回覆'), sel, ul, q, h('div', { class: 'spacer' }),
      BF.can('STAT', 1) ? h('button', { class: 'btn', onclick: async () => { await BF.api('mark_read', { board_id: st.board || null }); BF.refreshLive(); load(); } }, '✔ 全部標為已讀') : null),
      h('div', { class: 'scroll', id: 'cm-list' }, h('div', { class: 'empty' }, '讀取中…')));
    await load();
  }

  async function load() {
    const q = {};
    if (st.board) q.board = st.board;
    if (st.unread) q.unread = '1';
    if (st.q) q.q = st.q;
    const rows = await BF.get('comments', q);
    const box = $('#cm-list');
    if (!box) return;
    box.innerHTML = '';
    if (!rows.length) { box.append(h('div', { class: 'empty' }, st.unread ? '沒有未讀留言 👍' : '還沒有留言。FB 貼文附上的線上留言板連結被點開後，大家的留言會出現在這裡。')); return; }
    // 依留言板分組，回覆排在被回覆的留言下面
    const byUid = {};
    rows.forEach((r) => (byUid[r.cloud_id] = r));
    const tops = rows.filter((r) => !r.parent || !byUid[r.parent]);
    const kids = {};
    rows.filter((r) => r.parent && byUid[r.parent]).forEach((r) => (kids[r.parent] = kids[r.parent] || []).push(r));
    const add = (r) => { box.append(BF.commentRow(r)); (kids[r.cloud_id] || []).sort((a, b) => a.at.localeCompare(b.at)).forEach(add); };
    tops.forEach(add);
    const unread = rows.filter((r) => !r.is_read && !r.is_owner && !r.parent).map((r) => r.id);
    if (unread.length && BF.can('STAT', 1)) setTimeout(() => BF.api('mark_read', { ids: unread }).then(BF.refreshLive).catch(() => 0), 2500);
  }

  async function replyDialog(c) {
    const t = h('textarea', { class: 'inp', rows: 4, placeholder: '回覆會以「' + (S.cfg.owner_name || '版主') + '」的身分顯示在線上留言板' });
    await BF.dialog({ title: '↩ 回覆 ' + (c.name || '訪客'), width: '560px', body: h('div', {},
      h('div', { class: 'card', style: { background: 'var(--bg2)', marginBottom: '10px' } }, h('b', {}, c.name), h('span', { class: 'hint' }, '　' + c.at), h('div', {}, c.content)), t,
      h('p', { class: 'hint' }, '提醒：線上留言板是公開的，請勿在回覆中留下個人資料；需要私下聯絡請改用 FB 私訊。')),
    buttons: [{ label: '取消', value: null }, { label: '送出回覆', primary: true, onClick: async () => { await BF.api('reply', { board_id: c.board_id, parent: c.cloud_id, content: t.value }); BF.toast('已回覆，訪客重新整理就看得到', 'ok'); if (S.view === 'comments') load(); else BF.go(S.view); } }] });
  }
  async function hide(c) {
    if (!c.hidden && !(await BF.confirm('要隱藏這則留言嗎？線上留言板將不再顯示（資料仍保留，可以恢復）。', '隱藏'))) return;
    try { await BF.api('comment_hide', { id: c.id, hidden: !c.hidden }); BF.toast(c.hidden ? '已恢復顯示' : '已隱藏', 'ok'); load(); } catch (e) { BF.err(e); }
  }
})();
