/* レシートの写真から品目と金額を、利用明細のスクショ（PayPay・カードアプリなど）から支払いの一覧を、出費に登録する
 * 読み取りは2通り：
 *  1) 設定にAPIキーがあるとき：写真を縮めてClaude APIへ直接送る（写真は端末にも残さない）
 *  2) キーがないとき：Claudeアプリに写真を渡して読み取ってもらい、結果の文字を貼り付ける
 * 明細の一覧の確認と照合は statement.js。
 * どちらも確認画面で直してから保存する。1枚のレシート＝1件の出費で、品目は items に持つ
 * （カード明細・ウォレット決済とは合計金額で照合するため、品目ごとに出費を分けない） */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => U().esc(s);

  const MODEL = 'claude-opus-5-6';
  const API = 'https://api.anthropic.com/v1/messages';
  const MAX_EDGE = 2000; // 細かい字が読め、送る量も増えすぎない大きさ
  const MAX_PHOTOS = 6;
  const MAX_PARTS = 16; // 長い画像を分けた後の枚数

  const PAY_KINDS = { payment: '支払い', sent: '送金', charge: 'チャージ', received: '受け取り', refund: '返金・取消', other: '支出以外' };
  const isSpend = (k) => k === 'payment' || k === 'sent';

  const RULES = () => `画像から支払いを読み取ってください。今日は${LP.today()}です。
買い物のレシート・領収書の写真は receipts に、PayPayやカードアプリなどの利用明細・取引履歴のスクショは payments に入れます。該当がない方は空の配列にします。

共通：
- 縦に長いものは、上下が重なるように分けた画像になっていることがある。重なって写った行は二重に数えない。
- date は YYYY-MM-DD、time は HH:MM（24時間）。明細に年がないときは、今日以前でいちばん近い日付にする。
- category は次から1つ：${LP.CATEGORY_NAMES.join('、')}
- 読めない項目は推測せず null にする。

receipts（1枚のレシートで1件）：
- total は税込みの、実際に支払った合計（円）。お預り・お釣りは無視する。
- items は印字された順に1行ずつ。amount はその行の金額（数量をかけた後）。割引・ポイント利用はマイナスの行にする。
- 品目が税抜きで印字され、消費税が別に足されているときは「消費税」の行を足し、items の合計が total と合うようにする。内税の表示は行にしない。
- 品名の略称は、確実に分かるときだけ読みやすい名前に直す。分からないときは印字のまま書く。
- payment は支払方法（例：PayPay、iD、現金）。

payments（明細の1行で1件。画面に出ている行をすべて、上から順に）：
- service はアプリやカードの名前（例：PayPay、アメックス）。store は店名・相手の名前。
- amount は1件の金額（円、プラスの数）。月の合計・残高・獲得ポイントは件に数えない。
- kind は payment=店やサービスへの支払い、sent=人への送金、charge=残高へのチャージや口座からの入金、received=受け取り、refund=返金や取り消された支払い、other=その他。`;

  const nul = (type) => ({ type: [type, 'null'] });
  const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const list = (items) => ({ type: 'array', items });
  const SCHEMA = () => {
    const category = { type: 'string', enum: LP.CATEGORY_NAMES };
    return obj({
      receipts: list(obj({
        store: nul('string'), date: nul('string'), time: nul('string'), total: nul('integer'), payment: nul('string'), category,
        items: list(obj({ name: { type: 'string' }, amount: nul('integer') })),
      })),
      payments: list(obj({
        service: nul('string'), store: nul('string'), date: nul('string'), time: nul('string'), amount: nul('integer'),
        kind: { type: 'string', enum: Object.keys(PAY_KINDS) }, category,
      })),
    });
  };
  const PASTE_PROMPT = () => `${RULES()}

結果は次の形のJSONだけを返してください。
{"receipts":[{"store":"店名","date":"2027-01-05","time":"18:32","total":1080,"payment":"PayPay","category":"食費","items":[{"name":"牛乳","amount":238}]}],"payments":[{"service":"PayPay","store":"店名","date":"2027-01-05","time":"12:10","amount":850,"kind":"payment","category":"外食"}]}`;

  // ---------- 読み取り結果を整える ----------
  /** 金額。割引のマイナスを残す（LP.parseAmount は符号を落とす） */
  const signed = (v) => {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
    const s = String(v).normalize('NFKC').replace(/[,\s¥円]/g, '').replace(/^[▲△−ー]/, '-');
    return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(+s) : null;
  };
  const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && LP.ymd(LP.parseYmd(s)) === s;
  const sumItems = (L) => L.reduce((s, i) => s + (i.amount || 0), 0);

  const okTime = (s) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(s || '') ? s : '');
  const receiptsOf = (json) => {
    const L = Array.isArray(json) ? json : json && Array.isArray(json.receipts) ? json.receipts : json && Array.isArray(json.items) ? [json] : [];
    return L.filter((r) => r && typeof r === 'object').map((r) => {
      const items = (Array.isArray(r.items) ? r.items : [])
        .map((i) => ({ name: String((i && i.name) || '').trim(), amount: signed(i && i.amount) }))
        .filter((i) => i.name || i.amount != null);
      const payee = String(r.store || '').trim();
      const category = LP.CATEGORY_NAMES.includes(r.category) ? r.category : LP.guessCategory(payee);
      return {
        payee, items, category,
        date: okDate(r.date) ? r.date : '',
        time: okTime(r.time),
        amount: signed(r.total) ?? sumItems(items),
        card: String(r.payment || '').trim(),
        kind3: LP.guessKind3(category, payee),
      };
    }).filter((r) => r.amount || r.items.length);
  };
  const paymentsOf = (json) => (json && Array.isArray(json.payments) ? json.payments : []).filter((r) => r && typeof r === 'object').map((r) => {
    const service = String(r.service || '').trim(), kind = PAY_KINDS[r.kind] ? r.kind : 'payment';
    const payee = String(r.store || '').trim() || (kind === 'payment' ? service : PAY_KINDS[kind]);
    return {
      service, payee, kind, spend: isSpend(kind), kindName: kind === 'payment' ? '' : PAY_KINDS[kind],
      date: okDate(r.date) ? r.date : '', time: okTime(r.time), amount: Math.abs(signed(r.amount) || 0),
      category: LP.CATEGORY_NAMES.includes(r.category) ? r.category : LP.guessCategory(payee),
    };
  }).filter((r) => r.amount);
  LP.receiptNormalize = (json) => ({ receipts: receiptsOf(json), payments: paymentsOf(json) });
  const count = (R) => R.receipts.length + R.payments.length;

  /** Claudeの返事の文字からJSONの部分を取り出す（前後の説明や ``` は捨てる）。「日付,店名,金額」の行も受け付ける */
  LP.receiptParseText = (text) => {
    const t = String(text || '');
    const a = t.search(/[{[]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (a < 0 || b < a) return { receipts: [], payments: LP.statementRows(t).rows };
    try { return LP.receiptNormalize(JSON.parse(t.slice(a, b + 1).replace(/[“”]/g, '"'))); } catch (e) { return { receipts: [], payments: [] }; }
  };

  // ---------- 写真 → Claude ----------
  // 縦に長い画像（つなげたスクショ・長いレシート）は、縮めると字がつぶれるので上下を重ねて分ける
  const cuts = (w, h) => {
    if (h <= w * 2.5) return [[0, h]];
    const len = w * 2, step = w * 1.75, out = [];
    for (let y = 0; ; y += step) {
      if (y + len >= h) { out.push([Math.max(0, h - len), len]); return out; }
      out.push([y, len]);
    }
  };
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth;
        const parts = cuts(w, img.naturalHeight).map(([y, h]) => {
          const k = Math.min(1, MAX_EDGE / Math.max(w, h));
          const c = document.createElement('canvas');
          c.width = Math.round(w * k);
          c.height = Math.round(h * k);
          c.getContext('2d').drawImage(img, 0, y, w, h, 0, 0, c.width, c.height); // 向きはブラウザが直して描く
          return c.toDataURL('image/jpeg', 0.85).split(',')[1];
        });
        URL.revokeObjectURL(url);
        resolve(parts);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('写真を開けませんでした')); };
      img.src = url;
    });
  }

  const apiError = (status, j) => {
    const type = (j && j.error && j.error.type) || '', msg = (j && j.error && j.error.message) || '';
    if (status === 401) return 'APIキーが正しくありません。設定で入れ直してください';
    if (status === 402 || type === 'billing_error' || /credit balance/i.test(msg)) return 'APIの残高が足りません。Claude Consoleで追加してください';
    if (status === 403) return 'このAPIキーでは使えません。Claude Consoleで権限を確かめてください';
    if (status === 429) return '回数か金額の上限に達しています。少し待つか、Claude Consoleで上限を確かめてください';
    if (status >= 500) return 'Claudeが混み合っています。少し待ってからもう一度押してください';
    return `読み取れませんでした（${status}${msg ? '：' + msg : ''}）`;
  };

  async function readPhotos(images) {
    let r;
    try {
      r = await fetch(API, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': LP.setting('claudeKey'),
          'anthropic-version': '2026-10-21',
          'anthropic-beta': 'server-side-fallback-2026-07-01',
          'anthropic-dangerous-direct-browser-access': 'true', // 本人の端末にある本人のキーなので、ブラウザから直接呼ぶ
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 16000,
          fallbacks: 'default',
          output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA() } },
          messages: [{
            role: 'user',
            content: [
              ...images.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
              { type: 'text', text: RULES() },
            ],
          }],
        }),
      });
    } catch (e) { throw new Error('つながりません。電波のよい所でもう一度押してください'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(apiError(r.status, j));
    if (!j || j.stop_reason !== 'end_turn') throw new Error('最後まで読み取れませんでした。もう一度押すか、写真を分けてください');
    const text = (j.content || []).filter((b) => b.type === 'text').pop();
    let out;
    try { out = JSON.parse(text.text); } catch (e) { throw new Error('読み取り結果が崩れていました。もう一度押してください'); }
    return LP.receiptNormalize(out);
  }

  // ---------- 画面 ----------
  let job = 0;        // 閉じた後に届いた結果を捨てるための番号
  let images = [];    // やり直し用。シートを閉じるか読み終えたら捨てる
  let queue = [], qi = 0; // 確認待ちのレシート
  let payments = [];      // 確認待ちの明細。レシートを保存した後に照合する
  let form = null;    // { id: 直す出費（なければ新規）, items }

  const open = (html) => { $('sheetIn').innerHTML = html; $('sheet').classList.add('open'); $('sheetIn').scrollTop = 0; };
  const reset = () => { job++; images = []; queue = []; payments = []; qi = 0; form = null; };
  const close = () => { reset(); U().closeSheet(); };

  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept: 'image/*', multiple: true, hidden: true, id: 'rcFile' });
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = ''; // 同じ写真をもう一度選べるように
    if (!files.length) return;
    if (files.length > MAX_PHOTOS) return U().toast(`写真は一度に${MAX_PHOTOS}枚までです`);
    reset();
    const my = job;
    busy(files.length);
    try {
      const L = [];
      for (const f of files) L.push(...await shrink(f));
      if (my !== job) return;
      if (L.length > MAX_PARTS) return failed('画像が長すぎます。何回かに分けて選んでください');
      images = L;
    } catch (e) { return my === job && failed(e.message); }
    run();
  });

  const busy = (n) => open(`
    <h3>読み取っています…</h3>
    <p class="hint" role="status">画像${n}枚。10〜30秒ほどかかります。</p>
    <div class="row"><button class="btn" data-act="rcClose">やめる</button></div>`);
  const failed = (msg) => open(`
    <h3>読み取れませんでした</h3>
    <p>${esc(msg)}</p>
    <div class="row">${images.length ? '<button class="btn pri" data-act="rcRetry">もう一度</button>' : ''}<button class="btn" data-act="rcPick">写真を選び直す</button></div>
    <div class="row"><button class="btn" data-act="rcManual">手で入力する</button><button class="btn" data-act="rcClose">閉じる</button></div>`);

  async function run() {
    const my = ++job;
    busy(images.length);
    try {
      const L = await readPhotos(images);
      if (my !== job) return;
      if (!count(L)) return failed('支払いが見つかりませんでした。レシートは明るい所で全体が入るように撮り、明細は日付・店名・金額が見える画面を選んでください');
      images = [];
      start(L);
    } catch (e) { if (my === job) failed(e.message); }
  }

  function start(R) {
    queue = R.receipts; payments = R.payments; qi = 0;
    if (queue.length) openForm(queue[0], null); else toPayments();
  }
  function toPayments() { const L = payments; reset(); LP.statementReview(L); }

  const openPaste = () => open(`
    <h3>レシート・利用明細を読み取る</h3>
    <p class="hint" style="margin:0">APIキーを設定していないので、Claudeアプリに読み取ってもらいます。</p>
    <ol class="rcst">
      <li><button class="btn sm" data-act="rcCopy">依頼文をコピー</button></li>
      <li>Claudeアプリに依頼文を貼り、レシートの写真や、PayPayなどの明細のスクショを付けて送る</li>
      <li>返ってきた文字をコピーして、下に貼る</li>
    </ol>
    <textarea class="t" id="rcTx" rows="5" placeholder='{"receipts":[…],"payments":[…]}' aria-label="Claudeの返事"></textarea>
    <div class="row"><button class="btn pri" data-act="rcPaste">内容を確認する</button><button class="btn" data-act="rcClose">閉じる</button></div>
    <div class="row"><button class="btn" data-act="rcManual">手で入力する</button></div>
    <p class="hint">設定の「レシート・利用明細・食事の読み取り」にAPIキーを入れると、写真やスクショを選ぶだけで読み取れます。</p>`);

  /** 同じ支払いらしい記録（同じ金額・前後2日・品目なし）。見つかったら新しく足さず、そこに品目を付ける */
  const twin = (amount, date) => {
    if (!amount || !okDate(date)) return null;
    const dd = (e) => Math.abs((LP.parseYmd(e.date) - LP.parseYmd(date)) / 864e5);
    return LP.all('expenses', (e) => !(e.items || []).length && +e.amount === amount && dd(e) <= 2).sort((a, b) => dd(a) - dd(b))[0] || null;
  };

  const itemRow = (it) => `<li>
    <input class="fld" data-rc="name" value="${esc(it.name)}" placeholder="品名" aria-label="品名">
    <input class="fld n" data-rc="amount" type="number" value="${it.amount ?? ''}" placeholder="金額" aria-label="金額">
    <button class="rcx" data-act="rcDelItem" aria-label="この品目を消す">×</button></li>`;

  function openForm(r, id) {
    form = { id, time: r.time || '', card: r.card || '' };
    open(`
      <h3>${id ? 'レシートの明細を直す' : `レシートの内容を確認${queue.length > 1 ? `（${qi + 1}/${queue.length}）` : ''}`}</h3>
      <label class="fl" for="rcP">店名</label><input class="fld" id="rcP" value="${esc(r.payee)}">
      <div class="two">
        <div><label class="fl" for="rcA">合計（税込）</label><input class="fld n" id="rcA" data-rc="total" type="number" inputmode="numeric" value="${r.amount || ''}"></div>
        <div><label class="fl" for="rcD">日付</label><input class="fld n" id="rcD" data-rc="date" type="date" value="${r.date || U().cur()}"></div>
      </div>
      ${id || r.date ? '' : '<p class="hint">日付を読み取れなかったので、表示中の日を入れています。</p>'}
      <label class="fl">品目と金額</label>
      <ul class="rcit" id="rcL">${(r.items || []).map(itemRow).join('')}</ul>
      <button class="link" data-act="rcAddItem">＋ 品目を足す</button>
      <p class="hint" id="rcSum"></p>
      <label class="fl" for="rcC">カテゴリ</label>
      <select class="fld" id="rcC">${LP.CATEGORY_NAMES.map((c) => `<option ${c === r.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <label class="fl">区分</label>
      <div class="seg l" id="eK">${LP.KIND3.map((k) => `<button class="${k.id === r.kind3 ? 'on' : ''}" data-act="pickK3" data-v="${k.id}">${k.name}</button>`).join('')}</div>
      ${r.card ? `<p class="hint">支払い：${esc(r.card)}</p>` : ''}
      <p class="hint warn" id="rcDup"></p>
      <div id="rcTwin"></div>
      <div class="row"><button class="btn pri" data-act="rcSave">保存</button><button class="btn" data-act="${queue.length > 1 ? 'rcSkip' : 'rcClose'}">${queue.length > 1 ? 'これは入れない' : '閉じる'}</button></div>`);
    $('sheetIn').dataset.k3 = r.kind3;
    check();
  }

  const readItems = () => [...$('rcL').children].map((li) => ({
    name: li.querySelector('[data-rc=name]').value.trim(), amount: signed(li.querySelector('[data-rc=amount]').value),
  })).filter((i) => i.name || i.amount != null);

  /** 合計と品目のずれ、二重登録の候補を出す */
  function check() {
    const items = readItems(), total = signed($('rcA').value) || 0, sum = sumItems(items);
    const s = $('rcSum');
    s.classList.toggle('warn', !!items.length && sum !== total);
    s.innerHTML = !items.length ? '' : sum === total ? `品目の合計 ${LP.yen(sum)}（合計と一致）`
      : `品目の合計 ${LP.yen(sum)}。レシートの合計と ${LP.yen(Math.abs(total - sum))} 違います。<button class="link" data-act="rcUseSum">合計を${LP.yen(sum)}にする</button>`;
    const again = !form.id && LP.all('expenses', (e) => (e.items || []).length && +e.amount === total && e.date === $('rcD').value)[0];
    $('rcDup').textContent = again ? `同じ日・同じ金額のレシートがすでにあります（${again.payee || '店名なし'}）。二重に入れていないか確かめてください。` : '';
    const t = form.id ? null : twin(total, $('rcD').value);
    if ((t && t.id) === form.twin) return;
    form.twin = t ? t.id : undefined;
    $('rcTwin').innerHTML = t ? `<label class="sw"><input type="checkbox" id="rcMerge" checked> <span>すでにある記録に品目を付ける（二重に数えない）<br><small>${+t.date.slice(5, 7)}/${+t.date.slice(8)} ${esc(t.payee || '（内容なし）')} ${LP.yen(t.amount)}</small></span></label>` : '';
  }

  function next(msg) {
    if (++qi < queue.length) { openForm(queue[qi], null); if (msg) U().toast(msg); return; }
    if (payments.length) { U().render(); toPayments(); } else { close(); U().render(); }
    if (msg) U().toast(msg);
  }

  function save() {
    const amount = signed($('rcA').value), items = readItems(), date = $('rcD').value;
    if (!amount || amount < 0) { U().toast('合計を入れてください'); return $('rcA').focus(); }
    if (!okDate(date)) { U().toast('日付を入れてください'); return $('rcD').focus(); }
    const f = { amount, date, payee: $('rcP').value.trim(), category: $('rcC').value, kind3: $('sheetIn').dataset.k3, kind3Confirmed: true, items };
    const merge = form.twin && $('rcMerge') && $('rcMerge').checked ? LP.get('expenses', form.twin) : null;
    if (form.id) LP.update('expenses', form.id, f);
    else if (merge) LP.update('expenses', merge.id, Object.assign(f, { date: merge.date, payee: f.payee || merge.payee, time: merge.time || form.time, card: merge.card || form.card }));
    else LP.add('expenses', Object.assign(f, { time: form.time, card: form.card, memo: '' }), { kind: 'receipt' });
    next(merge ? '品目を付けました' : form.id ? '直しました' : '出費を入れました');
  }

  Object.assign(LP.acts, {
    rcStart: () => { if (LP.setting('claudeKey')) input.click(); else { reset(); openPaste(); } },
    rcPick: () => input.click(),
    rcRetry: () => run(),
    rcClose: close,
    rcCopy: async () => {
      try { await navigator.clipboard.writeText(PASTE_PROMPT()); U().toast('コピーしました。Claudeアプリに貼り付けてください'); }
      catch (e) { $('rcTx').value = PASTE_PROMPT(); $('rcTx').select(); U().toast('自動でコピーできません。枠の文字をコピーしてください'); }
    },
    rcPaste: () => {
      const L = LP.receiptParseText($('rcTx').value);
      if (!count(L)) return U().toast('読み取れません。返事の文字を全部貼り付けてください');
      start(L);
    },
    rcManual: () => { reset(); start({ receipts: [{ payee: '', items: [{ name: '', amount: null }], category: 'その他', kind3: 'consume', date: U().cur() }], payments: [] }); },
    rcAddItem: () => { $('rcL').insertAdjacentHTML('beforeend', itemRow({ name: '', amount: null })); $('rcL').lastElementChild.querySelector('input').focus(); },
    rcDelItem: (el) => { el.closest('li').remove(); check(); },
    rcUseSum: () => { $('rcA').value = sumItems(readItems()); check(); },
    rcSkip: () => next(),
    rcSave: save,
    rcEdit: (el) => { reset(); const e = LP.get('expenses', el.dataset.id); openForm(Object.assign({}, e, { items: (e.items || []).length ? e.items : [{ name: '', amount: null }] }), e.id); },
  });
  document.addEventListener('input', (ev) => { if (ev.target.dataset && ev.target.dataset.rc && form && $('rcL')) check(); });
  LP.claudeKit = { shrink, apiError }; // 食事の計算（food.js）でも使う
  // シートの外側をタップして閉じたときも、読み取り中の写真や結果を捨てる
  document.addEventListener('click', (ev) => { if (ev.target.id === 'sheet') reset(); });
})();
