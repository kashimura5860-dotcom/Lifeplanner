/* 学びメモ：研修・読書の学びを記録し、すぐ検索して引き出す。AIの要約・分類はフェーズ4で足す。
 * 記録はどの画面からも右下の「＋学び」で。一覧と検索はビジョン画面の「学び」。 */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const esc = (s) => U().esc(s);
  let q = '';
  let area = '';

  LP.LEARN_TYPES = [
    { id: 'book', name: '読書' },
    { id: 'training', name: '研修・セミナー' },
    { id: 'person', name: '人から' },
    { id: 'other', name: 'その他' },
  ];
  const typeName = (id) => (LP.LEARN_TYPES.find((t) => t.id === id) || LP.LEARN_TYPES[3]).name;
  const all = () => LP.all('learnings').sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.createdAt.localeCompare(a.createdAt));
  const md = (d) => (d ? `${+d.slice(0, 4)}/${+d.slice(5, 7)}/${+d.slice(8)}` : '');
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKC');

  function hits() {
    const words = norm(q).split(/\s+/).filter(Boolean);
    return all().filter((r) => {
      if (area && !(r.areaIds || []).includes(area)) return false;
      const hay = norm([r.title, r.origin, r.body, r.actions, (r.tags || []).join(' ')].join(' '));
      return words.every((w) => hay.includes(w));
    });
  }

  function listHtml() {
    const H = hits();
    const words = norm(q).split(/\s+/).filter(Boolean);
    const snip = (r) => {
      const b = String(r.body || '');
      if (!words.length) return b.slice(0, 90) + (b.length > 90 ? '…' : '');
      const i = norm(b).indexOf(words[0]);
      return i < 0 ? b.slice(0, 90) : (i > 30 ? '…' : '') + b.slice(Math.max(0, i - 30), i + 60) + '…';
    };
    return H.length
      ? H.map((r) => `<button class="lcard" data-act="lnEdit" data-id="${r.id}">
          <small class="n">${md(r.date)}・${typeName(r.type)}${r.origin ? `・${esc(r.origin)}` : ''}</small>
          <b>${esc(r.title || '（無題）')}</b>
          ${r.body ? `<span>${esc(snip(r))}</span>` : ''}
          ${r.actions ? `<span class="act">→ ${esc(r.actions)}</span>` : ''}
          ${(r.areaIds || []).length ? `<span class="tg">${r.areaIds.map((a) => (LP.area(a) || {}).name).filter(Boolean).join('・')}</span>` : ''}
        </button>`).join('')
      : `<p class="empty">${q || area ? '見つかりませんでした。' : 'まだありません。右下の「＋学び」から記録します。'}</p>`;
  }

  /** ビジョン画面「学び」の中身 */
  LP.learnView = () => {
    const L = all();
    const y = LP.yearKey(LP.today());
    const books = L.filter((r) => r.type === 'book' && (r.date || '').startsWith(y));
    const titles = new Set(books.map((r) => r.origin || r.title));
    return `
<section>
  <h2>学びメモ<em class="n">${L.length}件・${y}年の読書 ${titles.size}冊</em></h2>
  <input class="fld" type="search" id="lnQ" data-lin="learnq:" value="${esc(q)}" placeholder="キーワードで探す（例：採用 任せる）" aria-label="学びを探す">
  <div class="jumps" style="margin:8px 0 0;padding:0">
    <button class="${area ? '' : 'on'}" data-act="lnArea" data-v="">すべて</button>
    ${LP.AREAS.map((a) => `<button class="${area === a.id ? 'on' : ''}" data-act="lnArea" data-v="${a.id}">${a.name}</button>`).join('')}
  </div>
</section>
<div id="lnList" class="llist">${listHtml()}</div>
<p class="hint" style="text-align:center;margin-top:12px">AIによる要約・分類・「〇〇について学んだことは？」への回答はフェーズ4で付けます。</p>`;
  };

  LP.onInput = LP.onInput || {};
  LP.onInput.learnq = (el) => {
    q = el.value;
    const box = U().$('lnList');
    if (box) box.innerHTML = listHtml();
  };

  function sheet(id) {
    const r = id ? LP.get('learnings', id) : { date: LP.today(), type: 'book', areaIds: [] };
    U().openSheet(`
      <h3>学び${id ? 'を直す' : 'を記録'}</h3>
      <label class="fl" for="lT">ひとことで</label><input class="fld" id="lT" value="${esc(r.title || '')}" placeholder="例：任せるときは目的と期限だけ渡す">
      <div class="two">
        <div><label class="fl" for="lY">種類</label><select class="fld" id="lY">${LP.LEARN_TYPES.map((t) => `<option value="${t.id}" ${r.type === t.id ? 'selected' : ''}>${t.name}</option>`).join('')}</select></div>
        <div><label class="fl" for="lD">日付</label><input class="fld n" id="lD" type="date" value="${r.date || LP.today()}"></div>
      </div>
      <label class="fl" for="lO">出典（書名・著者・研修名・人）</label><input class="fld" id="lO" value="${esc(r.origin || '')}">
      <label class="fl" for="lB">内容<span style="font-weight:400">（キーボードのマイクで話しても可）</span></label><textarea class="t" id="lB" rows="5">${esc(r.body || '')}</textarea>
      <label class="fl" for="lA">明日から使える行動</label><textarea class="t" id="lA" rows="2">${esc(r.actions || '')}</textarea>
      <label class="fl">分野</label>
      <div class="cards" id="lAr">${LP.AREAS.map((a) => `<button type="button" class="${(r.areaIds || []).includes(a.id) ? 'on' : ''}" data-act="lnTog" data-v="${a.id}">${a.name}</button>`).join('')}</div>
      <div class="row"><button class="btn pri" data-act="lnSave" data-id="${id || ''}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      ${id ? `<div class="row"><button class="btn" data-act="lnTodo" data-id="${id}">行動を今日のToDoへ</button><button class="btn dan" data-act="lnDel" data-id="${id}">削除</button></div>` : ''}`);
    if (!id) setTimeout(() => U().$('lT').focus(), 50);
  }

  LP.acts = LP.acts || {};
  Object.assign(LP.acts, {
    lnNew: () => sheet(null),
    lnEdit: (el) => sheet(el.dataset.id),
    lnTog: (el) => el.classList.toggle('on'),
    lnArea: (el) => { area = el.dataset.v; U().render(); },
    lnSave: (el) => {
      const $ = U().$;
      const f = {
        title: $('lT').value.trim(), type: $('lY').value, date: $('lD').value || LP.today(), origin: $('lO').value.trim(),
        body: $('lB').value.trim(), actions: $('lA').value.trim(),
        areaIds: [...document.querySelectorAll('#lAr button.on')].map((b) => b.dataset.v),
      };
      if (!f.title && !f.body) return $('lT').focus();
      if (!f.title) f.title = f.body.split('\n')[0].slice(0, 40);
      if (el.dataset.id) LP.update('learnings', el.dataset.id, f);
      else LP.add('learnings', Object.assign({ summary: '', tags: [] }, f));
      U().closeSheet(); U().render(); U().toast('学びを保存しました');
    },
    lnDel: (el) => { LP.remove('learnings', el.dataset.id); U().closeSheet(); U().render(); U().toast('削除しました'); },
    lnTodo: (el) => {
      const r = LP.get('learnings', el.dataset.id);
      const text = (U().$('lA').value || r.actions || r.title).trim();
      LP.add('todos', { date: LP.today(), priority: 'B1', text, minutes: 0, done: false, areaId: (r.areaIds || [])[0] || null, fromLearning: r.id });
      U().closeSheet(); U().toast('今日のToDo（B1）に入れました');
    },
  });
})();
