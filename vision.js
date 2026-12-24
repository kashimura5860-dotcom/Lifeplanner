/* ビジョン画面：理念・目的・宣言文・契約書・7分野の目標・100年史・やりたいこと100・長所カード・勝利リスト・思考拡張シート
 * 熊谷式の「毎日見返す」ため、ふだんは「読む」表示。書き換えは「直す」か、各行をタップ。 */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  let mode = 'read'; // read / learn / edit

  const items = (kind) =>
    LP.all('lists', (r) => r.kind === kind).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
  const ageAt = (y) => LP.ageInYear(y); // その年に迎える年齢
  const thisYear = () => +LP.today().slice(0, 4);
  const nl = (s) => U().esc(s).replace(/\n/g, '<br>');
  const nextOrder = (kind) => items(kind).reduce((m, r) => Math.max(m, r.order ?? 0), -1) + 1;

  // ---------- 今日画面の「見返し」カード ----------
  // 日付ごとに1つ、長所・勝利・やりたいことから選ぶ（同じ日は同じもの）
  LP.reflectCard = (date) => {
    const esc = U().esc;
    const pool = [
      ...items('strength').map((r) => ['長所', r.text]),
      ...items('win').map((r) => ['勝利', r.text]),
      ...items('wish').filter((r) => !r.done).map((r) => ['やりたいこと', r.text]),
    ];
    const y = +date.slice(0, 4);
    const next = items('history').filter((r) => +r.year >= y).sort((a, b) => a.year - b.year)[0];
    if (!pool.length && !next) return '';
    let h = 0;
    for (const c of date) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const pick = pool.length ? pool[h % pool.length] : null;
    return `<section class="reflect">
  <h2>今日の見返し<em><a href="#vision" class="link">ビジョンを開く</a></em></h2>
  ${pick ? `<p><span class="tag2">${pick[0]}</span>${esc(pick[1])}</p>` : ''}
  ${next ? `<p class="nx">次の節目：<b>${next.year}年（${ageAt(next.year)}歳）</b>${esc(next.text)}<small>${next.year - y ? `あと${next.year - y}年` : '今年'}</small></p>` : ''}
</section>`;
  };

  // ---------- 画面 ----------
  function render() {
    const { esc, principle, goalText, edition, editions } = U();
    const ed = edition();
    const eds = editions();
    const P = (k) => principle(k, ed);
    const view = U().view();

    const head = `
<header><div class="dnav"><h1>ビジョン・学び</h1></div>
  <div class="seg">${[['read', '読む'], ['learn', '学び'], ['edit', '直す']].map(([v, n]) => `<button class="${mode === v ? 'on' : ''}" data-act="vMode" data-v="${v}">${n}</button>`).join('')}</div>
  ${eds.length > 1 && mode !== 'learn' ? `<div class="seg">${eds.map((e) => `<button class="${e === ed ? 'on' : ''}" data-act="edition" data-v="${e}">${e}年版</button>`).join('')}</div>` : ''}
</header>`;

    if (mode === 'learn') {
      view.innerHTML = head + LP.learnView();
      return;
    }
    if (mode === 'edit') {
      view.innerHTML = head + `
<section>
  <h2>理念・ビジョン<em>${ed}年版</em></h2>
  ${LP.PRINCIPLE_KINDS.map((k) => `<label class="fl" for="p-${k.id}">${k.name}</label><textarea class="t" id="p-${k.id}" rows="${k.rows}" data-pin="${k.id}">${esc(P(k.id))}</textarea>`).join('')}
</section>
<section>
  <h2>7分野の目標<em>短期1年・中期1〜5年・長期5年以上</em></h2>
  ${LP.AREAS.map((a) => `<div class="area"><h3>${a.name}<span>${a.need}</span></h3>
    ${LP.HORIZONS.map((h) => `<label class="fl" for="g-${a.id}-${h.id}">${h.name}</label><textarea class="t" id="g-${a.id}-${h.id}" rows="2" data-gin="${a.id}:${h.id}">${esc(goalText(a.id, h.id, ed))}</textarea>`).join('')}
  </div>`).join('')}
</section>
<section>
  <h2>新しい年版を作る</h2>
  <p class="hint" style="margin:0 0 8px">いまの${ed}年版を写して、次の年の版を作ります。古い版はそのまま残ります。100年史・やりたいこと・長所・勝利リストは年版に関係なく1つです。</p>
  <div class="row"><input class="fld n" id="newEd" inputmode="numeric" value="${+ed + 1}" style="flex:1"><button class="btn pri" data-act="newEdition">作る</button></div>
</section>
<p class="hint" style="text-align:center;margin-top:16px">入力した内容は自動で保存されます。</p>`;
      return;
    }

    const vals = [['value_gratitude', '感謝'], ['value_sunao', '素直'], ['value_seijitsu', '誠実'], ['value_ai', '愛']].filter(([k]) => P(k));
    const fam = items('family');
    const hist = items('history').sort((a, b) => a.year - b.year);
    const ty = thisYear();
    const wishes = items('wish');
    const wDone = wishes.filter((w) => w.done).length;
    const strengths = items('strength');
    const wins = items('win');
    const mainM = LP.get('lists', 'mandala:main') || { center: '', cells: [] };
    const anyGoal = LP.AREAS.some((a) => LP.HORIZONS.some((h) => goalText(a.id, h.id, ed)));
    const famAges = (y) => fam.filter((f) => f.birthYear && y >= f.birthYear).map((f) => `${esc(f.text)}${y - f.birthYear}`).join('・');

    view.innerHTML = head + `
<nav class="jumps" aria-label="ビジョンの項目へ移動">
  ${[['vPurpose', '目的'], ['vValues', '理念'], ['vDecl', '宣言文'], ['vGoals', '7分野'], ['vHist', '100年史'], ['vWish', 'やりたいこと'], ['vStr', '長所'], ['vWin', '勝利'], ['vMan', 'マンダラ']]
    .map(([id, n]) => `<button data-act="jump" data-to="${id}">${n}</button>`).join('')}
</nav>

<section class="vhero" id="vPurpose">
  ${P('motto') ? `<p class="motto">${esc(P('motto'))}</p>` : ''}
  <p class="lbl">人生の目的</p><p class="big2">${nl(P('purpose')) || '<span class="empty">「直す」から入力</span>'}</p>
  ${P('vision') ? `<p class="lbl">人生のビジョン</p><p class="mid2">${nl(P('vision'))}</p>` : ''}
</section>

<section id="vValues">
  <h2>人生理念<em>${ed}年版</em></h2>
  ${vals.length ? `<div class="vals">${vals.map(([k, n]) => `<div><b>${n}</b><span>${nl(P(k))}</span></div>`).join('')}</div>` : '<p class="empty">「直す」から入力します。</p>'}
  ${P('reasons') ? `<p class="subh">成功すべき理由</p><p class="body">${nl(P('reasons'))}</p>` : ''}
  ${P('life') ? `<p class="subh">望む生活</p><p class="body">${nl(P('life'))}</p>` : ''}
  ${P('job') ? `<p class="subh">望む仕事</p><p class="body">${nl(P('job'))}</p>` : ''}
</section>

<section id="vDecl">
  <h2>自己宣言文<em>朝晩2回読む</em></h2>
  <p class="body">${nl(P('declaration')) || '<span class="empty">「直す」から入力</span>'}</p>
  ${P('contract') ? `<p class="subh">自分自身との契約書「私の目標」</p><p class="body contract">${nl(P('contract'))}</p>` : ''}
</section>

<section id="vGoals">
  <h2>7分野の目標<em>短期1年・中期1〜5年・長期5年以上</em></h2>
  ${anyGoal ? LP.AREAS.map((a) => `<div class="area"><h3>${a.name}<span>${a.need}</span></h3>
    ${LP.HORIZONS.map((h) => goalText(a.id, h.id, ed) ? `<div class="gl"><span>${h.name}</span><p>${nl(goalText(a.id, h.id, ed))}</p></div>` : '').join('')}</div>`).join('')
    : '<p class="empty">「直す」から入力します。</p>'}
</section>

<section id="vHist">
  <h2>自分100年史<em>いま ${LP.ageOn(LP.today())}歳</em></h2>
  ${fam.length ? `<div class="meta">${fam.map((f) => `<button class="chip" data-act="lsEdit" data-id="${f.id}">${esc(f.text)}${f.birthYear ? ` ${ty - f.birthYear}歳` : ''}</button>`).join('')}</div>` : ''}
  <ul class="hist">
    ${(() => {
      const rows = hist.map((r) => ({ r, y: +r.year }));
      if (!rows.some((x) => x.y === ty)) rows.push({ now: true, y: ty });
      rows.sort((a, b) => a.y - b.y || (a.now ? -1 : 1));
      return rows.map((x) => x.now
        ? `<li class="nowr"><span class="y n">${ty}</span><span class="a n">${ageAt(ty)}歳</span><span class="t">いま${famAges(ty) ? `<small>${famAges(ty)}</small>` : ''}</span></li>`
        : `<li class="${x.y < ty ? 'past' : x.y === ty ? 'cur' : ''}"><span class="y n">${x.y}</span><span class="a n">${ageAt(x.y)}歳</span><button class="t" data-act="lsEdit" data-id="${x.r.id}">${esc(x.r.text)}${famAges(x.y) ? `<small>${famAges(x.y)}</small>` : ''}</button></li>`).join('');
    })()}
  </ul>
  <div class="add3">
    <input id="add-history-y" class="n" type="number" inputmode="numeric" placeholder="年" aria-label="年（西暦）">
    <input id="add-history" placeholder="出来事・節目" aria-label="出来事・節目" enterkeyhint="done">
    <button data-act="lsAdd" data-k="history" aria-label="100年史に追加">＋</button>
  </div>
  <div class="row"><button class="btn" data-act="famAdd">家族を追加（年齢を並べる）</button></div>
</section>

<section id="vWish">
  <h2>やりたいこと100<em class="n">${wishes.length}/100・叶った ${wDone}</em></h2>
  ${wishes.length ? `<ul class="todo">${wishes.map((w) => `
    <li class="${w.done ? 'done' : ''}" style="grid-template-columns:32px minmax(0,1fr)">
      <button class="ck" data-act="lsDone" data-id="${w.id}" aria-label="${esc(w.text)}を${w.done ? '未達に戻す' : '叶ったにする'}"></button>
      <button class="tt" data-act="lsEdit" data-id="${w.id}">${esc(w.text)}</button>
    </li>`).join('')}</ul>` : '<p class="empty">まだありません。</p>'}
  <div class="add2" style="grid-template-columns:minmax(0,1fr) 48px">
    <input id="add-wish" placeholder="やりたいこと" aria-label="やりたいこと" enterkeyhint="done">
    <button data-act="lsAdd" data-k="wish" aria-label="やりたいことに追加">＋</button>
  </div>
</section>

<section id="vStr">
  <h2>長所カード<em class="n">${strengths.length}枚</em></h2>
  ${strengths.length ? `<div class="cards">${strengths.map((r) => `<button data-act="lsEdit" data-id="${r.id}">${esc(r.text)}</button>`).join('')}</div>` : '<p class="empty">まだありません。</p>'}
  <div class="add2" style="grid-template-columns:minmax(0,1fr) 48px">
    <input id="add-strength" placeholder="自分の長所" aria-label="自分の長所" enterkeyhint="done">
    <button data-act="lsAdd" data-k="strength" aria-label="長所を追加">＋</button>
  </div>
</section>

<section id="vWin">
  <h2>勝利リスト<em class="n">${wins.length}件</em></h2>
  ${wins.length ? `<ul class="gaps">${wins.map((r) => `<li><span class="tag">${r.date ? +r.date.slice(0, 4) : '★'}</span><button class="tt" data-act="lsEdit" data-id="${r.id}">${esc(r.text)}</button></li>`).join('')}</ul>` : '<p class="empty">まだありません。</p>'}
  <div class="add2" style="grid-template-columns:minmax(0,1fr) 48px">
    <input id="add-win" placeholder="成し遂げたこと・うれしかった成果" aria-label="勝利" enterkeyhint="done">
    <button data-act="lsAdd" data-k="win" aria-label="勝利リストに追加">＋</button>
  </div>
</section>

<section id="vMan">
  <h2>思考拡張シート<em>マスをタップして広げる</em></h2>
  <div class="mand">${[0, 1, 2, 3, 'c', 4, 5, 6, 7].map((i) => i === 'c'
    ? `<button class="c" data-act="manOpen" data-v="main">${esc(mainM.center) || '中心テーマ'}</button>`
    : `<button data-act="manOpen" data-v="${i}">${esc((mainM.cells || [])[i]) || '<span class="empty">＋</span>'}${filled(i) ? `<small class="n">${filled(i)}/8</small>` : ''}</button>`).join('')}</div>
</section>`;

    function filled(i) {
      const m = LP.get('lists', `mandala:${i}`);
      return m ? (m.cells || []).filter((c) => c && c.trim()).length : 0;
    }
  }

  // ---------- シート ----------
  function openItem(id) {
    const { esc, openSheet } = U();
    const r = LP.get('lists', id);
    if (!r) return;
    const K = LP.LIST_KINDS[r.kind];
    openSheet(`
      <h3>${K.name}を直す</h3>
      <label class="fl" for="lsT">${r.kind === 'family' ? '呼び名（例：妻・長男）' : '内容'}</label>
      ${r.kind === 'family' ? `<input class="fld" id="lsT" value="${esc(r.text)}">` : `<textarea class="t" id="lsT" rows="3">${esc(r.text)}</textarea>`}
      ${r.kind === 'history' ? `<label class="fl" for="lsY">年（西暦）</label><input class="fld n" id="lsY" type="number" inputmode="numeric" value="${r.year || ''}"><p class="hint" id="lsYa">${r.year ? ageAt(r.year) + '歳' : ''}</p>` : ''}
      ${r.kind === 'family' ? `<label class="fl" for="lsY">生まれた年（西暦）</label><input class="fld n" id="lsY" type="number" inputmode="numeric" value="${r.birthYear || ''}">` : ''}
      ${r.kind === 'win' ? `<label class="fl" for="lsD">いつ（任意）</label><input class="fld n" id="lsD" type="date" value="${r.date || ''}">` : ''}
      <div class="row"><button class="btn pri" data-act="lsSave" data-id="${r.id}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      <div class="row"><button class="btn dan" data-act="lsDel" data-id="${r.id}">削除</button></div>`);
  }

  function openMandala(v) {
    const { esc, openSheet } = U();
    const main = LP.get('lists', 'mandala:main') || { center: '', cells: [] };
    const isMain = v === 'main';
    const m = isMain ? main : LP.get('lists', `mandala:${v}`) || { cells: [] };
    const center = isMain ? main.center : (main.cells || [])[v] || '';
    const cell = (i) => `<textarea id="mc-${i}" rows="3" aria-label="マス${i + 1}">${esc((m.cells || [])[i])}</textarea>`;
    openSheet(`
      <h3>${isMain ? '中心テーマと8つのテーマ' : `「${esc(center) || 'テーマ'}」を広げる`}</h3>
      <p class="hint" style="margin:0 0 8px">${isMain ? '真ん中に人生の中心テーマ、まわりの8マスに大事なテーマを書きます。' : '真ん中のテーマを実現するための考え・行動を8つ書きます。'}</p>
      <div class="mand ed">${[0, 1, 2, 3, 'c', 4, 5, 6, 7].map((i) => i === 'c'
        ? `<textarea id="mc-c" rows="3" class="c" aria-label="中心">${esc(center)}</textarea>`
        : cell(i)).join('')}</div>
      <div class="row"><button class="btn pri" data-act="manSave" data-v="${v}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>`);
  }

  // ---------- 操作 ----------
  LP.acts = LP.acts || {};
  Object.assign(LP.acts, {
    vMode: (el) => { mode = el.dataset.v; U().render(); window.scrollTo(0, 0); },
    lsAdd: (el) => {
      const k = el.dataset.k, inp = U().$('add-' + k);
      const text = inp.value.trim();
      if (!text) return inp.focus();
      const f = { kind: k, text, order: nextOrder(k) };
      if (k === 'history') {
        const y = +U().$('add-history-y').value;
        if (!y || y < 1900 || y > 2100) { U().toast('西暦の年を入れてください'); return U().$('add-history-y').focus(); }
        f.year = y;
      }
      if (k === 'wish') f.done = false;
      if (k === 'win') f.date = LP.today();
      LP.add('lists', f);
      U().render();
      const again = U().$('add-' + k);
      if (again) again.focus();
    },
    lsEdit: (el) => openItem(el.dataset.id),
    lsSave: (el) => {
      const r = LP.get('lists', el.dataset.id);
      const patch = { text: U().$('lsT').value.trim() || r.text };
      if (r.kind === 'history') patch.year = +U().$('lsY').value || r.year;
      if (r.kind === 'family') patch.birthYear = +U().$('lsY').value || null;
      if (r.kind === 'win') patch.date = U().$('lsD').value || null;
      LP.update('lists', r.id, patch);
      U().closeSheet(); U().render();
    },
    lsDel: (el) => { LP.remove('lists', el.dataset.id); U().closeSheet(); U().render(); U().toast('削除しました'); },
    lsDone: (el) => {
      const r = LP.get('lists', el.dataset.id);
      LP.update('lists', r.id, { done: !r.done, doneAt: !r.done ? new Date().toISOString() : null });
      U().render();
      if (!r.done) U().toast('おめでとうございます。叶った印を付けました');
    },
    famAdd: () => {
      const r = LP.add('lists', { kind: 'family', text: '家族', birthYear: null, order: nextOrder('family') });
      openItem(r.id);
      setTimeout(() => { const t = U().$('lsT'); t.select(); }, 50);
    },
    manOpen: (el) => openMandala(el.dataset.v),
    manSave: (el) => {
      const v = el.dataset.v, $ = U().$;
      const cells = Array.from({ length: 8 }, (_, i) => $('mc-' + i).value.trim());
      const center = $('mc-c').value.trim();
      if (v === 'main') LP.upsert('lists', 'mandala:main', { kind: 'mandala', center, cells });
      else {
        LP.upsert('lists', `mandala:${v}`, { kind: 'mandala', cells });
        // 中心を書き換えたら、外側のテーマ名も合わせる
        const main = LP.get('lists', 'mandala:main') || { center: '', cells: [] };
        const mc = (main.cells || []).slice();
        while (mc.length < 8) mc.push('');
        if (mc[v] !== center) { mc[v] = center; LP.upsert('lists', 'mandala:main', { kind: 'mandala', center: main.center || '', cells: mc }); }
      }
      U().closeSheet(); U().render(); U().toast('保存しました');
    },
  });

  document.addEventListener('keydown', (ev) => {
    const m = ev.target.id && ev.target.id.match(/^add-(history|wish|strength|win)$/);
    if (m && ev.key === 'Enter' && !ev.isComposing) LP.acts.lsAdd({ dataset: { k: m[1] } });
  });

  LP.screens = LP.screens || {};
  LP.screens.vision = { render };
})();
