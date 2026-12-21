/* 計画画面の「計画」側：週（目標・確定予定・第2領域・5欲求・3週先）、月（目標・大きな予定・テーマ×日）、年（年間行動計画・良い計画の10項目）
 * 振り返り側（積み上げ・週の振り返り・月の5問）は app.js の renderReview。 */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const esc = (s) => U().esc(s);

  const NEEDS = [
    { id: 'survival', name: '生存', areas: '健康・体力' },
    { id: 'love', name: '愛と所属', areas: '人間関係・家族' },
    { id: 'power', name: '力', areas: '仕事・能力開発' },
    { id: 'freedom', name: '自由', areas: '経済・蓄財' },
    { id: 'fun', name: '楽しみ', areas: '趣味・教養' },
  ];
  // 手帳「良い計画の10項目」
  LP.GOOD_PLAN = [
    'アチーブメントゾーンに入っていること（現実的で達成可能な目標から）',
    'あなたの管理下にあること',
    'プロセスを管理できるものであること（具体的に、詳細に）',
    '即、取り組めるものであること',
    '長期計画と短期計画に一貫性があること',
    '習慣、習性となるもので、繰り返すものであること',
    '到達点ではなくプロセスに焦点を合わせたものであること',
    '何かを「やめる」ではなく「する」プランであること',
    '社会正義に反していないものであること',
    '基本的欲求と願望を満たすものであること',
  ];

  const txt = (id) => (LP.get('plans', id) || {}).text || '';
  const field = (id, level, period, kind, label, ph, rows = 2) =>
    `<label class="fl" for="f-${id}">${label}</label><textarea class="t" id="f-${id}" rows="${rows}" placeholder="${ph || ''}" data-lin="plan:${id}" data-lv="${level}" data-pd="${period}" data-kd="${kind}">${esc(txt(id))}</textarea>`;
  const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  const dur = (b) => LP.toMin(b.end) - LP.toMin(b.start);
  const items = (level, period, kind) =>
    LP.all('plans', (p) => p.level === level && p.period === period && p.kind === kind).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.date || '').localeCompare(String(b.date || '')) || a.createdAt.localeCompare(b.createdAt));
  const areaSel = (id, v) => `<select class="fld" id="${id}"><option value="">分野なし</option>${LP.AREAS.map((a) => `<option value="${a.id}" ${v === a.id ? 'selected' : ''}>${a.name}</option>`).join('')}</select>`;
  const gantt = (rows, max, ticks, todayPos) => `<div class="gantt">${rows.map((r) => `
    <button class="gl2" data-act="${r.act}" data-id="${r.id}"><span>${esc(r.label)}</span></button>
    <div class="tr">${r.spans.map(([a, b]) => `<i class="${r.focus ? 'k' : ''}" style="left:${((a - 1) / max) * 100}%;width:${((b - a + 1) / max) * 100}%"></i>`).join('')}${todayPos ? `<b style="left:${((todayPos - 0.5) / max) * 100}%"></b>` : ''}</div>`).join('')}
    <span></span><div class="ax">${ticks.map(([t, l]) => `<span style="left:${((t - 0.5) / max) * 100}%">${l}</span>`).join('')}</div></div>`;

  LP.onInput = LP.onInput || {};
  LP.onInput.plan = (el) => {
    const id = el.dataset.lin.slice(5);
    LP.upsert('plans', id, { level: el.dataset.lv, period: el.dataset.pd, kind: el.dataset.kd, text: el.value });
  };

  // ---------- 週 ----------
  function weekBody(key, dates) {
    const { periodFocus, periodKey } = U();
    const ws = LP.setting('weekStart');
    const plansOf = (d) => LP.all('blocks', (b) => b.date === d && b.lane === 'plan').sort((a, b) => a.start.localeCompare(b.start));
    const q2 = items('week', key, 'q2');
    const byNeed = {};
    dates.forEach((d) => plansOf(d).forEach((b) => { const a = LP.area(b.areaId); if (a) byNeed[a.need] = (byNeed[a.need] || 0) + dur(b); }));
    const needMax = Math.max(1, ...Object.values(byNeed));
    const n1 = LP.addDays(key, 7), n2 = LP.addDays(key, 14);
    const wk = (k) => `${md(k)}〜${md(LP.addDays(k, 6))}`;
    return `
<section class="focus">
  <h2>今週の最重点<em>日曜10分で決める</em></h2>
  <textarea rows="2" data-pf="week:${key}" placeholder="この週いちばん大事なこと">${esc(periodFocus('week', key))}</textarea>
</section>

<section>
  <h2>今週の目標</h2>
  ${field(`week:${key}:goal`, 'week', key, 'goal', '何を・どこまで', '例：予算の数字を幹部と握る／ジム2回／英語5日')}
</section>

<section>
  <h2>確定予定<em>日をタップで今日画面へ</em></h2>
  <ul class="wk">${dates.map((d) => { const P = plansOf(d); const x = LP.parseYmd(d);
    return `<li class="${d === LP.today() ? 'tdy' : ''}"><button data-act="openDay" data-d="${d}"><span class="d n">${md(d)}<small>${LP.WD[x.getDay()]}</small></span><span class="ev2">${P.length ? P.map((b) => `<span class="${b.isFocus ? 'k' : ''}">${b.start} ${esc(b.title)}</span>`).join('') : '<span class="empty">予定なし</span>'}</span></button></li>`; }).join('')}</ul>
</section>

<section>
  <h2>第2領域<em>重要だが緊急ではないこと</em></h2>
  <p class="hint" style="margin:0 0 8px">プライムタイムで考えた「差を埋める行動」をここに出し、週のどこかの時間に入れます。</p>
  ${q2.length ? `<ul class="q2">${q2.map((q) => { const pb = q.blockId && LP.get('blocks', q.blockId); return `<li class="${pb ? 'set' : ''}">
    <button class="tt" data-act="q2Edit" data-id="${q.id}">${esc(q.text)}<small>${[q.areaId ? LP.area(q.areaId).name : '', q.minutes ? `${q.minutes}分` : ''].filter(Boolean).join('・')}</small></button>
    ${pb ? `<button class="chip" data-act="openDay" data-d="${pb.date}">${md(pb.date)} ${pb.start}</button>` : `<button class="btn sm" data-act="q2Place" data-id="${q.id}">予定に入れる</button>`}
  </li>`; }).join('')}</ul>` : '<p class="empty">まだありません。</p>'}
  <div class="add2" style="grid-template-columns:minmax(0,1fr) 48px">
    <input id="add-q2" placeholder="例：採用計画の骨子を書く" aria-label="第2領域の行動" enterkeyhint="done">
    <button data-act="q2Add" data-k="${key}" aria-label="第2領域に追加">＋</button>
  </div>
</section>

<section>
  <h2>5つの欲求のバランス<em>週の行動を欲求ごとに</em></h2>
  ${NEEDS.map((n) => `<div class="need">
    <div class="kv"><span><b>${n.name}</b><small>（${n.areas}）</small></span><span class="n">${byNeed[n.name] ? '予定 ' + LP.fmtDur(byNeed[n.name]) : ''}</span></div>
    ${byNeed[n.name] ? `<div class="bar"><i style="width:${(byNeed[n.name] / needMax) * 100}%"></i></div>` : ''}
    <textarea class="t" rows="1" data-lin="plan:week:${key}:need:${n.id}" data-lv="week" data-pd="${key}" data-kd="need" placeholder="この欲求を満たす今週の行動" aria-label="${n.name}の行動">${esc(txt(`week:${key}:need:${n.id}`))}</textarea>
  </div>`).join('')}
  ${NEEDS.some((n) => !byNeed[n.name]) && Object.keys(byNeed).length ? `<p class="hint">予定が入っていない欲求：${NEEDS.filter((n) => !byNeed[n.name]).map((n) => n.name).join('・')}</p>` : ''}
</section>

<section>
  <h2>この先2週の仮置き<em>3週先まで</em></h2>
  <label class="fl">来週（${wk(n1)}）の最重点</label>
  <textarea class="t" rows="1" data-pf="week:${n1}">${esc(periodFocus('week', n1))}</textarea>
  <label class="fl">再来週（${wk(n2)}）の最重点</label>
  <textarea class="t" rows="1" data-pf="week:${n2}">${esc(periodFocus('week', n2))}</textarea>
  <p class="hint">今月の最重点：${esc(periodFocus('month', periodKey('month', key))) || '未設定'}</p>
</section>`;
  }

  // ---------- 月 ----------
  function monthBody(key, dates) {
    const { periodFocus } = U();
    const ev = items('month', key, 'event');
    const th = items('month', key, 'theme');
    const n = dates.length;
    const tday = LP.monthKey(LP.today()) === key ? +LP.today().slice(8) : null;
    const ticks = [1, 8, 15, 22, 29].filter((t) => t <= n).map((t) => [t, String(t)]);
    return `
<section class="focus">
  <h2>今月の最重点<em>月初に20分で決める</em></h2>
  <textarea rows="2" data-pf="month:${key}" placeholder="この月いちばん大事なこと">${esc(periodFocus('month', key))}</textarea>
</section>

<section>
  <h2>今月の目標</h2>
  ${field(`month:${key}:goal`, 'month', key, 'goal', '何を・どこまで', '例：2027年の予算を確定／ジム8回')}
</section>

<section>
  <h2>大きな予定</h2>
  ${ev.length ? `<ul class="gaps">${ev.map((e) => `<li><span class="tag n">${e.date ? md(e.date) : '—'}</span><button class="tt" data-act="evEdit" data-id="${e.id}">${esc(e.text)}</button></li>`).join('')}</ul>` : '<p class="empty">まだありません。</p>'}
  <div class="add3" style="grid-template-columns:120px minmax(0,1fr) 48px">
    <input id="add-ev-d" type="date" class="n" value="${LP.monthKey(LP.today()) === key ? LP.today() : key + '-01'}" min="${key}-01" max="${dates[n - 1]}" aria-label="日付">
    <input id="add-ev" placeholder="例：幹部合宿" aria-label="大きな予定" enterkeyhint="done">
    <button data-act="evAdd" data-k="${key}" aria-label="大きな予定を追加">＋</button>
  </div>
</section>

<section>
  <h2>月間行動計画<em>テーマ×日</em></h2>
  ${th.length ? gantt(th.map((t) => ({ id: t.id, act: 'thEdit', label: t.text, focus: t.isFocus, spans: [[t.from || 1, Math.min(t.to || n, n)]] })), n, ticks, tday) : '<p class="empty">テーマを足すと、いつ取り組むかが横棒で並びます。</p>'}
  <div class="row"><button class="btn" data-act="thNew" data-k="${key}">テーマを追加</button></div>
</section>`;
  }

  // ---------- 年 ----------
  function yearBody(key) {
    const { periodFocus, goalText, editions } = U();
    const rows = items('year', key, 'row');
    const ed = editions().includes(key) ? key : U().edition();
    const fam = LP.all('lists', (r) => r.kind === 'family' && r.birthYear);
    const chk = (LP.get('plans', `year:${key}:check10`) || {}).checks || {};
    const nChk = Object.values(chk).filter(Boolean).length;
    const curM = LP.yearKey(LP.today()) === key ? +LP.today().slice(5, 7) : null;
    return `
${fam.length ? `<div class="meta" style="margin-top:12px"><span class="chip">自分 ${+key - LP.setting('birthYear')}歳</span>${fam.map((f) => `<span class="chip">${esc(f.text)} ${+key - f.birthYear}歳</span>`).join('')}</div>` : ''}
<section class="focus">
  <h2>${key}年の最重点</h2>
  <textarea rows="2" data-pf="year:${key}" placeholder="この1年いちばん大事なこと">${esc(periodFocus('year', key))}</textarea>
</section>

<section>
  <h2>年間行動計画<em>目標は6つまで</em></h2>
  ${rows.length ? gantt(rows.map((r) => ({ id: r.id, act: 'yrEdit', label: r.text, focus: r.isFocus, spans: [[r.fromM || 1, r.toM || 12]] })), 12, [[1, '1月'], [4, '4'], [7, '7'], [10, '10'], [12, '12']], curM) : ''}
  ${rows.length ? `<div class="yrows">${rows.map((r) => `<button class="yrow ${r.isFocus ? 'k' : ''}" data-act="yrEdit" data-id="${r.id}">
    <b>${r.isFocus ? '★ ' : ''}${esc(r.text)}</b>
    ${r.theme ? `<span><i>テーマ</i>${esc(r.theme)}</span>` : ''}${r.image ? `<span><i>成果</i>${esc(r.image)}</span>` : ''}${r.point ? `<span><i>成否</i>${esc(r.point)}</span>` : ''}
    <small>${r.areaId ? LP.area(r.areaId).name + '・' : ''}${r.fromM || 1}月〜${r.toM || 12}月</small></button>`).join('')}</div>` : '<p class="empty">短期目標から、今年取り組む目標を6つまで並べます。</p>'}
  ${rows.length < 6 ? `<div class="row"><button class="btn" data-act="yrNew" data-k="${key}">目標を追加（${rows.length}/6）</button></div>` : ''}
</section>

<section>
  <h2>7分野の短期目標<em>${ed}年版</em></h2>
  ${LP.AREAS.map((a) => goalText(a.id, 'short', ed) ? `<div class="gl"><span style="width:auto">${a.name.slice(0, 2)}</span><p>${esc(goalText(a.id, 'short', ed))}</p></div>` : '').join('') || '<p class="empty">ビジョン画面の「直す」から入力します。</p>'}
</section>

<section>
  <h2>良い計画の10項目<em class="n">${nChk}/10</em></h2>
  <ul class="todo">${LP.GOOD_PLAN.map((t, i) => `<li class="${chk[i] ? 'done' : ''}" style="grid-template-columns:32px minmax(0,1fr)"><button class="ck" data-act="gp" data-k="${key}" data-i="${i}" aria-label="${esc(t)}"></button><span class="tt" style="text-decoration:none;color:inherit">${esc(t)}</span></li>`).join('')}</ul>
  <p class="hint">計画を立てたら、当てはまる項目にチェックします。</p>
</section>`;
  }

  LP.planBody = (level, key, dates) => (level === 'week' ? weekBody(key, dates) : level === 'month' ? monthBody(key, dates) : yearBody(key));

  // ---------- シート ----------
  function q2Sheet(id) {
    const q = LP.get('plans', id);
    U().openSheet(`
      <h3>第2領域の行動</h3>
      <label class="fl" for="qT">内容</label><input class="fld" id="qT" value="${esc(q.text)}">
      <div class="two"><div><label class="fl" for="qA">分野</label>${areaSel('qA', q.areaId)}</div>
      <div><label class="fl" for="qM">所要（分）</label><input class="fld n" id="qM" type="number" inputmode="numeric" step="15" value="${q.minutes || ''}"></div></div>
      <div class="row"><button class="btn pri" data-act="q2Save" data-id="${id}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      <div class="row">${q.blockId && LP.get('blocks', q.blockId) ? `<button class="btn" data-act="q2Unplace" data-id="${id}">予定から外す</button>` : `<button class="btn" data-act="q2Place" data-id="${id}">予定に入れる</button>`}<button class="btn dan" data-act="plDel" data-id="${id}">削除</button></div>`);
  }
  function placeSheet(id) {
    const q = LP.get('plans', id);
    const { periodDates, calOn } = U();
    const ds = periodDates('week', q.period);
    const def = ds.find((d) => d >= LP.today()) || ds[0];
    U().openSheet(`
      <h3>「${esc(q.text)}」を予定に入れる</h3>
      <label class="fl" for="pD">日</label>
      <select class="fld" id="pD">${ds.map((d) => `<option value="${d}" ${d === def ? 'selected' : ''}>${md(d)}（${LP.WD[LP.parseYmd(d).getDay()]}）</option>`).join('')}</select>
      <div class="two"><div><label class="fl" for="pS">開始</label><input class="fld n" id="pS" type="time" step="900" value="07:00"></div>
      <div><label class="fl" for="pM">所要（分）</label><input class="fld n" id="pM" type="number" inputmode="numeric" step="15" value="${q.minutes || 60}"></div></div>
      ${calOn() ? `<label class="sw"><input type="checkbox" id="pG" checked> Googleカレンダーにも入れる</label>` : ''}
      <div class="row"><button class="btn pri" data-act="q2DoPlace" data-id="${id}">入れる</button><button class="btn" data-act="closeSheet">閉じる</button></div>`);
  }
  function evSheet(id) {
    const e = LP.get('plans', id);
    U().openSheet(`
      <h3>大きな予定</h3>
      <label class="fl" for="eT">内容</label><input class="fld" id="eT" value="${esc(e.text)}">
      <label class="fl" for="eD">日付</label><input class="fld n" id="eD" type="date" value="${e.date || ''}">
      <div class="row"><button class="btn pri" data-act="evSave" data-id="${id}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      <div class="row"><button class="btn dan" data-act="plDel" data-id="${id}">削除</button></div>`);
  }
  function thSheet(id, key) {
    const t = id ? LP.get('plans', id) : { text: '', from: 1, to: 31, areaId: null, isFocus: false };
    const n = U().periodDates('month', id ? t.period : key).length;
    U().openSheet(`
      <h3>テーマ${id ? 'を直す' : 'を追加'}</h3>
      <label class="fl" for="hT">テーマ</label><input class="fld" id="hT" value="${esc(t.text)}" placeholder="例：予算策定">
      <div class="two"><div><label class="fl" for="hF">開始日</label><input class="fld n" id="hF" type="number" inputmode="numeric" min="1" max="${n}" value="${t.from || 1}"></div>
      <div><label class="fl" for="hE">終了日</label><input class="fld n" id="hE" type="number" inputmode="numeric" min="1" max="${n}" value="${Math.min(t.to || n, n)}"></div></div>
      <label class="fl" for="hA">分野</label>${areaSel('hA', t.areaId)}
      <label class="sw"><input type="checkbox" id="hK" ${t.isFocus ? 'checked' : ''}> 今月の最重点につながるテーマ</label>
      <div class="row"><button class="btn pri" data-act="thSave" data-id="${id || ''}" data-k="${key || ''}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      ${id ? `<div class="row"><button class="btn dan" data-act="plDel" data-id="${id}">削除</button></div>` : ''}`);
    if (!id) setTimeout(() => U().$('hT').focus(), 50);
  }
  function yrSheet(id, key) {
    const r = id ? LP.get('plans', id) : { text: '', fromM: 1, toM: 12 };
    const mo = (sid, v) => `<select class="fld" id="${sid}">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${+v === i + 1 ? 'selected' : ''}>${i + 1}月</option>`).join('')}</select>`;
    U().openSheet(`
      <h3>年間行動計画${id ? 'を直す' : 'を追加'}</h3>
      <label class="fl" for="yT">目標</label><input class="fld" id="yT" value="${esc(r.text)}" placeholder="例：営業利益20億">
      <label class="fl" for="yH">テーマ</label><input class="fld" id="yH" value="${esc(r.theme || '')}" placeholder="例：予実管理と任せる仕組み">
      <label class="fl" for="yI">成果イメージ</label><textarea class="t" id="yI" rows="2">${esc(r.image || '')}</textarea>
      <label class="fl" for="yP">成否のポイント</label><textarea class="t" id="yP" rows="2">${esc(r.point || '')}</textarea>
      <div class="two"><div><label class="fl" for="yF">開始</label>${mo('yF', r.fromM || 1)}</div><div><label class="fl" for="yE">終了</label>${mo('yE', r.toM || 12)}</div></div>
      <label class="fl" for="yA">分野</label>${areaSel('yA', r.areaId)}
      <label class="sw"><input type="checkbox" id="yK" ${r.isFocus ? 'checked' : ''}> 今年の最重点</label>
      <div class="row"><button class="btn pri" data-act="yrSave" data-id="${id || ''}" data-k="${key || ''}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      ${id ? `<div class="row"><button class="btn dan" data-act="plDel" data-id="${id}">削除</button></div>` : ''}`);
    if (!id) setTimeout(() => U().$('yT').focus(), 50);
  }

  // ---------- 操作 ----------
  const done = (msg) => { U().closeSheet(); U().render(); if (msg) U().toast(msg); };
  const $ = (id) => U().$(id);
  LP.acts = LP.acts || {};
  Object.assign(LP.acts, {
    q2Add: (el) => {
      const t = $('add-q2').value.trim();
      if (!t) return $('add-q2').focus();
      LP.add('plans', { level: 'week', period: el.dataset.k, kind: 'q2', text: t, areaId: null, minutes: 60, order: Date.now() });
      U().render();
      $('add-q2').focus();
    },
    q2Edit: (el) => q2Sheet(el.dataset.id),
    q2Save: (el) => { LP.update('plans', el.dataset.id, { text: $('qT').value.trim() || '（無題）', areaId: $('qA').value || null, minutes: +$('qM').value || 0 }); done(); },
    q2Place: (el) => placeSheet(el.dataset.id),
    q2DoPlace: (el) => {
      const q = LP.get('plans', el.dataset.id);
      const date = $('pD').value, start = $('pS').value, m = Math.max(15, +$('pM').value || 60);
      if (!start) return U().toast('開始時刻を入れてください');
      const end = LP.toHHMM(Math.min(24 * 60, LP.toMin(start) + m));
      const b = LP.add('blocks', { date, lane: 'plan', title: q.text, start, end, areaId: q.areaId, isFocus: false, planId: null, fromPlan: q.id });
      if ($('pG') && $('pG').checked) U().pushBlockToCalendar(b, 'add');
      LP.update('plans', q.id, { blockId: b.id, blockDate: date, blockStart: start, minutes: m });
      done(`${md(date)} ${start} に入れました`);
    },
    q2Unplace: (el) => {
      const q = LP.get('plans', el.dataset.id);
      const b = q.blockId && LP.get('blocks', q.blockId);
      if (b) { LP.remove('blocks', b.id); if (U().calOn() && b.source.kind === 'gcal') U().pushBlockToCalendar(b, 'delete'); }
      LP.update('plans', q.id, { blockId: null, blockDate: null, blockStart: null });
      done('予定から外しました');
    },
    plDel: (el) => { LP.remove('plans', el.dataset.id); done('削除しました'); },
    evAdd: (el) => {
      const t = $('add-ev').value.trim();
      if (!t) return $('add-ev').focus();
      LP.add('plans', { level: 'month', period: el.dataset.k, kind: 'event', text: t, date: $('add-ev-d').value || null });
      U().render();
    },
    evEdit: (el) => evSheet(el.dataset.id),
    evSave: (el) => { LP.update('plans', el.dataset.id, { text: $('eT').value.trim() || '（無題）', date: $('eD').value || null }); done(); },
    thNew: (el) => thSheet(null, el.dataset.k),
    thEdit: (el) => thSheet(el.dataset.id),
    thSave: (el) => {
      const text = $('hT').value.trim();
      if (!text) return $('hT').focus();
      let from = Math.max(1, +$('hF').value || 1), to = Math.max(from, +$('hE').value || from);
      const f = { text, from, to, areaId: $('hA').value || null, isFocus: $('hK').checked };
      if (el.dataset.id) LP.update('plans', el.dataset.id, f);
      else LP.add('plans', Object.assign({ level: 'month', period: el.dataset.k, kind: 'theme', order: Date.now() }, f));
      done();
    },
    yrNew: (el) => yrSheet(null, el.dataset.k),
    yrEdit: (el) => yrSheet(el.dataset.id),
    yrSave: (el) => {
      const text = $('yT').value.trim();
      if (!text) return $('yT').focus();
      const fromM = +$('yF').value, toM = Math.max(fromM, +$('yE').value);
      const f = { text, theme: $('yH').value.trim(), image: $('yI').value.trim(), point: $('yP').value.trim(), fromM, toM, areaId: $('yA').value || null, isFocus: $('yK').checked };
      if (el.dataset.id) LP.update('plans', el.dataset.id, f);
      else LP.add('plans', Object.assign({ level: 'year', period: el.dataset.k, kind: 'row', order: Date.now() }, f));
      done();
    },
    gp: (el) => {
      const id = `year:${el.dataset.k}:check10`;
      const checks = Object.assign({}, (LP.get('plans', id) || {}).checks);
      checks[el.dataset.i] = !checks[el.dataset.i];
      LP.upsert('plans', id, { level: 'year', period: el.dataset.k, kind: 'check10', checks });
      U().render();
    },
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.isComposing) return;
    if (ev.target.id === 'add-q2') document.querySelector('[data-act=q2Add]').click();
    if (ev.target.id === 'add-ev') document.querySelector('[data-act=evAdd]').click();
  });
})();
