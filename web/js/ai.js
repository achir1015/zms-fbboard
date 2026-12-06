/* AI 內容優化：留言板寫好、還沒發送前，請 AI 幫忙潤飾標題、FB 貼文文字與線上留言板內容（語句柔和、態度誠懇、圖文並茂）。
 * 兩種方式：
 *  ①「用我的 Claude 金鑰」：金鑰由每位使用者自己申請、自己付費，只存在自己的個人設定（不會給別人用）。
 *     網頁直接呼叫 Anthropic API（電腦版、線上版、iPhone、Android 都一樣）。
 *  ②「免費」：複製提示詞，貼到 ChatGPT／Claude／Gemini 免費網站，再把結果貼回來。
 * 另外有不用 AI 的「發文前檢查」（字數、連結、容易被 FB 當成廣告的字…），立即顯示。 */
(function () {
  const BF = window.BF;
  const h = (...a) => BF.h(...a);

  const MODELS = [
    ['claude-haiku-5-5', 'Claude Haiku 5.5（最便宜、最快，每次約 0.01 元台幣以下）'],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5（品質與價格平衡，每次約 0.1～0.3 元台幣）'],
    ['claude-opus-5-5', 'Claude Opus 5.5（品質最好，每次約 0.3～1 元台幣）'],
  ];
  const GOALS = [
    ['soft', '語句柔和', '把命令、生硬、批評的語氣改得溫和委婉，讀起來舒服'],
    ['sincere', '態度誠懇', '用真誠、謙和、感謝的口吻，讓人感受到用心與善意，不浮誇、不推銷'],
    ['rich', '圖文並茂', '段落分明、適度加小標題與條列、搭配合適的表情符號；圖片影音放在對應的段落旁，並建議哪裡可以再加一張圖'],
    ['smooth', '潤飾通順', '修正錯字、語句不順，保留原意'],
    ['hook', '開頭更吸引人', '第一行讓人想點開看'],
    ['short', '精簡一點', '刪掉重複、太長的句子'],
    ['warm', '親切口語', '像跟朋友、鄰居說話'],
    ['formal', '正式穩重', '適合公告、機關、長輩'],
    ['hashtag', '加 #標籤', '文末加 2～4 個 #標籤'],
    ['cta', '加行動呼籲', '請大家點連結、留言、報名'],
    ['safe', '避免像廣告', '降低被 FB 判定洗版或廣告的機會'],
  ];

  // ---------------------------------------------------------------- 發文前檢查（不用 AI、免費）
  const SPAMMY = ['免費送', '加賴', '加LINE', '私訊我', '私我', '穩賺', '保證', '賺錢', '日賺', '月入', '投資', '代購', '團購價', '限時優惠', '點擊連結', '快搶', '最低價', '破盤'];
  BF.aiCheck = function (title, text) {
    const out = [];
    const t = String(text || ''), all = (title || '') + '\n' + t;
    const len = [...t].length;
    if (!String(title || '').trim()) out.push(['warn', '還沒有標題：FB 貼文第一行最重要，建議寫一句讓人想點開的標題。']);
    else if ([...title].length > 40) out.push(['warn', '標題 ' + [...title].length + ' 字，有點長；手機上只顯示前面一段，建議 25 字以內。']);
    if (len < 20) out.push(['warn', '內容只有 ' + len + ' 字，太短了，大家不知道在說什麼。']);
    else if (len > 600) out.push(['warn', '內容 ' + len + ' 字，FB 會折疊成「…查看更多」；重點請放在前三行。']);
    else out.push(['ok', '內容 ' + len + ' 字，長度適中。']);
    const hit = SPAMMY.filter((w) => all.toLowerCase().includes(w.toLowerCase()));
    if (hit.length) out.push(['bad', '有容易被當成廣告的字：「' + hit.join('」「') + '」。社團管理員或 FB 可能會擋，建議換個說法。']);
    if (/([!！?？。~～])\1{2,}/.test(all)) out.push(['warn', '有連續的標點符號（例如「！！！」），看起來比較像廣告，建議減少。']);
    const emo = (all.match(/\p{Extended_Pictographic}/gu) || []).length;
    if (emo > 12) out.push(['warn', '表情符號有 ' + emo + ' 個，有點多，建議 3～8 個就好。']);
    const tags = (t.match(/#[^\s#]+/g) || []).length;
    if (tags > 6) out.push(['warn', '#標籤有 ' + tags + ' 個，太多會像洗版，建議 2～4 個。']);
    if (/(https?:\/\/\S+)/.test(t)) out.push(['ok', '內容裡有網址連結。']);
    if (!/[？?]|留言|點|報名|分享|歡迎|告訴/.test(t)) out.push(['info', '可以加一句邀請大家互動的話（例如「歡迎留言分享你的經驗」），留言會比較多。']);
    return out;
  };
  BF.aiCheckView = function (items) {
    const icon = { ok: '✅', warn: '⚠️', bad: '⛔', info: '💡' };
    return h('ul', { class: 'ai-check' }, items.map(([k, m]) => h('li', { class: 'ai-' + k }, icon[k] + ' ' + m)));
  };

  // ---------------------------------------------------------------- 提示詞
  function prompt(o) {
    const g = GOALS.filter((x) => o.goals.includes(x[0])).map((x) => '- ' + x[1] + '：' + x[2]).join('\n') || '- 潤飾通順：修正錯字、語句不順，保留原意';
    return '你是台灣的社群小編，幫我優化一則要貼到 Facebook 社團的貼文。請用繁體中文（台灣用語）。\n' +
      '要求：\n' + g + '\n' +
      (o.extra ? '- 其他要求：' + o.extra + '\n' : '') +
      '- 事實（時間、地點、數字、網址、電話、人名）一律照原文，不可以編造或刪掉網址。\n' +
      '- 文字裡如果有 {社團}、{標題} 這種大括號，請原樣保留。\n' +
      (o.group ? '- 這則要發到的社團：' + o.group + '\n' : '') +
      '\n原本的標題：\n' + (o.title || '（沒有）') + '\n\n原本的 FB 貼文文字（純文字）：\n' + (o.text || '（沒有）') + '\n\n' +
      (o.bodyPh ? '原本的線上留言板內容（HTML，[圖1]、[影片1]、[聲音1]、[嵌入1] 是圖片影音的位置）：\n' + o.bodyPh + '\n\n' +
        '線上留言板內容的規則：只能用 <p> <h2> <h3> <ul> <ol> <li> <b> <i> <u> <br> <blockquote> <a href> 這些標籤；' +
        '每一個 [圖1]、[影片1] 這類記號都要保留、各出現一次，獨立成一段，可以移到更合適的段落旁邊；不要自己加新的記號。' +
        '如果某段很適合再配一張照片，在那裡加一段 <p>📷（建議加圖：簡短描述照片內容）</p>。\n\n' : '') +
      '請只回覆 JSON（不要其他文字）：{"title": "優化後的標題", "text": "優化後的 FB 貼文文字（純文字，可以換行）",' + (o.bodyPh ? ' "body": "優化後的線上留言板內容（HTML）",' : '') + ' "tips": ["給我的 1～3 個建議"]}';
  }
  function parseReply(s) {
    s = String(s || '').trim();
    const m = s.match(/\{[\s\S]*\}/);
    if (m) { try { const j = JSON.parse(m[0]); if (j && (j.text || j.title)) return { title: String(j.title || ''), text: String(j.text || ''), body: j.body ? String(j.body) : '', tips: Array.isArray(j.tips) ? j.tips.map(String) : [] }; } catch (e) { /* 不是 JSON */ } }
    return s ? { title: '', text: s, tips: [] } : null;     // 貼回來的是純文字：整段當成內容
  }

  // ---------------------------------------------------------------- 編輯區內容：圖片影音換成記號給 AI，回來再換回去
  const MEDIA_RE = /<(video|audio|iframe)\b[\s\S]*?<\/\1>|<img\b[^>]*>/gi;
  function toPlaceholders(html) {
    const map = {}, n = { img: 0, video: 0, audio: 0, iframe: 0 }, label = { img: '圖', video: '影片', audio: '聲音', iframe: '嵌入' };
    const ph = String(html || '').replace(MEDIA_RE, (m, tag) => { const k = (tag || 'img').toLowerCase(); const key = '[' + label[k] + (++n[k]) + ']'; map[key] = m; return key; });
    return { ph, map };
  }
  const OK_TAGS = new Set(['P', 'H2', 'H3', 'UL', 'OL', 'LI', 'B', 'STRONG', 'I', 'EM', 'U', 'BR', 'BLOCKQUOTE', 'A']);
  function fromPlaceholders(html, map) {
    const doc = new DOMParser().parseFromString('<div>' + String(html || '') + '</div>', 'text/html');
    (function clean(el) {                                    // 只留安全的排版標籤
      [...el.children].forEach((c) => {
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|FORM|INPUT|BUTTON|TEXTAREA|SELECT|NOSCRIPT|TEMPLATE)$/.test(c.tagName)) { c.remove(); return; }
        clean(c);
        if (!OK_TAGS.has(c.tagName)) { c.replaceWith(...c.childNodes); return; }
        [...c.attributes].forEach((a) => { if (!(c.tagName === 'A' && a.name === 'href' && /^https?:/i.test(a.value))) c.removeAttribute(a.name); });
        if (c.tagName === 'A') { c.setAttribute('target', '_blank'); c.setAttribute('rel', 'noopener'); }
      });
    })(doc.body.firstChild);
    let out = doc.body.firstChild.innerHTML;
    const used = new Set();
    out = out.replace(/(?:<p>\s*)?(\[(?:圖|影片|聲音|嵌入)\d+\])(?:\s*<\/p>)?/g, (m, key) => { if (!map[key] || used.has(key)) return ''; used.add(key); return '<p>' + map[key] + '</p>'; });
    const lost = Object.keys(map).filter((k) => !used.has(k));
    lost.forEach((k) => { out += '<p>' + map[k] + '</p>'; });   // AI 漏掉的圖片影音放回最後，不會不見
    return { html: out, lost: lost.length };
  }

  // ---------------------------------------------------------------- 呼叫 Claude（使用者自己的金鑰）
  const schema = (withBody) => ({ type: 'object', additionalProperties: false, required: withBody ? ['title', 'text', 'body', 'tips'] : ['title', 'text', 'tips'],
    properties: Object.assign({ title: { type: 'string' }, text: { type: 'string' }, tips: { type: 'array', items: { type: 'string' } } }, withBody ? { body: { type: 'string' } } : {}) });
  async function callClaude(key, model, text, withBody) {
    const body = { model, max_tokens: 16000, messages: [{ role: 'user', content: text }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: schema(withBody) } } };
    const headers = { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true' };
    if (model !== 'claude-haiku-5-5') { body.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }   // 被安全機制擋下時自動改用其他模型
    let r;
    try { r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body) }); } catch (e) { throw new Error('連不到 Claude（請確認網路）'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (j && j.error && j.error.message) || ('HTTP ' + r.status);
      if (r.status === 401) throw new Error('金鑰不正確或已失效：請到「AI 設定」重新貼上金鑰');
      if (r.status === 402 || /credit|billing|balance/i.test(msg)) throw new Error('金鑰的額度不足：請到 Anthropic 網站儲值');
      if (r.status === 429) throw new Error('使用太頻繁，請等一下再試');
      throw new Error('Claude 回應錯誤：' + msg);
    }
    if (j.stop_reason === 'refusal') throw new Error('AI 拒絕處理這段內容，請改用其他說法或手動修改');
    const out = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const res = parseReply(out);
    if (!res) throw new Error('AI 沒有回覆內容，請再試一次');
    if (j.stop_reason === 'max_tokens') res.tips.unshift('（回覆太長被截斷，請檢查最後一段）');
    return res;
  }

  // ---------------------------------------------------------------- AI 設定（每位使用者自己的金鑰）
  BF.aiSettings = async function () {
    const p = await BF.get('pref').catch(() => ({}));
    const key = BF.inp(p.ai_key || '', { type: 'password', placeholder: 'sk-ant-…', autocomplete: 'off', id: 'ai-key' });
    const model = BF.sel(MODELS, p.ai_model || 'claude-haiku-5-5', { id: 'ai-model' });
    const r = await BF.dialog({ title: '🤖 AI 設定（我的 Claude 金鑰）', width: '560px', body: h('div', {},
      h('p', {}, 'AI 優化的費用由使用者自己負擔：每個人用自己的 Claude API 金鑰，費用直接由 Anthropic 向你收。金鑰只存在你自己的帳號設定，其他使用者看不到、也不會用到。'),
      h('ol', { class: 'hint' },
        h('li', {}, '到 console.anthropic.com 註冊並登入（和 claude.ai 是不同的帳號）。'),
        h('li', {}, '在「Billing」先儲值（最少 5 美元，可以用很久）。'),
        h('li', {}, '到「API Keys」按「Create Key」，複製 sk-ant- 開頭的金鑰，貼到下面。')),
      BF.field('Claude API 金鑰', key), BF.field('使用的模型', model, '一則貼文通常只有幾百字，任何一種模型的費用都很低；Haiku 最便宜。'),
      h('p', { class: 'hint' }, '沒有金鑰也能用：在 AI 優化視窗按「免費：複製提示詞」，貼到 ChatGPT／Claude／Gemini 免費網站即可。')),
      buttons: [{ label: '清除金鑰', danger: true, value: 'clear' }, { label: '取消', value: null }, { label: '儲存', primary: true, value: 'save' }] });
    if (r === 'save') { await BF.api('pref', { ai_key: key.value.trim(), ai_model: model.value }); BF.toast('AI 設定已儲存', 'ok'); }
    if (r === 'clear') { await BF.api('pref', { ai_key: '' }); BF.toast('已清除金鑰', 'ok'); }
    return r;
  };

  // ---------------------------------------------------------------- AI 優化視窗
  // o = { title, text, group, onApply({title, text}) }
  BF.aiOptimize = async function (o) {
    const p = await BF.get('pref').catch(() => ({}));
    const picked = new Set(p.ai_goals || ['soft', 'sincere', 'rich', 'smooth']);
    const goalBox = h('div', { class: 'ai-goals' }, GOALS.map(([id, name, tip]) => {
      const b = h('button', { class: 'chip-pick' + (picked.has(id) ? ' on' : ''), title: tip, onclick: () => { picked.has(id) ? picked.delete(id) : picked.add(id); b.classList.toggle('on'); } }, name);
      return b;
    }));
    const extra = BF.inp('', { placeholder: '其他要求（可不填），例：加上報名截止日、語氣活潑一點', id: 'ai-extra' });
    const result = h('div', { class: 'ai-result', id: 'ai-result' });
    const keyInfo = h('span', { class: 'hint' });
    const drawKey = (pp) => { keyInfo.textContent = pp.ai_key ? '使用我的金鑰（' + (MODELS.find((m) => m[0] === (pp.ai_model || 'claude-haiku-5-5')) || MODELS[0])[1].split('（')[0] + '）' : '還沒設定金鑰：可以按「免費：複製提示詞」'; };
    drawKey(p);
    const P = toPlaceholders(o.body);
    const hasBody = !!String(o.body || '').replace(/<[^>]+>/g, '').trim() || Object.keys(P.map).length > 0;
    const [bodyL, bodyChk] = BF.chk('也優化線上留言板內容（圖片影音位置保留）', hasBody && p.ai_body !== false);
    if (!hasBody) bodyL.style.display = 'none';
    const opts = () => ({ title: o.title, text: o.text, group: o.group, goals: [...picked], extra: extra.value.trim(), bodyPh: bodyChk.checked ? P.ph : '' });
    function show(res) {
      result.innerHTML = '';
      const t = BF.inp(res.title || o.title, { class: 'inp', id: 'ai-new-title' });
      const x = h('textarea', { class: 'inp', rows: 10, id: 'ai-new-text' }); x.value = res.text || '';
      let newBody = null, lost = 0;
      if (res.body && bodyChk.checked) { const r = fromPlaceholders(res.body, P.map); newBody = r.html; lost = r.lost; }
      const chk = h('div', {});
      const recheck = () => { chk.innerHTML = ''; chk.append(BF.aiCheckView(BF.aiCheck(t.value, x.value))); };
      t.addEventListener('input', recheck); x.addEventListener('input', recheck); recheck();
      const bodyView = newBody != null ? h('div', { class: 'ai-body ed-body', id: 'ai-new-body', html: newBody }) : null;
      result.append(h('h4', {}, '✨ AI 建議（可以再自己修改）'), BF.field('標題', t), BF.field('貼到 FB 的文字', x),
        bodyView ? h('div', { class: 'fld' }, h('span', {}, '線上留言板內容（預覽；套用後可以在編輯區再修改）'), bodyView,
          lost ? h('small', { class: 'hint' }, 'AI 漏掉 ' + lost + ' 個圖片影音，已放回最後面，請自己移到合適位置。') : null) : null,
        res.tips && res.tips.length ? h('div', { class: 'ai-tips' }, h('b', {}, '💡 AI 的建議'), h('ul', {}, res.tips.map((s) => h('li', {}, s)))) : null,
        h('b', {}, '🔍 發文前檢查'), chk,
        h('div', { class: 'row' }, h('div', { class: 'spacer' }),
          h('button', { class: 'btn', onclick: () => { o.onApply({ title: t.value.trim() }); BF.toast('已套用標題', 'ok'); } }, '只套用標題'),
          h('button', { class: 'btn', onclick: () => { o.onApply({ text: x.value }); BF.toast('已套用到「貼到 FB 的文字」', 'ok'); } }, '只套用 FB 文字'),
          newBody != null ? h('button', { class: 'btn', onclick: () => { o.onApply({ body: newBody }); BF.toast('已套用到線上留言板內容', 'ok'); } }, '只套用留言板內容') : null,
          h('button', { class: 'btn primary', id: 'ai-apply', onclick: () => { o.onApply(Object.assign({ title: t.value.trim(), text: x.value }, newBody != null ? { body: newBody } : {})); BF.toast('已套用，記得按「儲存」', 'ok'); dlg && dlg.click(); } }, '✔ 全部套用')));
      result.scrollIntoView({ block: 'nearest' });
    }
    async function run() {
      const pp = await BF.get('pref').catch(() => ({}));
      BF.api('pref', { ai_goals: [...picked], ai_body: bodyChk.checked }).catch(() => 0);
      if (!pp.ai_key) { if ((await BF.aiSettings()) !== 'save') return; return run(); }
      const bb = BF.busy('AI 優化中…（約 5～20 秒）');
      try { const op = opts(); show(await callClaude(pp.ai_key, pp.ai_model || 'claude-haiku-5-5', prompt(op), !!op.bodyPh)); } catch (e) { BF.err(e); } finally { bb.close(); }
    }
    async function free() {
      BF.api('pref', { ai_goals: [...picked] }).catch(() => 0);
      const text = prompt(opts());
      const ok = await BF.copyText(text).catch(() => false);
      const back = h('textarea', { class: 'inp', rows: 6, placeholder: '把 AI 網站的回覆整段貼在這裡', id: 'ai-paste' });
      const site = (n, u) => h('button', { class: 'btn sm', onclick: () => BF.openUrl(u) }, n);
      result.innerHTML = '';
      result.append(h('h4', {}, '🆓 免費方式'),
        h('ol', {}, h('li', {}, ok ? '提示詞已複製。' : '請先複製下面的提示詞。'), h('li', {}, '打開一個免費 AI 網站，在對話框貼上、送出：'),
          h('li', {}, '把 AI 的回覆整段複製，貼到下面，按「讀取結果」。')),
        h('div', { class: 'row' }, site('ChatGPT', 'https://chatgpt.com/'), site('Claude', 'https://claude.ai/new'), site('Gemini', 'https://gemini.google.com/app')),
        ok ? null : h('pre', { class: 'fb-preview' }, text),
        back, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { try { back.value = await BF.pasteText(); } catch (e) { BF.toast('請長按輸入框貼上', 'warn'); } } }, '📋 貼上'), h('div', { class: 'spacer' }),
          h('button', { class: 'btn primary', onclick: () => { const r = parseReply(back.value); if (!r) return BF.toast('請先貼上 AI 的回覆', 'warn'); show(r); } }, '讀取結果')));
    }
    let dlg = null;
    const done = BF.dialog({ title: '✨ AI 內容優化（發送前）', width: '720px', cls: 'ai-dlg', body: h('div', {},
      h('p', { class: 'hint', style: { marginTop: 0 } }, 'AI 會幫你潤飾標題、「貼到 FB 的文字」和線上留言板內容：語句柔和、態度誠懇、圖文並茂。圖片影片的檔案不會被改動，只會調整位置。結果可以先看、再修改，滿意才套用。'),
      h('b', {}, '想要怎麼優化？（可以選多個）'), goalBox, extra, bodyL,
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { class: 'btn primary', id: 'ai-run', onclick: run }, '🤖 用我的 Claude 金鑰優化'),
        h('button', { class: 'btn', id: 'ai-free', onclick: free }, '🆓 免費：複製提示詞'),
        h('button', { class: 'btn sm', onclick: async () => { await BF.aiSettings(); drawKey(await BF.get('pref').catch(() => ({}))); } }, '⚙ AI 設定')),
      keyInfo,
      h('details', { class: 'ai-pre' }, h('summary', {}, '🔍 先看「發文前檢查」（不用 AI、免費）'), BF.aiCheckView(BF.aiCheck(o.title, o.text))),
      result), buttons: [{ label: '關閉', value: null }] });
    setTimeout(() => { const w = document.querySelectorAll('.dlg-wrap'); dlg = w.length ? w[w.length - 1].querySelector('.dlg-head .x') : null; }, 0);
    return done;
  };
})();
