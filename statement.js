/* 利用明細（PayPay・カードアプリなど）の支払いを、一覧で確認してから出費に入れる
 * 行はスクショの読み取り（receipt.js）か、「日付,店名,金額」の貼り付け（お金の画面）から来る。
 * 同じ支払いがレシート・手入力・ウォレット・別の明細で入っていれば、足さずに照合の印だけを付ける */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => U().esc(s);
  const md = (d) => (d ? `${+d.slice(5, 7)}/${+d.slice(8)}` : '日付なし');

  /** 「日付,店名,金額」の行（タブ区切りも可）を読む */
  LP.statementRows = (text) => {
    const rows = [];
    let bad = 0;
    String(text || '').split(/\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
      const p = l.split(/[,\t]/).map((x) => x.trim());
      const m = (p[0] || '').match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
      const date = m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
      // 金額に桁区切りのカンマがあると列が割れるので、末尾の「1,200」をつなぎ直す
      let k = p.length - 1;
      while (k > 2 && /^\d{3}$/.test(p[k].replace(/円$/, '')) && /^[¥￥-]*\d{1,3}$/.test(p[k - 1])) k--;
      const amount = LP.parseAmount(p.slice(k).join(''));
      const payee = p.slice(1, k).join(' ');
      if (p.length < 3 || !date || LP.ymd(LP.parseYmd(date)) !== date || !amount) return bad++;
      rows.push({ service: '', payee, date, time: '', amount, spend: true, kindName: '', category: LP.guessCategory(payee) });
    });
    return { rows, bad };
  };

  // ---------- 照合 ----------
  const days = (a, b) => Math.abs((LP.parseYmd(a) - LP.parseYmd(b)) / 864e5);
  const same = (a, b) => a.normalize('NFKC').replace(/\s/g, '').toLowerCase() === b.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  const cardName = (r) => (r.service || $('pyCard')?.value.trim() || LP.setting('lastStatementCard') || 'カード').replace(/:/g, ' ');
  const extOf = (r) => `${cardName(r)}:${r.date}:${r.amount}:${r.payee}${r.time ? '@' + r.time : ''}`;
  /** その出費に付いている明細の印（カード・日付・時刻） */
  const marks = (e) => [
    e.source.kind === 'statement' && e.source.externalId, e.statementRef,
    ...Object.entries(e.refs || {}).filter(([k]) => k.startsWith('statement')).map(([, v]) => v),
  ].filter(Boolean).map((x) => {
    const [card, date, amount] = String(x).split(':');
    return { card, date, amount: +amount, time: (String(x).match(/@(\d\d:\d\d)(#\d+)?$/) || [])[1] || '' };
  });
  const timeOk = (a, b) => !a || !b || Math.abs(LP.toMin(a) - LP.toMin(b)) <= 2;

  let rows = [];
  /** 各行に state を付ける：new 新規 / match 登録済みの記録と同じ / done 取り込み済み / gone 前に消した / out 支出以外 */
  function classify() {
    const used = new Set();
    const E = LP.all('expenses');
    const take = (r, state, e) => { r.state = state; r.hit = e ? e.id : null; if (e) used.add(e.id); };
    rows.forEach((r) => { r.state = r.spend ? '' : 'out'; r.hit = null; });
    const live = () => rows.filter((r) => !r.state && r.date);
    // まず前回までに取り込んだ行を見つける（同じカード・日付・金額。店名は読み取りの揺れがあるので見ない）
    live().forEach((r) => {
      const e = E.find((x) => !used.has(x.id) && marks(x).some((m) => m.amount === r.amount && same(m.card, cardName(r)) && m.date === r.date && timeOk(m.time, r.time)));
      if (e) return take(r, 'done', e);
      const old = LP.findBySource('expenses', 'statement', extOf(r));
      if (old && old.deleted && !used.has(old.id)) take(r, 'gone', old);
    });
    live().forEach((r) => {
      if (r.split) return;
      const sim = (x) => U().sim(x.payee, r.payee);
      const C = E.filter((x) => {
        if (used.has(x.id) || +x.amount !== r.amount || days(x.date, r.date) > (r.time ? 1 : 2)) return false;
        const M = marks(x);
        if (!M.length) return true;
        // 別のカードの明細にも出る支払い（PayPayの支払い元がカードのときなど）は、店名が似ているか、店名がPayPayのときだけ
        return !M.some((m) => same(m.card, cardName(r))) && (sim(x) >= 0.3 || /paypay|ペイペイ/i.test(`${x.payee}|${r.payee}`.normalize('NFKC')));
      }).sort((a, b) => sim(b) - sim(a) || days(a.date, r.date) - days(b.date, r.date));
      if (C[0]) take(r, 'match', C[0]);
    });
    rows.forEach((r) => {
      if (!r.state) r.state = 'new';
      if (r.on == null || r.auto) { r.on = ['new', 'match'].includes(r.state) && !!r.date; r.auto = true; }
    });
  }

  // ---------- 確認画面 ----------
  const note = (r) => {
    if (!r.date) return '日付を読み取れませんでした。タップして入れてください';
    if (r.state === 'out') return `${esc(r.kindName)}なので、支出に数えません`;
    if (r.state === 'done') return '取り込み済み';
    if (r.state === 'gone') return '前に消した記録です';
    if (r.state === 'match') { const e = LP.get('expenses', r.hit); return `登録済みの記録と同じ支払い（${md(e.date)} ${esc(e.payee || '内容なし')}）<br><button class="link" data-act="pySplit" data-i="${rows.indexOf(r)}">別の支払いとして足す</button>`; }
    if (r.split) return `別の支払いとして足します <button class="link" data-act="pySplit" data-i="${rows.indexOf(r)}">戻す</button>`;
    return '';
  };
  const row = (r, i) => {
    const k = LP.KIND3.find((x) => x.id === r.kind3), n = note(r);
    return `<li class="${r.on ? '' : 'off'}">
      <div class="pyr"><input type="checkbox" data-py="on" data-i="${i}" ${r.on ? 'checked' : ''} aria-label="${esc(r.payee)}を入れる">
      <button class="k3 ${k.id} ${r.k3ok ? '' : 'tent'}" data-act="pyK3" data-i="${i}" aria-label="区分 ${k.name}">${k.short}</button>
      <button class="tt" data-act="pyEdit" data-i="${i}">${esc(r.payee || '（店名なし）')}<small>${md(r.date)} ${r.time} ${esc(r.category)}${r.kindName && r.spend ? '・' + esc(r.kindName) : ''}</small></button>
      <span class="amt n">${LP.yen(r.amount)}</span></div>
      ${n ? `<div class="st">${n}</div>` : ''}
      ${r.edit ? `<div class="two">
        <div><label class="fl" for="pyP">店名</label><input class="fld" id="pyP" value="${esc(r.payee)}"></div>
        <div><label class="fl" for="pyA">金額</label><input class="fld n" id="pyA" type="number" inputmode="numeric" value="${r.amount}"></div>
        <div><label class="fl" for="pyD">日付</label><input class="fld n" id="pyD" type="date" value="${r.date}"></div>
        <div><label class="fl" for="pyC">カテゴリ</label><select class="fld" id="pyC">${LP.CATEGORY_NAMES.map((c) => `<option ${c === r.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
      </div><div class="row"><button class="btn" data-act="pyEdit" data-i="${i}">この内容にする</button></div>` : ''}</li>`;
  };
  function foot() {
    const on = rows.filter((r) => r.on), add = on.filter((r) => r.state !== 'match');
    $('pySum').textContent = `追加 ${add.length}件（${LP.yen(add.reduce((s, r) => s + r.amount, 0))}）・照合 ${on.length - add.length}件・入れない ${rows.length - on.length}件`;
  }
  function draw() { classify(); $('pyL').innerHTML = rows.map(row).join(''); foot(); }

  /** 直している途中の行を取り込む。直せない値なら false */
  function applyEdit() {
    const r = rows.find((x) => x.edit);
    if (!r) return true;
    const amount = Math.abs(LP.parseAmount($('pyA').value)), date = $('pyD').value;
    if (!amount || !date) { U().toast(amount ? '日付を入れてください' : '金額を入れてください'); return false; }
    const category = $('pyC').value;
    if (category !== r.category && !r.k3ok) r.kind3 = LP.guessKind3(category, r.payee);
    Object.assign(r, { payee: $('pyP').value.trim(), amount, date, category, edit: false });
    return true;
  }

  LP.statementReview = (L) => {
    rows = L.map((r) => Object.assign({ kind3: LP.guessKind3(r.category, r.payee), k3ok: false }, r));
    const named = rows.every((r) => r.service);
    U().openSheet(`
      <h3>利用明細の内容を確認（${rows.length}件）</h3>
      ${named ? `<p class="hint" style="margin:0">${esc([...new Set(rows.map((r) => r.service))].join('・'))}</p>` : `<label class="fl" for="pyCard">アプリ・カードの名前</label><input class="fld" id="pyCard" value="${esc(LP.setting('lastStatementCard') || '')}" placeholder="例：PayPay">`}
      <p class="hint">チェックした支払いを入れます。行をタップすると直せます。</p>
      <ul class="pyl" id="pyL"></ul>
      <p class="hint" id="pySum" role="status"></p>
      <div class="row"><button class="btn pri" data-act="pySave">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>`);
    $('sheetIn').scrollTop = 0;
    draw();
  };

  function save() {
    if (!applyEdit()) return;
    draw();
    const on = rows.filter((r) => r.on);
    if (!on.length) return U().toast('入れる支払いにチェックを付けてください');
    if (on.some((r) => !r.date)) return U().toast('日付のない行があります。タップして入れてください');
    const c = { add: 0, match: 0 };
    on.forEach((r) => {
      const card = cardName(r);
      let ext = extOf(r);
      for (let n = 2; LP.findBySource('expenses', 'statement', ext); n++) ext = `${extOf(r)}#${n}`;
      const e = r.state === 'match' && LP.get('expenses', r.hit);
      if (e) {
        const key = marks(e).length ? `statement_${card}` : 'statement';
        LP.update('expenses', e.id, Object.assign(
          { refs: Object.assign({}, e.refs, { [key]: ext }), card: e.card || card, payee: e.payee || r.payee, time: e.time || (e.date === r.date ? r.time : '') },
          r.k3ok ? { kind3: r.kind3, kind3Confirmed: true } : {}));
        c.match++;
      } else {
        LP.add('expenses', { date: r.date, time: r.time, amount: r.amount, payee: r.payee, category: r.category, kind3: r.kind3, kind3Confirmed: r.k3ok, card, memo: '' }, { kind: 'statement', externalId: ext });
        c.add++;
      }
    });
    LP.setSetting('lastStatementCard', cardName(on[0]));
    rows = [];
    U().closeSheet(); U().render();
    U().toast(`追加${c.add}件・照合${c.match}件`);
  }

  Object.assign(LP.acts, {
    pyK3: (el) => {
      const r = rows[el.dataset.i];
      // 出費の一覧と同じ：1回目のタップで推測を確定、次から切り替え
      if (!r.k3ok) r.k3ok = true; else r.kind3 = LP.KIND3[(LP.KIND3.findIndex((k) => k.id === r.kind3) + 1) % 3].id;
      if (applyEdit()) draw();
    },
    pyEdit: (el) => { const r = rows[el.dataset.i], was = r.edit; if (!applyEdit()) return; r.edit = !was; draw(); },
    pySplit: (el) => { const r = rows[el.dataset.i]; if (!applyEdit()) return; r.split = !r.split; draw(); },
    pySave: save,
  });
  document.addEventListener('change', (ev) => {
    const el = ev.target;
    if (el.dataset.py === 'on') { const r = rows[el.dataset.i]; r.on = el.checked; r.auto = false; el.closest('li').classList.toggle('off', !r.on); foot(); }
    else if (el.id === 'pyCard' && !rows.some((r) => r.edit)) draw(); // 名前が変わると、取り込み済みかどうかも変わる
  });
})();
