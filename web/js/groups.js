/* FB 社團：要發送的群組清單（名稱、網址、人數、專屬問候、版規、發文間隔），可一次貼上多個社團網址匯入。 */
(function () {
  const BF = window.BF;
  const { $, h } = BF;
  const st = { tag: '', picked: new Set() };

  BF.views.groups = { async show() { await draw(); } };

  async function draw() {
    const root = $('#v-groups');
    root.innerHTML = '';
    const rows = await BF.get('groups');
    const can = BF.can('GROUP', 2);
    const tags = [...new Set(rows.flatMap((g) => (g.tag || '').split(',').map((t) => t.trim()).filter(Boolean)))];
    const shown = rows.filter((g) => !st.tag || (g.tag || '').split(',').map((t) => t.trim()).includes(st.tag));
    root.append(h('div', { class: 'toolbar', id: 'gp-bar' }, h('b', { style: { fontSize: '18px' } }, '👥 FB 社團'),
      tags.length ? h('div', { class: 'seg' }, [['', '全部']].concat(tags.map((t) => [t, '#' + t])).map(([v, t]) => h('button', { class: st.tag === v ? 'on' : '', onclick: () => { st.tag = v; draw(); } }, t))) : null,
      h('div', { class: 'spacer' }),
      BF.can('SEND', 2) ? h('button', { class: 'btn ok', id: 'gp-send', onclick: () => { if (!st.picked.size) return BF.toast('先勾選要發送的社團', 'err'); BF.newBatch({ groups: [...st.picked] }); } }, '🚀 發送到勾選的社團') : null,
      can ? h('button', { class: 'btn', id: 'gp-import', onclick: importDlg }, '📋 一次貼上多個社團') : null,
      can ? h('button', { class: 'btn primary', id: 'gp-new', onclick: () => editDlg({ color: '#1877f2', active: 1 }) }, '＋ 新增社團') : null));
    const tbl = h('table', { class: 'tbl', id: 'gp-table' }, h('tr', {}, h('th', {}, h('input', { type: 'checkbox', title: '全選', onchange: (e) => { shown.forEach((g) => (e.target.checked ? st.picked.add(g.id) : st.picked.delete(g.id))); draw(); } })),
      ['社團', '人數', '分類', '專屬問候', '版規備忘', '已發佈', '最近發佈', ''].map((x) => h('th', {}, x))));
    shown.forEach((g) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = st.picked.has(g.id);
      cb.onchange = () => (cb.checked ? st.picked.add(g.id) : st.picked.delete(g.id));
      tbl.append(h('tr', { class: g.active ? '' : 'off' }, h('td', {}, cb),
        h('td', {}, h('i', { class: 'dot', style: { background: g.color } }), h('b', {}, g.name), g.demo ? h('span', { class: 'badge info', style: { marginLeft: '6px' } }, '範例') : null, g.active ? null : h('span', { class: 'badge' }, '停用'),
          h('div', { class: 'hint gp-url' }, g.url || '（沒有網址）')),
        h('td', { class: 'r' }, g.members ? BF.num(g.members) : '—'), h('td', {}, g.tag), h('td', { class: 'hint' }, g.greeting), h('td', { class: 'hint' }, g.rules + (g.gap_min ? '（隔 ' + g.gap_min + ' 天）' : '')),
        h('td', { class: 'r' }, g.posted), h('td', {}, g.last_posted),
        h('td', { style: { whiteSpace: 'nowrap' } }, g.url ? h('button', { class: 'btn sm', onclick: () => BF.openUrl(g.url) }, '↗ 開社團') : null, can ? h('button', { class: 'btn sm', onclick: () => editDlg(g) }, '✎') : null)));
    });
    root.append(h('div', { class: 'scroll' }, rows.length ? tbl : h('div', { class: 'empty' }, '還沒有社團。按「一次貼上多個社團」把 FB 社團網址貼進來，或「新增社團」一個一個建立。'),
      h('p', { class: 'hint' }, '小技巧：每個社團設定不同的「專屬問候」，同一則內容發到很多社團時開頭就不會一模一樣，比較不會被 FB 或社團管理員當成洗版。')));
  }

  async function editDlg(g) {
    const f = { name: BF.inp(g.name), url: BF.inp(g.url, { placeholder: 'https://www.facebook.com/groups/…' }), members: BF.inp(g.members || '', { type: 'number', min: 0 }),
      tag: BF.inp(g.tag, { placeholder: '例：社區,長照（逗號分隔）' }), greeting: BF.inp(g.greeting, { placeholder: '例：各位鄰居好～（可用 {社團}）' }),
      rules: BF.inp(g.rules, { placeholder: '例：只能週末發活動訊息' }), gap_min: BF.inp(g.gap_min || 0, { type: 'number', min: 0 }),
      color: BF.inp(g.color, { type: 'color', style: { width: '70px', height: '38px' } }), sort: BF.inp(g.sort || 0, { type: 'number' }), note: BF.inp(g.note) };
    const [actL, act] = BF.chk('啟用', g.active);
    const btns = [{ label: '取消', value: null }, { label: '儲存', primary: true, onClick: async () => {
      const v = { id: g.id, active: act.checked ? 1 : 0 };
      for (const k in f) v[k] = f[k].value;
      v.url = v.url.trim().replace(/[?#].*$/, '');
      await BF.api('group_save', v); BF.toast('已儲存', 'ok'); draw();
    } }];
    if (g.id) btns.unshift({ label: '刪除', danger: true, onClick: async () => { if (!(await BF.confirm('確定刪除「' + g.name + '」？（發過文的社團會改成停用，保留統計）', '刪除', true))) return false; const r = await BF.api('group_delete', { id: g.id }); BF.toast(r.result === 'off' ? '已改成停用（有發送紀錄）' : '已刪除', 'ok'); draw(); } });
    await BF.dialog({ title: g.id ? '✎ 修改社團' : '＋ 新增社團', width: '680px', body: h('div', {},
      h('div', { class: 'grid2' }, BF.field('社團名稱', f.name), BF.field('成員人數（估觸及率用）', f.members)), BF.field('社團網址', f.url, '在 FB 打開社團，複製網址列的網址貼上'),
      h('div', { class: 'grid2' }, BF.field('分類標籤', f.tag), BF.field('專屬問候（貼文開頭）', f.greeting)),
      h('div', { class: 'grid2' }, BF.field('版規備忘（發送時提醒）', f.rules), BF.field('同社團至少隔幾天發一次（0＝不限）', f.gap_min)),
      h('div', { class: 'grid3' }, BF.field('顏色', f.color), BF.field('排序', f.sort), BF.field('備註', f.note)), actL), buttons: btns });
  }

  async function importDlg() {
    const t = h('textarea', { class: 'inp', rows: 10, placeholder: 'https://www.facebook.com/groups/1817991231770115?locale=zh_TW\n長照學園\n\nhttps://www.facebook.com/groups/achir1015\n社區人文資訊團隊' });
    await BF.dialog({ title: '📋 一次貼上多個社團', width: '640px', body: h('div', {},
      h('p', { class: 'hint' }, '一行網址、下一行社團名稱（或同一行「名稱 網址」）。網址後面的 ?locale=zh_TW 會自動去掉；已經有的社團不會重複加入。'), t),
    buttons: [{ label: '取消', value: null }, { label: '匯入', primary: true, onClick: async () => { const r = await BF.api('group_import', { text: t.value }); BF.toast(r.added ? '已加入 ' + r.added + ' 個社團：' + r.names.join('、') : '沒有新的社團（可能都已經有了）', r.added ? 'ok' : ''); draw(); } }] });
  }
})();
