/* 留言板：清單＋編輯器。編輯器可以排版文字、插入超連結、圖片、影片、聲音（YouTube 也可以），
 * 右邊即時預覽「貼到 FB 的文字」與線上留言板。 */
(function () {
  const BF = window.BF;
  const { $, h, S } = BF;
  const st = { filter: '', cat: '', editing: null };

  BF.views.boards = { async show() { if (st.editing) return; await list(); } };
  BF.editBoard = (id) => { BF.go('boards'); edit(id); };

  // ================================================================ 清單
  async function list() {
    st.editing = null;
    const root = $('#v-boards');
    root.innerHTML = '';
    const [all, cats] = await Promise.all([BF.get('boards', st.filter ? { status: st.filter } : null), BF.get('categories').catch(() => [])]);
    const tagsOf = (b) => String(b.tag || '').split(',').map((t) => t.trim()).filter(Boolean);
    const rows = all.filter((b) => !st.cat || (st.cat === '-' ? !tagsOf(b).length : tagsOf(b).includes(st.cat)));
    const can = BF.can('BOARD', 2);
    const names = cats.map((c) => c.name);
    const extra = [...new Set(all.flatMap(tagsOf))].filter((t) => !names.includes(t));   // 舊的、不在分類清單裡的標籤
    const used = cats.filter((c) => c.boards > 0).concat(extra.map((t) => ({ name: t, color: '#adb5bd', boards: all.filter((b) => tagsOf(b).includes(t)).length })));
    const catBar = h('div', { class: 'cat-bar', id: 'bd-cats' }, h('span', { class: 'hint' }, '分類：'),
      [['', '全部', null, all.length]].concat(used.map((c) => [c.name, c.name, c.color, c.boards]), all.some((b) => !tagsOf(b).length) ? [['-', '未分類', '#adb5bd', all.filter((b) => !tagsOf(b).length).length]] : [])
        .map(([v, t, color, n]) => h('button', { class: 'cat-chip' + (st.cat === v ? ' on' : ''), style: color ? { '--c': color } : null, onclick: () => { st.cat = v; list(); } }, t + ' ' + n)),
      can ? h('button', { class: 'btn sm', id: 'bd-catman', onclick: () => BF.manageCategories(list) }, '🏷 分類管理') : null);
    const seg = h('div', { class: 'seg' }, [['', '全部'], ['draft', '草稿'], ['ready', '可發送'], ['closed', '已結束']].map(([v, t]) => h('button', { class: st.filter === v ? 'on' : '', onclick: () => { st.filter = v; list(); } }, t)));
    root.append(h('div', { class: 'toolbar', id: 'bd-bar' }, h('b', { style: { fontSize: '18px' } }, '📝 留言板'), seg, h('div', { class: 'spacer' }),
      can ? h('button', { class: 'btn primary', id: 'bd-new', onclick: () => edit(null) }, '＋ 新增留言板') : null), catBar);
    const catColor = Object.fromEntries(cats.map((c) => [c.name, c.color]));
    const grid = h('div', { class: 'bd-grid', id: 'bd-grid' });
    if (!rows.length) grid.append(h('div', { class: 'empty' }, '還沒有留言板。按右上「新增留言板」開始寫第一則，或到「系統設定」載入虛擬範例。'));
    rows.forEach((b) => grid.append(h('div', { class: 'card bd-card' },
      h('div', { class: 'bd-cover', onclick: () => edit(b.id), style: b.cover ? { backgroundImage: 'url(' + BF.mediaUrl('/media/' + b.cover) + ')' } : null }, b.cover ? null : h('span', {}, '📝')),
      h('div', { class: 'bd-info' },
        h('div', { class: 'row' }, BF.boardStatus(b.status), b.demo ? h('span', { class: 'badge info' }, '範例') : null, tagsOf(b).map((t) => h('span', { class: 'cat-tag', style: { '--c': catColor[t] || '#adb5bd' } }, t))),
        h('h3', { onclick: () => edit(b.id) }, b.title),
        h('div', { class: 'bd-nums' }, h('span', { title: '已發佈到幾個社團' }, '🚀 ' + b.posted + (b.posts > b.posted ? '／' + b.posts : '')), h('span', {}, '👁 ' + b.views), h('span', {}, '👍 ' + b.likes),
          h('span', {}, '💬 ' + b.comments), b.unread ? h('span', { class: 'badge bad' }, '新 ' + b.unread) : null),
        h('div', { class: 'hint' }, '修改 ' + b.updated_at),
        h('div', { class: 'row' },
          h('button', { class: 'btn sm primary', onclick: () => edit(b.id) }, can ? '✎ 編輯' : '👁 查看'),
          BF.can('SEND', 2) ? h('button', { class: 'btn sm', onclick: () => BF.newBatch({ boards: [b.id] }) }, '🚀 發送') : null,
          h('button', { class: 'btn sm', onclick: () => BF.statsBoard(b.id) }, '📊 統計'),
          can ? h('button', { class: 'btn sm', onclick: (e) => more(b, e.currentTarget) }, '⋯') : null)))));
    root.append(h('div', { class: 'scroll' }, grid));
  }
  async function more(b, anchor) {
    BF.menu(anchor, [
      ['📄 複製一份（改成另一個版本）', async () => { const r = await BF.api('board_copy', { id: b.id }).catch(BF.err); if (r) { BF.toast('已複製', 'ok'); edit(r.id); } }],
      ['🌐 重新上傳到線上留言板', async () => { const bb = BF.busy('上傳中…'); try { const r = await BF.api('board_publish', { id: b.id, force: true }); bb.close(); BF.toast('已上傳', 'ok'); BF.openUrl(r.link); } catch (e) { bb.close(); BF.err(e); } }],
      null,
      ['🗑 刪除', async () => { if (await BF.confirm('確定刪除「' + b.title + '」？（圖片影音一起刪除）', '刪除', true)) { try { await BF.api('board_delete', { id: b.id }); BF.toast('已刪除', 'ok'); list(); } catch (e) { BF.err(e); } } }],
    ]);
  }

  // ================================================================ 編輯器
  async function edit(id) {
    const b = id ? await BF.get('board', { id }) : { title: '', body: '', fb_text: '', tag: '', allow_comment: 1, link_mode: 'end', status: 'draft', media: [] };
    st.editing = b;
    let pt = null, dirty = false, savedRange = null;
    const can = BF.can('BOARD', 2);
    const newMedia = [];
    const root = $('#v-boards');
    root.innerHTML = '';
    const title = BF.inp(b.title, { placeholder: '標題（會顯示在 FB 貼文第一行和線上留言板）', id: 'ed-title', maxlength: 120, class: 'inp ed-title' });
    const ed = h('div', { class: 'ed-body', id: 'ed-body', contenteditable: can ? 'true' : 'false', html: fixMedia(b.body || '') });
    const fileIn = h('input', { type: 'file', class: 'hidden', multiple: true });
    const T = (icon, tip, fn, id2) => h('button', { class: 'tb', title: tip, id: id2 || null, onmousedown: (e) => e.preventDefault(), onclick: fn }, icon);
    const cmd = (c, v) => () => { ed.focus(); document.execCommand(c, false, v || null); changed(); };
    const toolbar = h('div', { class: 'ed-tools', id: 'ed-tools' },
      T(h('b', {}, 'B'), '粗體', cmd('bold')), T(h('i', {}, 'I'), '斜體', cmd('italic')), T(h('u', {}, 'U'), '底線', cmd('underline')),
      T('H', '大標題', cmd('formatBlock', 'h2')), T('h', '小標題', cmd('formatBlock', 'h3')), T('¶', '一般段落', cmd('formatBlock', 'p')),
      T('•', '項目清單', cmd('insertUnorderedList')), T('1.', '編號清單', cmd('insertOrderedList')), T('❝', '引言', cmd('formatBlock', 'blockquote')),
      h('span', { class: 'sep' }),
      T('🔗 超連結', '插入超連結（網址）', link, 'ed-link'), T('🖼 圖片', '插入圖片（jpg、png、gif）', () => pick('image/*'), 'ed-img'),
      T('🎬 影片', '插入影片（mp4；大於 35MB 建議先上傳 YouTube）', () => pick('video/*'), 'ed-video'), T('🎵 聲音', '插入聲音（mp3、m4a）', () => pick('audio/*'), 'ed-audio'),
      T('▶ YouTube', '插入 YouTube 影片連結', youtube), T('😊', '表情符號', (e) => emoji(e.currentTarget)),
      h('span', { class: 'sep' }), T('↶', '復原', cmd('undo')), T('⌫', '清除格式', cmd('removeFormat')));
    const status = BF.sel([['draft', '草稿（還在寫）'], ['ready', '可發送'], ['closed', '已結束（線上板停止留言）']], b.status);
    const tag = BF.catPicker(b.tag, () => changed());
    const [acL, ac] = BF.chk('線上留言板開放留言', b.allow_comment);
    const lm = BF.sel([['end', '連結放在文末（建議）'], ['top', '連結放在最前面'], ['none', '不附連結（只貼文字，沒有統計）']], b.link_mode);
    const fbText = h('textarea', { class: 'inp', rows: 6, id: 'ed-fbtext', placeholder: '空白＝自動用「【標題】＋內容」轉成純文字。\n自己寫可以用 {社團}、{標題} 代入。' });
    fbText.value = b.fb_text || '';
    const grpSel = BF.sel([['', '選一個社團預覽']], '');
    BF.get('groups').then((gs) => gs.filter((g) => g.active).forEach((g) => grpSel.append(h('option', { value: g.id }, g.name)))).catch(() => 0);
    const preview = h('pre', { class: 'fb-preview', id: 'ed-preview' });
    const mediaBox = h('div', { class: 'ed-media', id: 'ed-media' });
    const saveBtn = h('button', { class: 'btn primary', id: 'ed-save', onclick: () => save(false) }, '💾 儲存');
    root.append(h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: back }, '◀ 回清單'), h('b', { style: { fontSize: '18px' } }, id ? '✎ 編輯留言板' : '＋ 新增留言板'), h('div', { class: 'spacer' }),
      id ? h('button', { class: 'btn', onclick: openOnline }, '🌐 看線上留言板') : null,
      can ? saveBtn : null, can && BF.can('SEND', 2) ? h('button', { class: 'btn ok', onclick: () => save(true) }, '💾 儲存並發送 ▶') : null),
      h('div', { class: 'ed-wrap' },
        h('div', { class: 'ed-left' }, title, can ? toolbar : null, ed, fileIn,
          h('div', { class: 'hint' }, '提示：圖片可以直接拖進編輯區或按 ' + BF.mod + '+V 貼上；超連結選取文字後按「🔗 超連結」。'), mediaBox),
        h('div', { class: 'ed-right card' },
          h('div', { class: 'grid2' }, BF.field('狀態', status), h('div', {})), BF.field('分類（可以選多個，統計可依分類看成效）', tag), acL, BF.field('線上留言板連結', lm),
          BF.field('貼到 FB 的文字（可自訂）', fbText),
          can ? h('div', { class: 'row' }, h('button', { class: 'btn ai-btn', id: 'ed-ai', onclick: aiHelp }, '✨ AI 內容優化'), h('span', { class: 'hint' }, '發送前請 AI 幫忙潤飾標題與貼文文字')) : null,
          h('div', { class: 'row' }, h('b', {}, '📘 FB 貼文預覽'), h('div', { class: 'spacer' }), grpSel),
          preview, h('p', { class: 'hint' }, 'FB 社團貼文只能放純文字，所以圖片影片要在發送時另外貼上（程式會幫你複製）；完整的排版、圖片、影片都在線上留言板，大家點連結就看得到，還能按讚留言，程式會即時統計。'))));
    const changed = () => { dirty = true; schedulePreview(); };
    [title, fbText].forEach((x) => x.addEventListener('input', changed));
    [status, lm, grpSel, ac].forEach((x) => x.addEventListener('change', changed));
    ed.addEventListener('input', changed);
    ed.addEventListener('paste', onPaste);
    ed.addEventListener('drop', onDrop);
    ed.addEventListener('dragover', (e) => e.preventDefault());
    fileIn.onchange = () => { [...fileIn.files].forEach(addFile); fileIn.value = ''; };
    drawMedia();
    schedulePreview();
    if (!id) title.focus();

    function schedulePreview() { clearTimeout(pt); pt = setTimeout(async () => {
      try { const r = await BF.api('fb_preview', { board: val(), group_id: grpSel.value || null }); preview.textContent = r.text; } catch (e) { preview.textContent = e.message; }
    }, 350); }
    function val() {
      return { id: b.id, title: title.value.trim(), body: cleanBody(ed.innerHTML), fb_text: fbText.value, tag: tag.value, allow_comment: ac.checked ? 1 : 0,
        link_mode: lm.value, status: status.value, slug: b.slug, media_ids: newMedia, demo: b.demo };
    }
    async function save(thenSend) {
      try {
        const r = await BF.api('board_save', val());
        dirty = false;
        if (!b.id) { b.id = r.id; }
        BF.toast('已儲存', 'ok');
        if (thenSend) { st.editing = null; BF.newBatch({ boards: [r.id] }); }
        else { const nb = await BF.get('board', { id: r.id }); Object.assign(b, nb); }
      } catch (e) { BF.err(e); }
    }
    async function aiHelp() {
      const g = grpSel.value ? grpSel.options[grpSel.selectedIndex].textContent : '';
      let text = fbText.value.trim();
      if (!text) { try { text = (await BF.api('fb_preview', { board: Object.assign(val(), { link_mode: 'none' }), group_id: null })).text; } catch (e) { text = ed.innerText; } }
      await BF.aiOptimize({ title: title.value.trim(), text, body: ed.innerHTML, group: g, onApply: (r) => {
        if (r.title) title.value = r.title.slice(0, 120);
        if (r.text != null) fbText.value = r.text;
        if (r.body != null) ed.innerHTML = r.body;
        changed();
      } });
    }
    async function back() {
      if (dirty && can && !(await BF.confirm('內容還沒儲存，確定要離開嗎？', '不儲存離開', true))) return;
      list();
    }
    async function openOnline() {
      if (dirty && can) await save(false);
      const bb = BF.busy('上傳到線上留言板…');
      try { const r = await BF.api('board_publish', { id: b.id }); bb.close(); BF.openUrl(r.link); } catch (e) { bb.close(); BF.err(e); }
    }
    // ---------------- 插入
    ed.addEventListener('blur', () => { const s = window.getSelection(); if (s.rangeCount && ed.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); });
    function restore() { ed.focus(); if (savedRange) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(savedRange); } }
    function insertHtml(html) { restore(); document.execCommand('insertHTML', false, html); changed(); }
    function pick(accept) { fileIn.accept = accept; fileIn.click(); }
    async function addFile(f) {
      const bb = BF.busy('加入 ' + f.name + '…');
      try {
        const m = await BF.upload(f, b.id || 0);
        if (!b.id) newMedia.push(m.id);
        b.media.push(m);
        const url = BF.mediaUrl(m.url);
        if (m.kind === 'image') insertHtml('<p><img src="' + url + '" data-mid="' + m.id + '" alt=""></p><p><br></p>');
        else if (m.kind === 'video') insertHtml('<p><video src="' + url + '" data-mid="' + m.id + '" controls playsinline></video></p><p><br></p>');
        else insertHtml('<p><audio src="' + url + '" data-mid="' + m.id + '" controls></audio></p><p><br></p>');
        drawMedia();
        if (m.kind === 'video' && m.size > 35 * 1024 * 1024) BF.toast('影片超過 35MB：用 Google 雲端時傳不上去，建議改上傳 YouTube 再插入連結', 'err');
      } catch (e) { BF.err(e); } finally { bb.close(); }
    }
    function onPaste(e) {
      const files = [...(e.clipboardData.files || [])].filter((f) => /^(image|video|audio)\//.test(f.type));
      if (files.length) { e.preventDefault(); files.forEach(addFile); return; }
      const html = e.clipboardData.getData('text/html');
      if (html && /<img[^>]+src="data:/i.test(html)) { e.preventDefault(); document.execCommand('insertText', false, e.clipboardData.getData('text/plain')); BF.toast('圖片請用「🖼 圖片」或直接複製圖片檔貼上', 'err'); }
    }
    function onDrop(e) {
      const files = [...(e.dataTransfer.files || [])].filter((f) => /^(image|video|audio)\//.test(f.type));
      if (!files.length) return;
      e.preventDefault();
      const r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX / BF.Z(), e.clientY / BF.Z());
      if (r) savedRange = r;
      files.forEach(addFile);
    }
    async function link() {
      const s = window.getSelection();
      const txt = s && ed.contains(s.anchorNode) ? s.toString() : '';
      const u = BF.inp('https://'), t = BF.inp(txt, { placeholder: '空白＝直接顯示網址' });
      const r = await BF.dialog({ title: '🔗 插入超連結', width: '520px', body: h('div', {}, BF.field('網址', u), BF.field('顯示文字', t)),
        buttons: [{ label: '取消', value: null }, { label: '插入', primary: true, onClick: () => { const url = u.value.trim(); if (!/^https?:\/\/\S+\.\S+/.test(url)) { BF.toast('網址要以 https:// 開頭', 'err'); return false; } return { url, text: t.value.trim() || url }; } }] });
      if (r) insertHtml('<a href="' + BF.esc(r.url) + '" target="_blank">' + BF.esc(r.text) + '</a>&nbsp;');
    }
    async function youtube() {
      const u = BF.inp('', { placeholder: 'https://www.youtube.com/watch?v=… 或 https://youtu.be/…' });
      const r = await BF.dialog({ title: '▶ 插入 YouTube 影片', width: '520px', body: h('div', {}, BF.field('YouTube 網址', u), h('p', { class: 'hint' }, '線上留言板會顯示影片連結與縮圖，點了就在 YouTube 播放；貼到 FB 的文字也會附上網址。')),
        buttons: [{ label: '取消', value: null }, { label: '插入', primary: true, onClick: () => { const m = u.value.match(/(?:youtu\.be\/|v=|shorts\/|embed\/)([\w-]{11})/); if (!m) { BF.toast('看不懂這個 YouTube 網址', 'err'); return false; } return m[1]; } }] });
      if (r) insertHtml('<p><a href="https://youtu.be/' + r + '" target="_blank"><img src="https://img.youtube.com/vi/' + r + '/hqdefault.jpg" alt="YouTube 影片"></a><br><a href="https://youtu.be/' + r + '" target="_blank">▶ 在 YouTube 觀看影片 https://youtu.be/' + r + '</a></p><p><br></p>');
    }
    function emoji(anchor) {
      const list = '😊😄🥰👍🙏🎉🎊❤️🌸🌏🎍☕📣📢📌📅⏰📍✅⭐🔥💡👉🎁🍀'.match(/\p{Extended_Pictographic}️?/gu);
      BF.menu(anchor, list.map((e) => [e, () => insertHtml(e)]));
      const m = $('.menu'); if (m) m.classList.add('emoji-menu');
    }
    function drawMedia() {
      mediaBox.innerHTML = '';
      if (!b.media.length) return;
      mediaBox.append(h('b', {}, '這個留言板的圖片影音（發送時可一鍵複製圖片貼到 FB）：'),
        h('div', { class: 'row' }, b.media.map((m) => h('div', { class: 'mchip' }, m.kind === 'image' ? h('img', { src: BF.mediaUrl(m.url || '/media/' + m.file) }) : h('span', { class: 'mi' }, m.kind === 'video' ? '🎬' : '🎵'), h('small', {}, m.name)))));
    }
  }
  // 編輯區內的媒體網址（線上版要換成瀏覽器內的網址）
  function fixMedia(html) { return BF.LOCAL && BF.LOCAL.fixHtml ? BF.LOCAL.fixHtml(html) : html; }
  function cleanBody(html) { return BF.LOCAL && BF.LOCAL.unfixHtml ? BF.LOCAL.unfixHtml(html) : html; }

  // ================================================================ 分類
  // 分類選擇器：顯示所有分類的小方塊，點一下選取／取消；value 是「長照,資料助秘」
  BF.catPicker = function (value, onChange) {
    const sel = String(value || '').split(',').map((t) => t.trim()).filter(Boolean);
    const box = h('div', { class: 'cat-pick', id: 'ed-cats' });
    Object.defineProperty(box, 'value', { get: () => sel.join(',') });
    async function draw() {
      const cats = await BF.get('categories').catch(() => []);
      box.innerHTML = '';
      const names = cats.map((c) => c.name);
      cats.concat(sel.filter((t) => !names.includes(t)).map((t) => ({ name: t, color: '#adb5bd' }))).forEach((c) => {
        const b = h('button', { type: 'button', class: 'cat-chip' + (sel.includes(c.name) ? ' on' : ''), style: { '--c': c.color }, onclick: () => {
          const i = sel.indexOf(c.name); if (i >= 0) sel.splice(i, 1); else sel.push(c.name);
          b.classList.toggle('on'); onChange && onChange();
        } }, c.name);
        box.append(b);
      });
      if (BF.can('BOARD', 2)) box.append(h('button', { type: 'button', class: 'cat-chip add', onclick: async () => {
        const name = await BF.prompt('新增分類', '', '分類名稱');
        if (!name || !name.trim()) return;
        try { await BF.api('category_save', { name: name.trim(), color: PALETTE[cats.length % PALETTE.length] }); sel.push(name.trim().replace(/,/g, '，')); onChange && onChange(); draw(); } catch (e) { BF.err(e); }
      } }, '＋ 新分類'));
    }
    draw();
    return box;
  };
  const PALETTE = ['#2563EB', '#16A34A', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#DB2777', '#4B5563'];

  BF.manageCategories = async function (after) {
    const body = h('div', { id: 'cat-man' });
    async function draw() {
      const cats = await BF.get('categories');
      body.innerHTML = '';
      body.append(h('p', { class: 'hint', style: { marginTop: 0 } }, '內定的分類是照「資料助秘專案彙整」的專案分類，可以改名、改顏色、刪除或新增。改名時留言板上的分類會一起改；刪除分類不會刪留言板。'));
      const tb = h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, '顏色'), h('th', {}, '分類名稱'), h('th', { class: 'r' }, '留言板'), h('th', {}, '')));
      cats.forEach((c, idx) => {
        const name = BF.inp(c.name, { maxlength: 30, style: { width: '100%' } });
        const color = h('input', { type: 'color', value: c.color, class: 'clr' });
        const save = async () => { if (name.value.trim() === c.name && color.value.toLowerCase() === c.color.toLowerCase()) return; try { await BF.api('category_save', { id: c.id, name: name.value, color: color.value }); draw(); } catch (e) { BF.err(e); name.value = c.name; } };
        name.addEventListener('change', save); color.addEventListener('change', save);
        const move = async (d) => { const ids = cats.map((x) => x.id); const j = idx + d; if (j < 0 || j >= ids.length) return; [ids[idx], ids[j]] = [ids[j], ids[idx]]; await BF.api('category_sort', { ids }); draw(); };
        tb.append(h('tr', {}, h('td', {}, color), h('td', {}, name), h('td', { class: 'r' }, c.boards),
          h('td', { class: 'nowrap' }, h('button', { class: 'btn sm', title: '往上', onclick: () => move(-1) }, '▲'), h('button', { class: 'btn sm', title: '往下', onclick: () => move(1) }, '▼'),
            h('button', { class: 'btn sm danger', onclick: async () => { if (await BF.confirm('刪除分類「' + c.name + '」？' + (c.boards ? '（' + c.boards + ' 個留言板會拿掉這個分類，留言板本身不會刪除）' : ''), '刪除', true)) { await BF.api('category_delete', { id: c.id }).catch(BF.err); draw(); } } }, '刪除'))));
      });
      const nn = BF.inp('', { placeholder: '新分類名稱', maxlength: 30, id: 'cat-new' });
      body.append(tb, h('div', { class: 'row', style: { marginTop: '8px' } }, nn, h('button', { class: 'btn primary', onclick: async () => {
        if (!nn.value.trim()) return;
        try { await BF.api('category_save', { name: nn.value, color: PALETTE[cats.length % PALETTE.length] }); draw(); } catch (e) { BF.err(e); }
      } }, '＋ 新增')));
    }
    await draw();
    await BF.dialog({ title: '🏷 分類管理', width: '600px', body, buttons: [{ label: '完成', primary: true, value: true }] });
    if (after) after();
  };
})();
