/* 画面（今日・理念と目標・設定） */
(function () {
  const LP = window.LP;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const view = $('view');

  let cur = LP.today(); // 表示中の日
  let tab = 'today';
  // 別ファイルの画面（vision.js など）は LP.screens・LP.acts・LP.onInput に登録する
  const screens = (LP.screens = LP.screens || {});
  LP.acts = LP.acts || {};
  LP.onInput = LP.onInput || {};
  let rvLevel = 'week'; // 計画画面：week / month / year
  let rvMode = new Date().getDay() === 0 ? 'review' : 'plan'; // 計画 / 振り返り（日曜は振り返りから）
  let rvAnchor = LP.today(); // 振り返り画面で表示中の期間に含まれる日

  const toast = (m) => {
    const t = $('toast');
    t.textContent = m;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 1600);
  };

  // ---------- データの取り出し ----------
  const edition = () => LP.setting('edition');
  const principle = (kind, ed = edition()) => (LP.get('principles', `${ed}:${kind}`) || {}).text || '';
  const goalText = (areaId, hz, ed = edition()) => (LP.get('goals', `${ed}:${areaId}:${hz}`) || {}).text || '';
  const day = (d = cur) => LP.get('days', d) || { id: d, date: d, focus: {}, review: { heart: {} }, declRead: {} };
  const saveDay = (patch, d = cur) => {
    const base = day(d);
    LP.upsert('days', d, Object.assign({ date: d, focus: base.focus, review: base.review, declRead: base.declRead }, patch));
  };
  const todos = (d = cur) =>
    LP.all('todos', (t) => t.date === d).sort((a, b) => (a.priority || 'Z').localeCompare(b.priority || 'Z') || a.createdAt.localeCompare(b.createdAt));
  const blocks = (lane, d = cur) => LP.all('blocks', (b) => b.date === d && b.lane === lane).sort((a, b) => a.start.localeCompare(b.start));
  const habits = () => LP.all('habits', (h) => h.active !== false).sort((a, b) => (a.group === b.group ? a.order - b.order : a.group === 'custom' ? -1 : 1));
  // 食事・運動・出費の今日の達成（0=未記入 1=○ 2=△ 3=×）。運動は手で直していなければ、消費カロリーから自動で付く
  const manualGrade = (k, d = cur) => ((LP.get('days', d) || {}).grade || {})[k] || 0;
  const gradeMark = (k, d = cur) => manualGrade(k, d) || (k === 'exercise' ? LP.exerciseGrade(d) : 0);
  const gradeBtns = (k, label) => `<div class="grd" role="group" aria-label="${label}の今日の達成">${[1, 2, 3].map((v) => {
    const on = gradeMark(k) === v;
    return `<button class="s${v}${on ? ' on' : ''}" data-act="grade" data-k="${k}" data-v="${v}" aria-pressed="${on}" aria-label="${label} ${LP.MARKS[v]}">${LP.MARKS[v]}</button>`; }).join('')}</div>`;
  const habitMark = (hid, d = cur) => (LP.get('habitLogs', `${d}:${hid}`) || {}).mark || 0;

  // 週・月の最重点（plans に1件ずつ）
  const periodKey = (level, d) => (level === 'week' ? LP.weekKey(d, LP.setting('weekStart')) : level === 'year' ? LP.yearKey(d) : LP.monthKey(d));
  const periodFocus = (level, key) => (LP.get('plans', `${level}:${key}:focus`) || {}).text || '';
  const setPeriodFocus = (level, key, text) => LP.upsert('plans', `${level}:${key}:focus`, { level, period: key, kind: 'focus', text });

  function ensureStandardHabits() {
    if (LP.all('habits', (h) => h.group === 'standard').length) return;
    LP.STANDARD_HABITS.forEach(([name, areaId], i) => LP.upsert('habits', `std-${i + 1}`, { name, areaId, group: 'standard', order: i, active: true }));
  }

  // ---------- ずれ（予定と結果の差）を自動で出す ----------
  function computeGaps(d = cur) {
    const plans = blocks('plan', d), results = blocks('result', d);
    const nowMin = d === LP.today() ? new Date().getHours() * 60 + new Date().getMinutes() : d < LP.today() ? 24 * 60 : -1;
    const ov = (a, b) => Math.min(LP.toMin(a.end), LP.toMin(b.end)) - Math.max(LP.toMin(a.start), LP.toMin(b.start));
    const out = [];
    plans.forEach((p) => {
      if (LP.toMin(p.end) > nowMin) return; // まだ終わっていない予定は見ない
      const rs = results.filter((r) => r.planId === p.id || ov(p, r) > 0);
      if (!rs.length) return out.push({ kind: 'miss', tag: '未実施', text: `${p.start} ${p.title}` });
      const rs0 = rs[0], rs1 = rs[rs.length - 1];
      const ds = LP.toMin(rs0.start) - LP.toMin(p.start), de = LP.toMin(rs1.end) - LP.toMin(p.end);
      if (Math.abs(ds) >= 15 || Math.abs(de) >= 15)
        out.push({ kind: 'shift', tag: 'ずれ', text: `${p.title}：予定 ${p.start}-${p.end} → 実際 ${rs0.start}-${rs1.end}` });
    });
    results.forEach((r) => {
      if (r.planId || plans.some((p) => ov(p, r) > 0)) return;
      out.push({ kind: 'extra', tag: '予定外', text: `${r.start} ${r.title}（${LP.fmtDur(LP.toMin(r.end) - LP.toMin(r.start))}）` });
    });
    return out;
  }

  // 空き時間＝今から（または起床から）0時までで、予定が入っていない時間
  function freeMinutes(d = cur) {
    const startH = LP.setting('dayStartHour');
    let from = startH * 60;
    if (d === LP.today()) from = Math.max(from, new Date().getHours() * 60 + new Date().getMinutes());
    else if (d < LP.today()) return 0;
    const to = 24 * 60;
    const busy = new Array(to).fill(false);
    blocks('plan', d).forEach((b) => { for (let m = LP.toMin(b.start); m < LP.toMin(b.end); m++) busy[m] = true; });
    let n = 0;
    for (let m = from; m < to; m++) if (!busy[m]) n++;
    return n;
  }

  // ---------- 今日 ----------
  function renderToday() {
    const D = day();
    const dt = LP.parseYmd(cur);
    const isToday = cur === LP.today();
    const age = LP.ageOn(cur);
    const motto = principle('motto'), purpose = principle('purpose'), vision = principle('vision'), decl = principle('declaration');
    const nlb = (t) => esc(t).replace(/\n/g, '<br>');
    const T = todos();
    const done = T.filter((t) => t.done).length;
    const todoMin = T.filter((t) => !t.done).reduce((s, t) => s + (+t.minutes || 0), 0);
    const free = freeMinutes();
    const H0 = LP.setting('dayStartHour'), H1 = 24;
    const rv = D.review || {};
    const heart = rv.heart || {};
    const gaps = computeGaps();
    const undone = T.filter((t) => !t.done);
    const HB = habits();
    const marks = HB.map((h) => habitMark(h.id));
    const lastBk = LP.setting('lastBackupAt');
    const needBk = LP.counts().days > 3 && (!lastBk || Date.now() - new Date(lastBk) > 7 * 864e5);
    const empty = !purpose && !decl;

    const pos = (b) => {
      const a = LP.toMin(b.start) / 60, e = LP.toMin(b.end) / 60;
      return `top:calc(${a - H0} * var(--h) + 1px);height:calc(${Math.max(e - a, 0.25)} * var(--h) - 2px)`;
    };
    const blk = (b, cls) => blk0(b, cls + (b.source.kind === 'gcal' ? ' g' : b.source.kind === 'ical' ? ' a' : ''));
    const doneIds = new Set(blocks('result').map((r) => r.planId).filter(Boolean));
    const blk0 = (b, cls) => {
      const isPlan = b.lane === 'plan', dn = isPlan && doneIds.has(b.id);
      return `<button class="blk ${cls}${dn ? ' dn' : ''}" style="${pos(b)}" data-act="editBlock" data-id="${b.id}"><b>${esc(b.title)}</b><span class="bt">${b.start}–${b.end}</span>${isPlan ? `<span class="ok" role="button" data-act="donePlan" data-id="${b.id}" aria-label="${esc(b.title)}を${dn ? '結果から外す' : '予定どおりできた（結果へコピー）'}">✓</span>` : ''}<i class="rz" aria-hidden="true"></i></button>`;
    };
    const resNow = blocks('result');
    const ovl = (x, y) => Math.min(LP.toMin(x.end), LP.toMin(y.end)) - Math.max(LP.toMin(x.start), LP.toMin(y.start)) > 0;
    const openPlans = blocks('plan').filter((b) => !doneIds.has(b.id) && !resNow.some((r) => ovl(b, r)) && (cur < LP.today() || (cur === LP.today() && LP.toMin(b.end) <= new Date().getHours() * 60 + new Date().getMinutes())));

    view.innerHTML = `
<header>
  ${motto || purpose || vision ? `<div class="vhero thero">
    ${motto ? `<p class="motto">${esc(motto)}</p>` : ''}
    ${purpose ? `<p class="lbl">人生の目的</p><p class="big2">${nlb(purpose)}</p>` : ''}
    ${vision ? `<p class="lbl">人生のビジョン</p><p class="mid2">${nlb(vision)}</p>` : ''}
  </div>` : ''}
  <div class="dnav">
    <button class="ar" data-act="day" data-n="-1" aria-label="前の日">‹</button>
    <h1 class="n">${dt.getMonth() + 1}月${dt.getDate()}日<small>（${LP.WD[dt.getDay()]}）</small></h1>
    <button class="ar" data-act="day" data-n="1" aria-label="次の日">›</button>
  </div>
  <div class="dsub n"><span>${dt.getFullYear()}年・${age}歳</span>${isToday ? '' : '<button data-act="goToday">今日へ戻る</button>'}</div>
  <div class="seg"><button data-act="jump" data-to="sFocus">朝のプライムタイム</button><button data-act="jump" data-to="sReview">夜のプライムタイム</button></div>
</header>
${empty ? `<div class="banner">理念・目的・目標がまだ空です。「設定」から初期データを読み込むか、「ビジョン」→「直す」で入力してください。</div>` : ''}
${needBk ? `<div class="banner">最後のバックアップから1週間以上たっています。「設定」→「バックアップを保存」をおすすめします。</div>` : ''}
${LP.museProposalSection ? LP.museProposalSection() : ''}

<section class="focus" id="sFocus">
  <h2>今日の最重点目標<em>朝のプライムタイム15分</em></h2>
  ${(() => { const w = periodFocus('week', periodKey('week', cur)), m = periodFocus('month', periodKey('month', cur));
    return w || m ? `<p style="font-size:13px;opacity:.9;margin:-4px 0 8px">${w ? '今週：' + esc(w) : ''}${w && m ? '<br>' : ''}${m ? '今月：' + esc(m) : ''}</p>` : ''; })()}
  <textarea rows="2" data-in="focus" placeholder="今日いちばん大事なことを1つ">${esc((D.focus || {}).text)}</textarea>
  <select data-in="focusArea" aria-label="分野">
    <option value="">分野を選ぶ</option>
    ${LP.AREAS.map((a) => `<option value="${a.id}" ${(D.focus || {}).areaId === a.id ? 'selected' : ''}>${a.name}</option>`).join('')}
  </select>
  <button class="link" style="color:#fff;display:block;margin-top:4px" data-act="counsel">迷ったら：セルフカウンセリング4問${D.counsel && Object.values(D.counsel).some(Boolean) ? '（記入あり）' : ''}</button>
</section>

${decl ? `<section class="decl">
  <h2>自己宣言文<em>朝晩2回読む</em></h2>
  <p class="short" id="declTx">${esc(decl)}</p>
  <button class="link" data-act="declMore">全文を読む</button>
  <div class="row">
    <button class="btn ${D.declRead && D.declRead.am ? 'on' : ''}" data-act="read" data-k="am">${D.declRead && D.declRead.am ? '✓ ' : ''}朝に読んだ</button>
    <button class="btn ${D.declRead && D.declRead.pm ? 'on' : ''}" data-act="read" data-k="pm">${D.declRead && D.declRead.pm ? '✓ ' : ''}夜に読んだ</button>
  </div>
</section>` : ''}
${LP.reflectCard ? LP.reflectCard(cur) : ''}

<section>
  <h2>ToDo<em>${done}/${T.length} 完了</em></h2>
  ${T.length ? `<ul class="todo">${T.map((t) => `
    <li class="${t.done ? 'done' : ''}">
      <button class="ck" data-act="toggleTodo" data-id="${t.id}" aria-label="${esc(t.text)}を${t.done ? '未完了に戻す' : '完了にする'}"></button>
      <button class="pr ${String(t.priority).startsWith('A') ? 'A' : ''}" data-act="cyclePri" data-id="${t.id}" aria-label="優先順位 ${esc(t.priority)}">${esc(t.priority)}</button>
      <button class="tt" data-act="editTodo" data-id="${t.id}">${esc(t.text)}</button>
      <span class="tm n">${t.minutes ? t.minutes + '分' : ''}</span>
    </li>`).join('')}</ul>` : '<p class="empty">まだありません。下から追加します。</p>'}
  <div class="add">
    <select id="nPr" aria-label="優先順位">${LP.PRIORITIES.map((p) => `<option>${p}</option>`).join('')}</select>
    <input id="nTx" placeholder="やること" enterkeyhint="done" aria-label="やること">
    <input id="nMin" type="number" inputmode="numeric" placeholder="分" min="5" step="5" aria-label="所要時間（分）">
    <button data-act="addTodo" aria-label="追加">＋</button>
  </div>
  <div class="sum n"><span>ToDo残り ${LP.fmtDur(todoMin)}</span><span>予定の入っていない時間 ${LP.fmtDur(free)}</span></div>
</section>

<section id="sTl">
  <h2>予定と結果<em>${calOn() ? 'Googleカレンダー連携中・' : ''}空いている所をタップで追加</em></h2>
  <div class="row" style="margin:-4px 0 8px;flex-wrap:wrap"><button class="btn sm" data-act="icalPaste">＋ Appleカレンダーから貼り付け</button>${openPlans.length ? `<button class="btn sm" data-act="doneAll">終わった予定${openPlans.length}件を結果へ</button>` : ''}</div>
  <p class="hint" style="margin:-2px 0 8px">予定の右上の ✓ を押すと、予定どおりできたとして結果にコピーします。もう一度押すと外れます。</p>
  ${(() => { const ad = [...new Set([...(allDay[cur] || []), ...(D.icalAllDay || [])])];
    return ad.length ? `<div class="meta" style="margin-bottom:8px">${ad.map((t) => `<span class="chip">終日 ${esc(t)}</span>`).join('')}</div>` : ''; })()}
  <div class="tl">
    <span></span><span class="hd">予定</span><span class="hd">結果</span>
    <div class="hrs" style="height:calc(${H1 - H0} * var(--h))">${Array.from({ length: H1 - H0 + 1 }, (_, i) => `<div class="n" style="top:calc(${i} * var(--h))">${H0 + i}</div>`).join('')}</div>
    <div class="col" data-lane="plan" style="height:calc(${H1 - H0} * var(--h))">${blocks('plan').map((b) => blk(b, 'p' + (b.isFocus ? ' k' : ''))).join('')}</div>
    <div class="col" data-lane="result" style="height:calc(${H1 - H0} * var(--h))">${blocks('result').map((b) => blk(b, 'r')).join('')}</div>
    ${isToday ? (() => { const hh = new Date().getHours() + new Date().getMinutes() / 60; return hh >= H0 ? `<div class="now" style="top:calc(${hh - H0} * var(--h) + 27px)"></div>` : ''; })() : ''}
  </div>
</section>

<section>
  <h2>黄金の習慣<em class="n">○${marks.filter((m) => m === 1).length} △${marks.filter((m) => m === 2).length} ×${marks.filter((m) => m === 3).length}</em></h2>
  ${HB.some((h) => h.group === 'custom') ? `<p class="subh">自分の理想の習慣</p><div class="hb">${HB.filter((h) => h.group === 'custom').map(habitBtn).join('')}</div>` : ''}
  <p class="subh">定型12項目</p>
  <div class="hb">${HB.filter((h) => h.group === 'standard').map(habitBtn).join('')}</div>
  <p class="hint">タップで ○ → △ → × → 空 の順に変わります。</p>
  <button class="link" data-act="editHabits">習慣を追加・変更する</button>
</section>

${mealSection(D)}

${LP.exerciseSection(cur, () => gradeBtns('exercise', '運動'), manualGrade('exercise'))}

${todayMoneySection()}

<section class="rv" id="sReview">
  <h2>夜の振り返り<em>夜のプライムタイム15分</em></h2>

  <label>1. 数字<span>${(D.focus || {}).text ? `「${esc(D.focus.text)}」は何割できた？` : '今日の最重点目標は何割できた？'}</span></label>
  <div class="score">${Array.from({ length: 10 }, (_, i) => `<button class="n ${i + 1 === rv.score ? 'on' : i + 1 < (rv.score || 0) ? 'in' : ''}" data-act="score" data-v="${i + 1}">${i + 1}</button>`).join('')}</div>

  <label>2. ずれ<span>予定と結果の差（自動）。原因と、明日すぐ打つ一手だけ書く</span></label>
  ${gaps.length || undone.length ? `<ul class="gaps">
    ${gaps.map((g) => `<li><span class="tag ${g.kind}">${g.tag}</span><span>${esc(g.text)}</span></li>`).join('')}
    ${undone.map((t) => `<li><span class="tag miss">未完了</span><span>${esc(t.priority)} ${esc(t.text)}</span><button class="link x" data-act="carry" data-id="${t.id}">明日へ</button></li>`).join('')}
  </ul>${undone.length ? '<p class="hint">終わらなかったら：本当に必要？ 明日でもいい？ 誰かに頼める？</p>' : ''}` : '<p class="empty">いまのところ、ずれはありません。</p>'}
  <textarea class="t" data-in="cause" placeholder="ずれの原因">${esc(rv.cause)}</textarea>
  <div style="height:6px"></div>
  <textarea class="t" data-in="nextMove" placeholder="明日すぐ打つ一手">${esc(rv.nextMove)}</textarea>
  <button class="link" data-act="moveToTomorrow">＋ 明日の一手を明日のToDo（A1）に入れる</button>

  <label>3. 心<span>理念に沿って今日を過ごせたか</span></label>
  <div class="hb one">${LP.HEART.map((h) => {
    const v = heart[h.id] || 0;
    return `<button class="s${v}" data-act="heart" data-k="${h.id}"><span class="m">${LP.MARKS[v]}</span><span><b>${h.name}</b><small>${h.q}</small></span></button>`;
  }).join('')}</div>

  <label>4. 感謝<span>今日感謝したことを1つ</span></label>
  <textarea class="t" data-in="thanks" placeholder="例：〇〇さんが手伝ってくれた">${esc(rv.thanks)}</textarea>

  <label>音声日報のメモ<span>iPhoneのキーボードのマイクで話して入力。Museに送ると、予定・食事・出費などに振り分けて提案できます</span></label>
  <textarea class="t" data-in="voice" placeholder="今日あったことを自由に">${esc(D.voiceNote)}</textarea>
</section>`;

    function habitBtn(h) {
      const v = habitMark(h.id);
      return `<button class="s${v}" data-act="habit" data-id="${h.id}"><span class="m">${LP.MARKS[v]}</span>${esc(h.name)}</button>`;
    }
  }

  // ---------- 食事バランス（4群×朝昼夜） ----------
  function mealSection(D) {
    const M = D.meals || {};
    // 手で押した印を優先し、押していない所は「食べたもの」から分かった群を出す
    const F = Object.fromEntries(LP.MEALS.map((m) => [m.id, LP.foodGroups(cur, m.id)]));
    const isOn = (m, g) => (M[m.id] || {})[g.id] ?? F[m.id].has(g.id);
    const n = LP.MEALS.reduce((s, m) => s + LP.FOOD_GROUPS.filter((g) => isOn(m, g)).length, 0);
    return `<section>
  <h2>食事</h2>
  <div class="grow"><span>今日の達成</span>${gradeBtns('meal', '食事')}</div>
  ${LP.foodDay(cur)}
  <p class="subh">食事バランス ${n}/12</p>
  <div class="meal">
    <span></span>${LP.FOOD_GROUPS.map((g) => `<span class="hd">${g.name}</span>`).join('')}
    ${LP.MEALS.map((m) => `<span class="hd l">${m.name}</span>${LP.FOOD_GROUPS.map((g) => { const on = isOn(m, g);
      return `<button class="${on ? 'on' : ''}" data-act="meal" data-m="${m.id}" data-g="${g.id}" aria-label="${m.name}の${g.name}" aria-pressed="${on ? 'true' : 'false'}">${on ? '●' : ''}</button>`; }).join('')}`).join('')}
  </div>
  <p class="hint">「食べたもの」から自動で付きます。タップでも付け外しできます。</p>
</section>`;
  }

  function icalDone(text) {
    const r = LP.icalImport(text);
    if (!r.from) return toast('予定が読み取れませんでした。形を確かめてください');
    closeSheet(); render();
    const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
    toast(`予定を取り込みました（${md(r.from)}${r.to !== r.from ? '〜' + md(r.to) : ''}・追加${r.added}・変更${r.updated}・削除${r.removed}${r.bad.length ? `・読めない行${r.bad.length}` : ''}）`);
  }

  // ---------- 黄金の習慣の追加・変更 ----------
  // 外した習慣は印を付けるだけ（これまでの○△×は残り、戻すこともできる）
  function openHabitSheet() {
    render(); // 後ろの今日画面も合わせる
    const all = LP.all('habits');
    const grp = (g) => all.filter((h) => h.group === g && h.active !== false).sort((a, b) => a.order - b.order);
    const off = all.filter((h) => h.active === false).sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    const row = (h, i, L) => `<div class="hed">
      <input class="fld" value="${esc(h.name)}" data-hname="${h.id}" aria-label="習慣の名前">
      <select class="fld" data-harea="${h.id}" aria-label="分野"><option value="">—</option>${LP.AREAS.map((a) => `<option value="${a.id}" ${h.areaId === a.id ? 'selected' : ''}>${a.name.slice(0, 2)}</option>`).join('')}</select>
      <button class="mv" data-act="hMove" data-id="${h.id}" data-n="-1" ${i === 0 ? 'disabled' : ''} aria-label="上へ">↑</button>
      <button class="mv" data-act="hMove" data-id="${h.id}" data-n="1" ${i === L.length - 1 ? 'disabled' : ''} aria-label="下へ">↓</button>
      <button class="mv x" data-act="hOff" data-id="${h.id}" aria-label="${esc(h.name)}を外す">外す</button>
    </div>`;
    $('sheetIn').innerHTML = `
      <h3>黄金の習慣を追加・変更</h3>
      <p class="hint" style="margin:0 0 4px">名前は打つとすぐ保存されます。外しても、これまでの○△×の記録は残ります。</p>
      <p class="subh">自分の理想の習慣</p>
      ${grp('custom').map(row).join('') || '<p class="empty">まだありません。</p>'}
      <div class="add2" style="grid-template-columns:minmax(0,1fr) 48px"><input id="hNew" placeholder="例：6時前に起床" aria-label="新しい習慣" enterkeyhint="done"><button data-act="hAdd" aria-label="習慣を追加">＋</button></div>
      <p class="subh">定型12項目</p>
      ${grp('standard').map(row).join('')}
      ${off.length ? `<p class="subh">外した習慣</p>${off.map((h) => `<div class="kv"><span>${esc(h.name)}</span><button class="link" data-act="hOn" data-id="${h.id}">戻す</button></div>`).join('')}` : ''}
      <div class="row"><button class="btn pri" data-act="hDone">閉じる</button></div>`;
    $('sheet').classList.add('open');
  }

  function openCounselSheet() {
    const C = day().counsel || {};
    $('sheetIn').innerHTML = `
      <h3>セルフカウンセリング4問</h3>
      <p class="hint" style="margin:0 0 4px">迷ったとき、気持ちが乱れたときに。</p>
      ${LP.COUNSEL.map((q, i) => `<label class="fl" for="cs-${q.id}">${i + 1}. ${q.q}</label><textarea class="t" id="cs-${q.id}" data-cs="${q.id}" rows="2">${esc(C[q.id])}</textarea>`).join('')}
      <div class="row"><button class="btn pri" data-act="closeSheet">閉じる（自動で保存）</button></div>`;
    $('sheet').classList.add('open');
  }

  // ---------- 予定・結果の入力シート ----------
  function openBlockSheet(opts) {
    // opts: {id} 既存 / {lane, start} 新規
    const b = opts.id ? LP.get('blocks', opts.id) : null;
    const lane = b ? b.lane : opts.lane;
    const start = b ? b.start : opts.start;
    const end = b ? b.end : LP.toHHMM(LP.toMin(start) + 60);
    const plan = lane === 'plan';
    $('sheetIn').innerHTML = `
      <h3>${plan ? '予定' : '結果'}${b ? 'を直す' : 'を追加'}</h3>
      <label class="fl" for="bT">内容</label>
      <input class="fld" id="bT" value="${esc(b ? b.title : '')}" placeholder="${plan ? '例：営業会議' : '例：会議（30分延長）'}">
      <div class="two">
        <div><label class="fl" for="bS-h">開始</label>${LP.timePick('bS', start)}</div>
        <div><label class="fl" for="bE-h">終了</label>${LP.timePick('bE', end, { allow24: true })}</div>
      </div>
      <label class="fl" for="bA">分野</label>
      <select class="fld" id="bA"><option value="">なし</option>${LP.AREAS.map((a) => `<option value="${a.id}" ${b && b.areaId === a.id ? 'selected' : ''}>${a.name}</option>`).join('')}</select>
      ${plan ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="bK" ${b && b.isFocus ? 'checked' : ''}> 最重点目標の時間</label>` : ''}
      ${plan && !b && calOn() ? `<label style="display:flex;gap:8px;align-items:center;margin-top:6px;font-size:14px"><input type="checkbox" id="bG" checked> Googleカレンダーにも入れる</label>` : ''}
      ${b && b.source.kind === 'ical' ? `<p class="hint">Appleカレンダーから取り込んだ予定${b.calendar ? `（${esc(b.calendar)}）` : ''}。ここで直してもカレンダー側は変わらず、次の取り込みでカレンダーの内容に戻ります。削除すると、次からは取り込みません。</p>` : ''}
      ${b && b.source.kind === 'gcal' ? `<p class="hint">Googleカレンダーの予定${b.calendar ? `（${esc(b.calendar)}）` : ''}。直すとカレンダーにも反映されます（繰り返しの予定は時刻と削除が反映されません）。</p>` : ''}
      ${b ? '<p class="hint">タイムラインでは、予定を長押しして動かし、下端のつまみを長押しして長さを変えられます（15分刻み）。</p>' : ''}
      <div class="row"><button class="btn pri" data-act="saveBlock">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      ${b && plan ? `<div class="row"><button class="btn" data-act="asPlanned" data-id="${b.id}">結果：予定どおりできた</button></div>
      <div class="row"><button class="btn" data-act="dupBlock" data-id="${b.id}">複製（別の日・時刻へ）</button></div>` : ''}
      ${b ? `<div class="row"><button class="btn dan" data-act="delBlock" data-id="${b.id}">削除</button></div>` : ''}`;
    $('sheetIn').dataset.id = b ? b.id : '';
    $('sheetIn').dataset.lane = lane;
    $('sheet').classList.add('open');
    if (!b) setTimeout(() => $('bT').focus(), 50);
  }

  // ---------- 予定の複製 ----------
  let dup = null; // {base: 写す中身, date: 元の日, from: 表示中の最初の日, days: 選んだ日}
  const DUP_DAYS = 28;
  function openDupSheet(base, date, start, end) {
    const from = LP.weekKey(date > LP.today() ? date : LP.today(), LP.setting('weekStart'));
    dup = { base, date, from, days: new Set() };
    $('sheetIn').innerHTML = `
      <h3>予定を複製</h3>
      <p style="margin:0;font-weight:600">${esc(base.title)}</p>
      <div class="two">
        <div><label class="fl" for="bS-h">開始</label>${LP.timePick('bS', start)}</div>
        <div><label class="fl" for="bE-h">終了</label>${LP.timePick('bE', end, { allow24: true })}</div>
      </div>
      <div id="dupCal"></div>
      ${calOn() ? `<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:14px"><input type="checkbox" id="bG" checked> Googleカレンダーにも入れる</label>` : ''}
      <div class="row"><button class="btn pri" data-act="dupSave" id="dupGo"></button><button class="btn" data-act="closeSheet">閉じる</button></div>`;
    $('sheetIn').dataset.id = '';
    renderDupCal();
    $('sheetIn').scrollTop = 0;
    $('sheet').classList.add('open');
  }
  function renderDupCal() {
    const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
    const ds = Array.from({ length: DUP_DAYS }, (_, i) => LP.addDays(dup.from, i));
    $('dupCal').innerHTML = `
      <div class="dupnav"><button data-act="dupPage" data-n="-1" aria-label="前の4週間">‹</button><span class="n">${md(ds[0])}〜${md(ds[DUP_DAYS - 1])}</span><button data-act="dupPage" data-n="1" aria-label="次の4週間">›</button></div>
      <div class="dupcal n">
        ${ds.slice(0, 7).map((d) => `<span>${LP.WD[LP.parseYmd(d).getDay()]}</span>`).join('')}
        ${ds.map((d, i) => { const on = dup.days.has(d); return `<button class="${on ? 'on' : ''}${d === dup.date ? ' src' : ''}" data-act="dupDay" data-d="${d}" aria-pressed="${on}" aria-label="${md(d)}（${LP.WD[LP.parseYmd(d).getDay()]}）${d === dup.date ? '元の日' : ''}">${i === 0 || d.endsWith('-01') ? md(d) : +d.slice(8)}</button>`; }).join('')}
      </div>
      <p class="hint">複製する日をタップで選びます（いくつでも）。枠のある日が元の日です。</p>`;
    $('dupGo').textContent = dup.days.size ? `${dup.days.size}日に複製` : '日を選んでください';
    $('dupGo').disabled = !dup.days.size;
  }

  function openTodoSheet(id) {
    const t = LP.get('todos', id);
    $('sheetIn').innerHTML = `
      <h3>ToDoを直す</h3>
      <label class="fl" for="tT">やること</label><input class="fld" id="tT" value="${esc(t.text)}">
      <div class="two">
        <div><label class="fl" for="tP">優先順位</label><select class="fld" id="tP">${LP.PRIORITIES.map((p) => `<option ${p === t.priority ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
        <div><label class="fl" for="tM">所要（分）</label><input class="fld n" id="tM" type="number" inputmode="numeric" value="${t.minutes || ''}"></div>
      </div>
      <label class="fl" for="tA">分野</label>
      <select class="fld" id="tA"><option value="">なし</option>${LP.AREAS.map((a) => `<option value="${a.id}" ${t.areaId === a.id ? 'selected' : ''}>${a.name}</option>`).join('')}</select>
      <div class="row"><button class="btn pri" data-act="saveTodo" data-id="${t.id}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      <div class="row"><button class="btn" data-act="carry" data-id="${t.id}">明日へ回す</button><button class="btn dan" data-act="delTodo" data-id="${t.id}">削除</button></div>`;
    $('sheet').classList.add('open');
  }
  const closeSheet = () => $('sheet').classList.remove('open');

  // ---------- 週・月の振り返り ----------
  const WEEK_Q = [
    { id: 'good', q: '今週うまくいったこと・効果的だった行動' },
    { id: 'bad', q: 'うまくいかなかったことと、その原因' },
    { id: 'waste', q: '浪費・時間のムダの見直し' },
    { id: 'nextGoal', q: '来週の目標' },
  ];
  const MONTH_Q = [
    { id: 'achieve', q: '1. 達成状況は？' },
    { id: 'effective', q: '2. 効果的だった行動は？' },
    { id: 'ineffective', q: '3. 効果的でなかった行動と、その時の考え方は？' },
    { id: 'redo', q: '4. もう一度やるなら？' },
    { id: 'nextMonth', q: '5. 来月意識することは？' },
  ];

  function periodDates(level, key) {
    let start = level === 'week' ? key : key + '-01';
    const out = [];
    for (let d = start; level === 'week' ? out.length < 7 : LP.monthKey(d) === key; d = LP.addDays(d, 1)) out.push(d);
    return out;
  }

  function periodStats(dates) {
    const today = LP.today();
    const past = dates.filter((d) => d <= today);
    const set = new Set(dates);
    const days = past.map((d) => LP.get('days', d)).filter(Boolean);
    const T = LP.all('todos', (t) => set.has(t.date));
    const HB = habits();
    const logs = LP.all('habitLogs', (l) => set.has(l.date));
    const res = LP.all('blocks', (b) => set.has(b.date) && b.lane === 'result');
    const pl = LP.all('blocks', (b) => set.has(b.date) && b.lane === 'plan');
    const dur = (b) => LP.toMin(b.end) - LP.toMin(b.start);
    const byArea = {};
    res.forEach((b) => { const k = b.areaId || 'none'; byArea[k] = (byArea[k] || 0) + dur(b); });
    const byNeed = {};
    res.forEach((b) => { const a = LP.area(b.areaId); const k = a ? a.need : '未分類'; byNeed[k] = (byNeed[k] || 0) + dur(b); });
    const recorded = new Set([...days.map((d) => d.date), ...T.map((t) => t.date), ...logs.map((l) => l.date), ...res.map((b) => b.date), ...dates.filter(LP.exerciseDay)].filter((d) => d <= today));
    const scores = dates.map((d) => ((LP.get('days', d) || {}).review || {}).score || null);
    const sc = scores.filter((x) => x);
    const heart = Object.fromEntries(LP.HEART.map((h) => [h.id, [0, 0, 0, 0]]));
    days.forEach((d) => LP.HEART.forEach((h) => heart[h.id][((d.review || {}).heart || {})[h.id] || 0]++));
    const hab = HB.map((h) => {
      const c = [0, 0, 0, 0];
      past.forEach((d) => c[habitMark(h.id, d)]++);
      return { h, c };
    });
    const habO = hab.reduce((s, x) => s + x.c[1], 0);
    return {
      past, recorded: recorded.size, scores, scoreAvg: sc.length ? sc.reduce((a, b) => a + b, 0) / sc.length : null, scoreN: sc.length,
      todo: T.length, todoDone: T.filter((t) => t.done).length,
      todoA: T.filter((t) => String(t.priority).startsWith('A')).length, todoADone: T.filter((t) => String(t.priority).startsWith('A') && t.done).length,
      hab, habRate: HB.length && past.length ? habO / (HB.length * past.length) : 0,
      heart,
      declAm: days.filter((d) => d.declRead && d.declRead.am).length, declPm: days.filter((d) => d.declRead && d.declRead.pm).length,
      resMin: res.reduce((s, b) => s + dur(b), 0), planMin: pl.reduce((s, b) => s + dur(b), 0),
      // 最重点の予定と重なった結果の時間
      focusMin: res.reduce((s, r) => s + pl.filter((p) => p.isFocus && p.date === r.date).reduce((t, p) => t + Math.max(0, Math.min(LP.toMin(p.end), LP.toMin(r.end)) - Math.max(LP.toMin(p.start), LP.toMin(r.start))), 0), 0),
      byArea, byNeed,
      thanks: days.filter((d) => (d.review || {}).thanks).map((d) => [d.date, d.review.thanks]),
      causes: days.filter((d) => (d.review || {}).cause).map((d) => [d.date, d.review.cause, d.review.nextMove]),
    };
  }

  function planHead(level, title, sub, isCur, word) {
    return `
<header>
  <div class="seg" style="margin-top:0">${[['week', '週'], ['month', '月'], ['year', '年']].map(([v, n]) => `<button class="${level === v ? 'on' : ''}" data-act="rvLevel" data-v="${v}">${n}</button>`).join('')}</div>
  <div class="dnav">
    <button class="ar" data-act="rvMove" data-n="-1" aria-label="前の${word}">‹</button>
    <h1 class="n" style="font-size:28px">${title}</h1>
    <button class="ar" data-act="rvMove" data-n="1" aria-label="次の${word}">›</button>
  </div>
  <div class="dsub"><span>${sub}</span>${isCur ? '' : `<button data-act="rvNow">今${word}へ</button>`}</div>
  ${level === 'year' ? '' : `<div class="seg"><button class="${rvMode === 'plan' ? 'on' : ''}" data-act="rvMode" data-v="plan">計画</button><button class="${rvMode === 'review' ? 'on' : ''}" data-act="rvMode" data-v="review">振り返り</button></div>`}
</header>`;
  }
  function renderPlanHead(level, key, title, sub, isCur, word, body) {
    view.innerHTML = planHead(level, title, sub, isCur, word) + body;
  }

  function renderReview() {
    const level = rvLevel;
    const key = periodKey(level, rvAnchor);
    if (level === 'year') return renderPlanHead(level, key, `${key}年`, `${key}年・${LP.ageInYear(key)}歳になる年`, LP.yearKey(LP.today()) === key, '年', LP.planBody(level, key));
    const dates = periodDates(level, key);
    const nextKey = periodKey(level, level === 'week' ? LP.addDays(key, 7) : LP.addDays(dates[dates.length - 1], 1));
    const R = LP.get('reviews', `${level}:${key}`) || {};
    const ans = R.answers || {};
    const isCur = dates.includes(LP.today());
    const word = level === 'week' ? '週' : '月';
    const md = (d) => { const x = LP.parseYmd(d); return `${x.getMonth() + 1}/${x.getDate()}`; };
    const title = level === 'week' ? `${md(dates[0])}〜${md(dates[6])}` : `${key.slice(0, 4)}年${+key.slice(5)}月`;
    const sub = `${isCur ? `今${word}` : ''}${level === 'week' ? '・月曜はじまり' : ''}`;
    if (rvMode === 'plan') return renderPlanHead(level, key, title, sub, isCur, word, LP.planBody(level, key, dates));
    const S = periodStats(dates);
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
    const bar = (p, cls = '') => `<div class="bar ${cls}"><i style="width:${Math.min(100, p)}%"></i></div>`;
    const needs = ['生存', '愛と所属', '力', '自由', '楽しみ'];
    const needMax = Math.max(1, ...needs.map((n) => S.byNeed[n] || 0));

    view.innerHTML = planHead(level, title, sub, isCur, word) + `

<section class="focus">
  <h2>今${word}の最重点</h2>
  <textarea rows="2" data-pf="${level}:${key}" placeholder="この${word}いちばん大事なこと">${esc(periodFocus(level, key))}</textarea>
</section>

<section>
  <h2>積み上げ<em class="n">記録 ${S.recorded}/${S.past.length}日</em></h2>
  <div class="stats">
    <div><span>最重点の達成度</span><b class="n">${S.scoreAvg ? S.scoreAvg.toFixed(1) : '—'}<small>/10</small></b><em>${S.scoreN}日分の平均</em></div>
    <div><span>ToDo完了</span><b class="n">${pct(S.todoDone, S.todo)}<small>%</small></b><em>${S.todoDone}/${S.todo}件・A ${S.todoADone}/${S.todoA}</em></div>
    <div><span>黄金の習慣 ○</span><b class="n">${Math.round(S.habRate * 100)}<small>%</small></b><em>${S.past.length}日×${S.hab.length}項目</em></div>
    <div><span>宣言文を読んだ</span><b class="n">${S.declAm}<small>朝</small> ${S.declPm}<small>夜</small></b><em>${S.past.length}日中</em></div>
  </div>
  <p class="subh">毎日の達成度</p>
  <div class="spark ${level}">${dates.map((d) => { const v = S.scores[dates.indexOf(d)]; const x = LP.parseYmd(d);
    return `<button data-act="openDay" data-d="${d}" aria-label="${md(d)} 達成度 ${v || 'なし'}"><i style="height:${v ? v * 10 : 0}%" class="${d === LP.today() ? 'tdy' : ''}"></i><span class="n">${level === 'week' ? LP.WD[x.getDay()] : (x.getDate() === 1 || x.getDate() % 5 === 0 ? x.getDate() : '')}</span></button>`; }).join('')}</div>
</section>

<section>
  <h2>時間の使い方<em class="n">結果 ${LP.fmtDur(S.resMin)} / 予定 ${LP.fmtDur(S.planMin)}</em></h2>
  ${S.resMin ? `<p class="subh" style="margin-top:0">5つの欲求のバランス（結果の時間）</p>
  ${needs.map((n) => `<div class="kv"><span>${n}</span><span class="n">${LP.fmtDur(S.byNeed[n] || 0)}</span></div>${bar(((S.byNeed[n] || 0) / needMax) * 100)}`).join('')}
  ${S.byNeed['未分類'] ? `<p class="hint">分野なし ${LP.fmtDur(S.byNeed['未分類'])}（予定・結果に分野を付けると反映されます）</p>` : ''}
  <p class="hint">最重点の時間として実行：${LP.fmtDur(S.focusMin)}</p>` : '<p class="empty">結果の記録がまだありません。</p>'}
</section>

<section>
  <h2>黄金の習慣<em>○の日数</em></h2>
  ${S.hab.map(({ h, c }) => level === 'week'
    ? `<div class="hrow"><span>${esc(h.name)}</span><span class="dots">${dates.map((d) => { const v = habitMark(h.id, d); return `<i class="s${v}">${LP.MARKS[v] || '・'}</i>`; }).join('')}</span></div>`
    : `<div class="kv"><span>${esc(h.name)}</span><span class="n">○${c[1]} △${c[2]} ×${c[3]}</span></div>${bar(pct(c[1], S.past.length), 'g')}`).join('')}
</section>

<section>
  <h2>食事・運動・出費の達成<em>○=1 △=0.5 ×=0 の平均</em></h2>
  ${[['meal', '食事'], ['exercise', '運動'], ['money', '出費']].map(([k, n]) => {
    const c = [0, 0, 0, 0]; S.past.forEach((d) => c[gradeMark(k, d)]++);
    const m = c[1] + c[2] + c[3], rate = m ? Math.round(((c[1] + c[2] * 0.5) / m) * 100) : null;
    return `<div class="kv"><span>${n}</span><span class="n">${rate === null ? '未記入' : `達成度 ${rate}%`}・○${c[1]} △${c[2]} ×${c[3]}</span></div>`
      + (level === 'week' ? `<div class="dots" style="margin:2px 0 6px">${dates.map((d) => { const v = gradeMark(k, d); return `<i class="s${v}" title="${md(d)}">${LP.MARKS[v] || '・'}</i>`; }).join('')}</div>` : bar(rate || 0, 'g'));
  }).join('')}
</section>

${LP.foodPeriod(dates)}

${LP.exercisePeriod(dates)}

<section>
  <h2>心（理念）<em>○の日数</em></h2>
  ${LP.HEART.map((h) => `<div class="kv"><span>${h.name}</span><span class="n">○${S.heart[h.id][1]} △${S.heart[h.id][2]} ×${S.heart[h.id][3]}</span></div>`).join('')}
</section>

${S.causes.length ? `<section><h2>毎日の「ずれ」の原因と一手</h2><ul class="gaps">${S.causes.map(([d, c, n]) => `<li><span class="tag">${md(d)}</span><span>${esc(c)}${n ? `<br><small style="color:var(--sub)">→ ${esc(n)}</small>` : ''}</span></li>`).join('')}</ul></section>` : ''}
${S.thanks.length ? `<section><h2>感謝したこと</h2><ul class="gaps">${S.thanks.map(([d, t]) => `<li><span class="tag">${md(d)}</span><span>${esc(t)}</span></li>`).join('')}</ul></section>` : ''}

<section class="rv">
  <h2>${level === 'week' ? '週の振り返り' : '月の振り返り5問'}<em>${level === 'week' ? '日曜に10分' : '月末に20分'}</em></h2>
  ${(() => { const W = expenses((e) => dates.includes(e.date) && e.kind3 === 'waste'); const all = expenses((e) => dates.includes(e.date));
    return all.length ? `<p class="subh">この${word}の支出 ${LP.yen(sumAmt(all))}</p>${k3Bar(all)}${W.length ? `<p class="subh">浪費 ${W.length}件</p><ul class="exp">${W.map((e) => expRow(e, true)).join('')}</ul>` : ''}` : ''; })()}
  ${(level === 'week' ? WEEK_Q : MONTH_Q).map((q) => `<label for="rq-${q.id}">${q.q}${q.hint ? `<span>${q.hint}</span>` : ''}</label><textarea class="t" id="rq-${q.id}" data-rq="${level}:${key}:${q.id}">${esc(ans[q.id])}</textarea>`).join('')}
  <label for="rq-next">来${word}の最重点<span>来${word}の今日画面の上に出ます</span></label>
  <textarea class="t" id="rq-next" data-pf="${level}:${nextKey}">${esc(periodFocus(level, nextKey))}</textarea>
  <p class="hint">入力した内容は自動で保存されます。${R.updatedAt ? '最終更新 ' + new Date(R.updatedAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</p>
</section>`;
  }

  // ---------- お金 ----------
  const expenses = (pred) => LP.all('expenses', pred).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  const k3 = (id) => LP.KIND3.find((k) => k.id === id) || LP.KIND3[1];
  const sumAmt = (L) => L.reduce((s, e) => s + (+e.amount || 0), 0);
  const SRC = { applepay: 'ウォレット', manual: '手入力', statement: '明細', zaim: 'Zaim', receipt: 'レシート', muse: 'Muse', seed: '' };
  const hasRef = (e, k) => !!((e.refs || {})[k] || (k === 'statement' && e.statementRef));
  const expRow = (e, showDate) => `
    <li>
      <button class="k3 ${e.kind3} ${e.kind3Confirmed ? '' : 'tent'}" data-act="cycleK3" data-id="${e.id}" aria-label="区分 ${k3(e.kind3).name}${e.kind3Confirmed ? '' : '（未確定）'}">${k3(e.kind3).short}</button>
      <button class="tt" data-act="editExp" data-id="${e.id}">${esc(e.payee || '（内容なし）')}<small>${showDate ? +e.date.slice(5, 7) + '/' + +e.date.slice(8) + ' ' : ''}${e.time || ''} ${esc(e.category)}${SRC[e.source.kind] ? '・' + SRC[e.source.kind] : ''}${(e.items || []).length ? `・品目${e.items.length}点` : ''}${hasRef(e, 'zaim') ? '・Zaim✓' : ''}${hasRef(e, 'statement') ? '・明細✓' : ''}</small></button>
      <span class="amt n">${LP.yen(e.amount)}</span>
    </li>`;
  const k3Bar = (L) => {
    const t = sumAmt(L) || 1;
    return `<div class="k3bar">${LP.KIND3.map((k) => `<i class="${k.id}" style="width:${(sumAmt(L.filter((e) => e.kind3 === k.id)) / t) * 100}%"></i>`).join('')}</div>
      <div class="k3leg n">${LP.KIND3.map((k) => { const v = sumAmt(L.filter((e) => e.kind3 === k.id)); return `<span><i class="${k.id}"></i>${k.name} ${LP.yen(v)}（${Math.round((v / t) * 100)}%）</span>`; }).join('')}</div>`;
  };

  function todayMoneySection() {
    const L = expenses((e) => e.date === cur);
    return `
<section id="sMoney">
  <h2>出費<em class="n total">${LP.yen(sumAmt(L))}</em></h2>
  <div class="grow"><span>今日の達成</span>${gradeBtns('money', '出費')}</div>
  ${L.length ? `<ul class="exp">${L.map((e) => expRow(e)).join('')}</ul>${k3Bar(L)}` : '<p class="empty">まだありません。</p>'}
  <div class="add2">
    <input id="xAmt" type="number" inputmode="numeric" placeholder="金額" aria-label="金額">
    <input id="xTx" placeholder="内容（例：PayPay ランチ）" enterkeyhint="done" aria-label="内容">
    <button data-act="addExp" aria-label="出費を追加">＋</button>
  </div>
  <div class="row"><button class="btn" data-act="rcStart">レシート・利用明細を読み取る</button></div>
  <p class="hint">投・消・浪をタップで切り替え。点線は推測なので、タップして確定します。${LP.setting('inboxUrl') ? `<button class="link" data-act="sync">受け箱から取り込む</button>` : ''}</p>
</section>`;
  }

  let moneyMonth = LP.monthKey(LP.today());
  function renderMoney() {
    const mk = moneyMonth;
    const L = expenses((e) => LP.monthKey(e.date) === mk);
    const total = sumAmt(L);
    const prevKey = (() => { const d = LP.parseYmd(mk + '-01'); d.setMonth(d.getMonth() - 1); return LP.monthKey(LP.ymd(d)); })();
    const prevTotal = sumAmt(expenses((e) => LP.monthKey(e.date) === prevKey));
    const tent = L.filter((e) => !e.kind3Confirmed);
    const cats = LP.CATEGORY_NAMES.map((c) => [c, sumAmt(L.filter((e) => e.category === c))]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]);
    const cmax = Math.max(1, ...cats.map((x) => x[1]));
    const waste = L.filter((e) => e.kind3 === 'waste');
    const A = LP.all('assets').sort((a, b) => b.id.localeCompare(a.id));
    const latest = A[0];
    const T = LP.setting('assetTargets') || {};
    const tg = [['short', '短期'], ['mid', '中期'], ['long', '長期']].filter(([k]) => T[k] && T[k].amount);
    const amax = Math.max(1, ...A.map((a) => a.total || 0));
    const wage = LP.setting('hourlyValue');
    view.innerHTML = `
<header>
  <div class="dnav">
    <button class="ar" data-act="moMove" data-n="-1" aria-label="前の月">‹</button>
    <h1 class="n" style="font-size:28px">${mk.slice(0, 4)}年${+mk.slice(5)}月のお金</h1>
    <button class="ar" data-act="moMove" data-n="1" aria-label="次の月">›</button>
  </div>
  <p class="htotal n"><small>支出</small>${LP.yen(total)}</p>
  ${prevTotal ? `<div class="dsub n"><span>先月 ${LP.yen(prevTotal)}</span></div>` : ''}
</header>

<section>
  <h2>投資・消費・浪費<em>${tent.length ? `未確定 ${tent.length}件` : 'すべて確定済み'}</em></h2>
  ${L.length ? k3Bar(L) : '<p class="empty">この月の支出はまだありません。</p>'}
  ${tent.length ? `<div class="row"><button class="btn" data-act="confirmAll">推測のまま${tent.length}件を確定する</button></div>` : ''}
</section>

${waste.length ? `<section>
  <h2>浪費の見直し<em class="n">${LP.yen(sumAmt(waste))}${wage ? `・時給換算 ${(sumAmt(waste) / wage).toFixed(1)}時間` : ''}</em></h2>
  <ul class="exp">${waste.map((e) => expRow(e, true)).join('')}</ul>
</section>` : ''}

${cats.length ? `<section>
  <h2>カテゴリ別</h2>
  ${cats.map(([c, v]) => `<div class="kv"><span>${c}</span><span class="n">${LP.yen(v)}</span></div><div class="bar"><i style="width:${(v / cmax) * 100}%"></i></div>`).join('')}
</section>` : ''}

<section>
  <h2>資産<em>${latest ? `${+latest.id.slice(5)}月末の記録` : 'まだ記録がありません'}</em></h2>
  ${latest ? `<p class="big n">${LP.man(latest.total)}<small>円</small></p>
  ${LP.ASSET_ITEMS.filter((i) => latest.items[i.id]).map((i) => `<div class="kv"><span>${i.name}</span><span class="n">${i.minus ? '−' : ''}${LP.man(latest.items[i.id])}</span></div>`).join('')}` : ''}
  ${tg.length && latest ? `<p class="subh">目標までの道のり</p>${tg.map(([k, n]) => `<div class="kv"><span>${n}：${esc(T[k].label || LP.man(T[k].amount))}</span><span class="n">${Math.min(100, Math.round((latest.total / T[k].amount) * 100))}%</span></div><div class="bar g"><i style="width:${Math.min(100, (latest.total / T[k].amount) * 100)}%"></i></div>`).join('')}` : ''}
  <div class="row"><button class="btn pri" data-act="editAsset">${mk.slice(0, 4)}年${+mk.slice(5)}月末の資産を記録</button></div>
  ${A.length > 1 ? `<p class="subh">推移</p>${A.slice(0, 12).map((a) => `<div class="kv"><span class="n">${a.id.replace('-', '/')}</span><span class="n">${LP.man(a.total)}</span></div><div class="bar g"><i style="width:${((a.total || 0) / amax) * 100}%"></i></div>`).join('')}` : ''}
  <button class="link" data-act="editTargets">資産の目標と時給を設定</button>
</section>

<section>
  <h2>この月の支出<em class="n">${L.length}件</em></h2>
  ${L.length ? `<ul class="exp">${L.map((e) => expRow(e, true)).join('')}</ul>` : '<p class="empty">今日画面の「出費」から入力できます。</p>'}
  <div class="row"><button class="btn" data-act="rcStart">レシート・利用明細を読み取る</button></div>
</section>

<section>
  <h2>Claudeに渡す<em>${LP.setting('moneySentAt') ? '前回 ' + new Date(LP.setting('moneySentAt')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</em></h2>
  <p class="hint" style="margin:0 0 8px">資産・目標・直近12か月の支出の合計を渡します。店名やメモは含みません。</p>
  <div class="row"><button class="btn pri" data-act="copyMoney">集計をコピー</button>${hubOn() && LP.setting('moneyShareOn') ? '<button class="btn" data-act="sendMoney">いま送る</button>' : ''}</div>
  ${hubOn() ? `<label class="sw"><input type="checkbox" data-in="moneyShareOn" ${LP.setting('moneyShareOn') ? 'checked' : ''}> 自分のスプレッドシートへ自動で送る</label>` : '<p class="hint">設定で連携ハブを登録すると、自動で送れます。手順：docs/claude-setup.md</p>'}
</section>

<section>
  <h2>カード明細を取り込む</h2>
  <p class="hint" style="margin:0 0 8px">スクショは上の「レシート・利用明細を読み取る」から入れられます。日付,店名,金額 の行があるときは、ここに貼り付けます。</p>
  <input class="fld" id="stCard" placeholder="カード名（例：アメックス）" value="${esc(LP.setting('lastStatementCard') || '')}">
  <div style="height:6px"></div>
  <textarea class="t" id="stRows" rows="4" placeholder="2027-01-05,スターバックス 渋谷,680&#10;2027-01-06,紀伊國屋書店,2420"></textarea>
  <div class="row"><button class="btn pri" data-act="importStatement">内容を確認する</button></div>
</section>`;
  }

  function openExpSheet(id) {
    const e = LP.get('expenses', id);
    $('sheetIn').innerHTML = `
      <h3>出費を直す</h3>
      <div class="two">
        <div><label class="fl" for="eA">金額</label><input class="fld n" id="eA" type="number" inputmode="numeric" value="${e.amount}"></div>
        <div><label class="fl" for="eD">日付</label><input class="fld n" id="eD" type="date" value="${e.date}"></div>
      </div>
      <label class="fl" for="eP">内容・店名</label><input class="fld" id="eP" value="${esc(e.payee)}">
      <label class="fl" for="eC">カテゴリ</label>
      <select class="fld" id="eC">${LP.CATEGORY_NAMES.map((c) => `<option ${c === e.category ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <label class="fl">区分</label>
      <div class="seg l" id="eK">${LP.KIND3.map((k) => `<button class="${k.id === e.kind3 ? 'on' : ''}" data-act="pickK3" data-v="${k.id}">${k.name}</button>`).join('')}</div>
      <p class="hint">${LP.KIND3.map((k) => `${k.name}＝${k.note}`).join('・')}</p>
      <label class="fl" for="eM">メモ</label><input class="fld" id="eM" value="${esc(e.memo || '')}">
      ${e.card ? `<p class="hint">支払い：${esc(e.card)}</p>` : ''}
      ${(e.items || []).length ? `<label class="fl">品目</label>${e.items.map((i) => `<div class="kv"><span>${esc(i.name || '（品名なし）')}</span><span class="n">${i.amount == null ? '—' : LP.yen(i.amount)}</span></div>`).join('')}` : ''}
      <button class="link" data-act="rcEdit" data-id="${e.id}">${(e.items || []).length ? '品目を直す' : '＋ 品目を書く'}</button>
      <div class="row"><button class="btn pri" data-act="saveExp" data-id="${e.id}">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>
      <div class="row"><button class="btn dan" data-act="delExp" data-id="${e.id}">削除</button></div>`;
    $('sheetIn').dataset.k3 = e.kind3;
    $('sheet').classList.add('open');
  }

  function openAssetSheet() {
    const mk = moneyMonth;
    const a = LP.get('assets', mk) || { items: {} };
    const prev = LP.all('assets', (x) => x.id < mk).sort((x, y) => y.id.localeCompare(x.id))[0];
    const v = (id) => (a.items[id] != null ? a.items[id] / 1e4 : prev && prev.items[id] != null ? prev.items[id] / 1e4 : '');
    $('sheetIn').innerHTML = `
      <h3>${mk.slice(0, 4)}年${+mk.slice(5)}月末の資産（万円）</h3>
      ${prev && !LP.get('assets', mk) ? '<p class="hint">前回の記録を入れてあります。変わったところだけ直してください。</p>' : ''}
      ${LP.ASSET_ITEMS.map((i) => `<label class="fl" for="as-${i.id}">${i.name}</label><input class="fld n" id="as-${i.id}" type="number" inputmode="decimal" value="${v(i.id)}" placeholder="0">`).join('')}
      <div class="row"><button class="btn pri" data-act="saveAsset">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>`;
    $('sheet').classList.add('open');
  }

  function openTargetSheet() {
    const T = LP.setting('assetTargets') || {};
    const row = (k, n) => `<label class="fl" for="tg-${k}">${n}の目標（万円）</label>
      <div class="two"><input class="fld n" id="tg-${k}" type="number" inputmode="numeric" value="${T[k] && T[k].amount ? T[k].amount / 1e4 : ''}"><input class="fld" id="tl-${k}" placeholder="呼び名（例：1年以内に5,000万）" value="${esc((T[k] && T[k].label) || '')}"></div>`;
    $('sheetIn').innerHTML = `
      <h3>資産の目標と時給</h3>
      ${row('short', '短期')}${row('mid', '中期')}${row('long', '長期')}
      <label class="fl" for="tg-wage">自分の時給（円）<span class="hint">浪費を時間に換算するのに使います</span></label>
      <input class="fld n" id="tg-wage" type="number" inputmode="numeric" value="${LP.setting('hourlyValue') || ''}">
      <div class="row"><button class="btn pri" data-act="saveTargets">保存</button><button class="btn" data-act="closeSheet">閉じる</button></div>`;
    $('sheet').classList.add('open');
  }

  function newExpense(f, source) {
    const cat = f.category || LP.guessCategory(f.payee);
    return LP.add('expenses', Object.assign({ category: cat, kind3: LP.guessKind3(cat, f.payee), kind3Confirmed: false, memo: '' }, f, { category: cat }), source);
  }

  // 受け箱（Googleスプレッドシート＋Apps Script）から、ウォレット決済を取り込む
  let syncing = false;
  async function syncInbox(manual) {
    const url = LP.setting('inboxUrl'), token = LP.setting('inboxToken') || '';
    if (!url) { if (manual) toast('設定で受け箱のURLを入れてください'); return 0; }
    if (syncing) return 0;
    syncing = true;
    try {
      const since = LP.setting('inboxSince') || '';
      const r = await fetch(`${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}&since=${encodeURIComponent(since)}`);
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || '受け箱が応答しません');
      let n = 0, last = since;
      (j.rows || []).forEach((row) => {
        if (row.at > last) last = row.at;
        if (LP.findBySource('expenses', null, row.id) || LP.all('expenses', (e) => (e.refs || {}).applepay === row.id).length) return;
        const at = new Date(row.at);
        const date = LP.ymd(at), amount = LP.parseAmount(row.amount);
        // 先にレシートを撮ってあった支払いは、そのレシートに印を付けるだけにする
        // 明細のスクショが先のときも同じ。明細に時刻がなければ、日付のずれを前後2日まで見る
        const min = at.getHours() * 60 + at.getMinutes();
        const near = (e) => e.source.kind === 'receipt' ? e.date === date
          : e.source.kind === 'statement' && (e.time ? e.date === date && Math.abs(LP.toMin(e.time) - min) <= 10 : LP.addDays(date, -2) <= e.date && e.date <= LP.addDays(date, 2));
        const rc = LP.all('expenses', (e) => +e.amount === amount && !hasRef(e, 'applepay') && near(e))[0];
        if (rc) { LP.update('expenses', rc.id, { refs: Object.assign({}, rc.refs, { applepay: row.id }), card: rc.card || row.card || '' }); n++; return; }
        newExpense({
          date, time: LP.toHHMM(at.getHours() * 60 + at.getMinutes()), amount,
          payee: String(row.merchant || '').trim() || String(row.card || '').trim() || 'ウォレット決済', card: row.card || '', memo: row.note || '',
        }, { kind: row.source || 'applepay', externalId: row.id });
        n++;
      });
      LP.setSetting('inboxSince', last);
      LP.setSetting('inboxSyncedAt', new Date().toISOString());
      if (n) { render(); toast(`ウォレット決済を${n}件取り込みました`); } else if (manual) toast('新しい決済はありません');
      return n;
    } catch (e) {
      if (manual) toast('取り込めませんでした：' + e.message);
      return 0;
    } finally { syncing = false; }
  }

  // 後から届く記録（明細・Zaim）を、その場の記録と突き合わせる。
  // 同じ金額で日付が前後2日以内のものを同じ支払いとみなし、二重に数えない。候補が複数なら店名が近い方
  const bigrams = (t) => { t = String(t || '').replace(/\s/g, '').toLowerCase(); const o = new Set(); for (let i = 0; i < t.length - 1; i++) o.add(t.slice(i, i + 2)); return o; };
  const sim = (a, b) => { const A = bigrams(a), B = bigrams(b); let n = 0; A.forEach((x) => B.has(x) && n++); return n / Math.max(1, Math.min(A.size, B.size)); };
  function matchOrAdd(kind, ext, f) {
    if (LP.findBySource('expenses', null, ext) || LP.all('expenses', (e) => (e.refs || {})[kind] === ext || e.statementRef === ext).length) return 'skip';
    const dd = (d) => Math.abs((LP.parseYmd(d) - LP.parseYmd(f.date)) / 864e5);
    const C = LP.all('expenses', (e) => !hasRef(e, kind) && e.source.kind !== kind && +e.amount === +f.amount && dd(e.date) <= 2)
      .sort((a, b) => sim(b.payee, f.payee) - sim(a.payee, f.payee) || dd(a.date) - dd(b.date));
    if (C[0]) {
      const e = C[0];
      LP.update('expenses', e.id, { refs: Object.assign({}, e.refs, { [kind]: ext }), card: e.card || f.card || '', payee: e.payee || f.payee });
      return 'match';
    }
    newExpense(Object.assign({ time: '' }, f), { kind, externalId: ext });
    return 'add';
  }

  function importStatement() {
    const card = $('stCard').value.trim() || 'カード';
    const { rows, bad } = LP.statementRows($('stRows').value);
    if (!rows.length) return toast('読める行がありません（日付,店名,金額）');
    LP.statementReview(rows.map((r) => Object.assign(r, { service: card })));
    if (bad) toast(`読めない行が${bad}件ありました`);
  }

  // ---------- 連携ハブ（Apps Script）：Zaim・Googleカレンダー ----------
  const hubOn = () => !!LP.setting('inboxUrl');
  async function hubGet(params) {
    const url = LP.setting('inboxUrl');
    const q = new URLSearchParams(Object.assign({ token: LP.setting('inboxToken') || '' }, params));
    const j = await (await fetch(`${url}${url.includes('?') ? '&' : '?'}${q}`)).json();
    if (!j.ok) throw new Error(j.error === 'token' ? '合言葉が違います' : j.error || '連携ハブが応答しません');
    return j;
  }
  async function hubPost(body) {
    // text/plain で送ると、ブラウザの事前確認なしでApps Scriptに届く
    const r = await fetch(LP.setting('inboxUrl'), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: LP.setting('inboxToken') || '' }, body)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '連携ハブが応答しません');
    return j;
  }

  let zaimBusy = false;
  async function syncZaim(manual) {
    if (!hubOn() || !LP.setting('zaimOn') || zaimBusy) { if (manual && !LP.setting('zaimOn')) toast('設定でZaim連携をオンにしてください'); return; }
    const last = LP.setting('zaimSyncedAt');
    if (!manual && last && Date.now() - new Date(last) < 3600e3) return; // 自動は1時間に1回
    zaimBusy = true;
    try {
      const j = await hubGet({ action: 'zaim', start: LP.addDays(LP.today(), -45), end: LP.today() });
      const c = { add: 0, match: 0, skip: 0 };
      (j.rows || []).forEach((m) => {
        const amount = LP.parseAmount(m.amount);
        if (!amount) return;
        c[matchOrAdd('zaim', 'zaim:' + m.id, { date: m.date, amount, payee: m.place || m.name || m.comment || 'Zaim', memo: m.comment && m.comment !== m.place ? m.comment : '' })]++;
      });
      LP.setSetting('zaimSyncedAt', new Date().toISOString());
      if (c.add || c.match) render();
      if (manual || c.add || c.match) toast(`Zaim：追加${c.add}件・照合${c.match}件`);
    } catch (e) { if (manual) toast('Zaimから取り込めませんでした：' + e.message); }
    finally { zaimBusy = false; }
  }

  // ---------- お金の集計を資産計画（Claude）に渡す ----------
  // 渡すのは目標・資産・月ごとの支出の合計だけ。店名やメモなどの明細は含めない
  // 行の形：[種類, 期間, 項目, 値]
  const MONEY_HEAD = ['種類', '期間', '項目', '値（円・件）'];
  function moneyRows() {
    const rows = [];
    const T = LP.setting('assetTargets') || {};
    [['short', '短期'], ['mid', '中期'], ['long', '長期']].forEach(([k, n]) => { if (T[k] && T[k].amount) rows.push(['目標', n, T[k].label || '', T[k].amount]); });
    LP.all('assets').sort((a, b) => b.id.localeCompare(a.id)).forEach((a) => {
      rows.push(['資産', a.id, '純資産', a.total || 0]);
      LP.ASSET_ITEMS.forEach((i) => { if (a.items[i.id]) rows.push(['資産', a.id, i.name, a.items[i.id]]); });
    });
    const d = LP.parseYmd(LP.monthKey(LP.today()) + '-01');
    for (let n = 0; n < 12; n++, d.setMonth(d.getMonth() - 1)) {
      const mk = LP.monthKey(LP.ymd(d));
      const L = expenses((e) => LP.monthKey(e.date) === mk);
      if (!L.length) continue;
      rows.push(['支出', mk, '合計', sumAmt(L)], ['支出', mk, '件数', L.length], ['支出', mk, '区分が未確定の件数', L.filter((e) => !e.kind3Confirmed).length]);
      LP.KIND3.forEach((k) => rows.push(['支出', mk, '区分：' + k.name, sumAmt(L.filter((e) => e.kind3 === k.id))]));
      LP.CATEGORY_NAMES.forEach((c) => { const v = sumAmt(L.filter((e) => e.category === c)); if (v) rows.push(['支出', mk, 'カテゴリ：' + c, v]); });
    }
    return rows;
  }
  async function copyMoney() {
    const rows = moneyRows();
    if (!rows.length) return toast('まだお金の記録がありません');
    const text = [`人生経営アプリのお金の集計（${LP.today()} 時点）`, ...[MONEY_HEAD, ...rows].map((r) => r.map((x) => String(x).replace(/[\t\n]/g, ' ')).join('\t'))].join('\n');
    try { await navigator.clipboard.writeText(text); toast('コピーしました。Claudeに貼り付けてください'); }
    catch (e) {
      $('sheetIn').innerHTML = `<h3>お金の集計</h3><p class="hint">自動でコピーできませんでした。下の文字を全部選んでコピーしてください。</p><textarea class="t" id="mnTx" rows="10" readonly>${esc(text)}</textarea><div class="row"><button class="btn" data-act="closeSheet">閉じる</button></div>`;
      $('sheet').classList.add('open');
    }
  }
  let moneyBusy = false;
  async function sendMoney(manual) {
    if (!hubOn() || !LP.setting('moneyShareOn')) { if (manual) toast(hubOn() ? '先に自動送信をオンにしてください' : '先に設定で連携ハブを登録してください'); return; }
    if (moneyBusy) return;
    const rows = moneyRows();
    const key = JSON.stringify(rows);
    if (!rows.length) { if (manual) toast('まだお金の記録がありません'); return; } // 空のデータで上書きしない
    if (!manual && key === LP.setting('moneySentKey')) return; // 変わっていなければ送らない
    moneyBusy = true;
    try {
      // 古い版のハブに送ると決済と間違えて受け箱に入るので、対応しているか先に確かめる
      if (!(await hubGet({ action: 'ping' })).money) throw new Error('連携ハブのスクリプトを新しい版にしてください');
      await hubPost({ action: 'saveMoney', rows });
      LP.setSetting('moneySentKey', key);
      LP.setSetting('moneySentAt', new Date().toISOString());
      if (tab === 'money' && !$('sheet').classList.contains('open') && !$('stRows').value) render();
      if (manual) toast('集計を送りました');
    } catch (e) { if (manual) toast('送れませんでした：' + e.message); else console.warn(e); }
    finally { moneyBusy = false; }
  }

  // Googleカレンダー：その日の予定を「予定」列に並べる（source.kind = gcal、externalId = 予定のID）
  const calOn = () => hubOn() && LP.setting('calendarOn');
  const calSyncedAt = {};
  const allDay = {};
  const localHHMM = (iso, d) => {
    const t = new Date(iso);
    const td = LP.ymd(t);
    if (td < d) return '00:00';
    if (td > d) return '24:00';
    return LP.toHHMM(t.getHours() * 60 + t.getMinutes());
  };
  const toISO = (d, hhmm) => { const x = LP.parseYmd(d); x.setMinutes(LP.toMin(hhmm)); return x.toISOString(); };
  async function syncCalendar(d, force) {
    if (!calOn()) return;
    if (!force && calSyncedAt[d] && Date.now() - calSyncedAt[d] < 120e3) return;
    calSyncedAt[d] = Date.now();
    try {
      const j = await hubGet({ action: 'events', start: d, end: d });
      let changed = false;
      const seen = new Set();
      allDay[d] = [];
      (j.events || []).forEach((ev) => {
        if (ev.allDay) return allDay[d].push(ev.title);
        const f = { title: ev.title || '（無題）', start: localHHMM(ev.start, d), end: localHHMM(ev.end, d), location: ev.location || '', calendar: ev.calendar };
        if (LP.toMin(f.end) <= LP.toMin(f.start)) return;
        seen.add(ev.id);
        const b = LP.findBySource('blocks', 'gcal', ev.id);
        if (b && b.deleted) return; // アプリで消したものは出さない
        if (!b) {
          // アプリから送った直後の予定は、同じ時刻・題名の手元の予定に結びつける
          const mine = LP.all('blocks', (x) => x.date === d && x.lane === 'plan' && x.source.kind !== 'gcal' && x.title === f.title && x.start === f.start && x.end === f.end)[0];
          if (mine) LP.update('blocks', mine.id, { source: { kind: 'gcal', externalId: ev.id, origin: 'app' } });
          else LP.add('blocks', Object.assign({ date: d, lane: 'plan' }, f), { kind: 'gcal', externalId: ev.id });
          changed = true;
        }
        else if (b.title !== f.title || b.start !== f.start || b.end !== f.end || b.date !== d) { LP.update('blocks', b.id, Object.assign({ date: d }, f)); changed = true; }
      });
      LP.all('blocks', (b) => b.date === d && b.source.kind === 'gcal' && !seen.has(b.source.externalId)).forEach((b) => { LP.remove('blocks', b.id); changed = true; });
      if ((changed || allDay[d].length) && tab === 'today' && cur === d) render();
    } catch (e) { console.warn(e); }
  }
  async function pushBlockToCalendar(b, kind) {
    try {
      if (kind === 'add') {
        const j = await hubPost({ action: 'addEvent', title: b.title, start: toISO(b.date, b.start), end: toISO(b.date, b.end) });
        LP.update('blocks', b.id, { source: { kind: 'gcal', externalId: j.id, origin: 'app' } });
      } else if (kind === 'update') {
        const j = await hubPost({ action: 'updateEvent', id: b.source.externalId, title: b.title, start: toISO(b.date, b.start), end: toISO(b.date, b.end) });
        if (j.id && j.id !== b.source.externalId) LP.update('blocks', b.id, { source: Object.assign({}, b.source, { externalId: j.id }) });
      } else if (kind === 'delete') await hubPost({ action: 'deleteEvent', id: b.source.externalId });
    } catch (e) { toast('Googleカレンダーに反映できませんでした：' + e.message); }
  }

  // ---------- 理念・目標 ----------
  function editions() {
    const s = new Set([edition()]);
    LP.all('principles').forEach((p) => s.add(p.edition));
    LP.all('goals').forEach((g) => s.add(g.edition));
    return [...s].sort().reverse();
  }

  // ---------- 設定 ----------
  function renderSettings() {
    const c = LP.counts();
    const ws = LP.setting('weekStart');
    const lastBk = LP.setting('lastBackupAt');
    view.innerHTML = `
<header><div class="dnav"><h1>設定</h1></div></header>
<section>
  <h2>週の始まり</h2>
  <div class="seg l"><button class="${ws === 1 ? 'on' : ''}" data-act="weekStart" data-v="1">月曜</button><button class="${ws === 0 ? 'on' : ''}" data-act="weekStart" data-v="0">日曜</button></div>
  <h2 style="margin-top:16px">生年月日</h2>
  <input class="fld n" type="date" data-in="birthDate" value="${esc(LP.setting('birthDate') || '')}" aria-label="生年月日">
  <p class="hint">年齢の表示に使います。このiPhoneの中だけに保存されます。</p>
  <h2 style="margin-top:16px">タイムラインの開始</h2>
  <select class="fld" data-in="dayStart">${[4, 5, 6, 7, 8].map((h) => `<option value="${h}" ${LP.setting('dayStartHour') === h ? 'selected' : ''}>${h}時から</option>`).join('')}</select>
</section>
<section>
  <h2>連携ハブ（ウォレット決済・Zaim・カレンダー・Muse受け箱）<em>${LP.setting('inboxSyncedAt') ? '前回 ' + new Date(LP.setting('inboxSyncedAt')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未設定'}</em></h2>
  <label class="fl" for="inUrl">受け箱のURL（Apps ScriptのウェブアプリURL）</label>
  <input class="fld" id="inUrl" data-in="inboxUrl" value="${esc(LP.setting('inboxUrl') || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off">
  <label class="fl" for="inTok">合言葉</label>
  <input class="fld" id="inTok" data-in="inboxToken" value="${esc(LP.setting('inboxToken') || '')}" autocapitalize="off" autocorrect="off">
  <label class="sw"><input type="checkbox" data-in="calendarOn" ${LP.setting('calendarOn') ? 'checked' : ''}> Googleカレンダーと予定を同期する</label>
  <label class="sw"><input type="checkbox" data-in="zaimOn" ${LP.setting('zaimOn') ? 'checked' : ''}> Zaimの記録を取り込む${LP.setting('zaimSyncedAt') ? `<small>（前回 ${new Date(LP.setting('zaimSyncedAt')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）</small>` : ''}</label>
  <label class="sw"><input type="checkbox" data-in="museInboxOn" ${LP.setting('museInboxOn') === false ? '' : 'checked'}> Muse受け箱を取り込む<small>（未処理の提案 ${LP.musePendingCount ? LP.musePendingCount() : 0}件${LP.setting('museSyncedAt') ? '・前回 ' + new Date(LP.setting('museSyncedAt')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}）</small></label>
  <div class="row"><button class="btn" data-act="hubCheck">つながりを確認</button><button class="btn" data-act="syncAll">いま取り込む</button></div>
  <p class="hint">設定のしかた：docs/muse-setup.md・docs/money-setup.md・docs/calendar-setup.md</p>
</section>
<section>
  <h2>レシート・利用明細・食事の読み取り<em>${LP.setting('claudeKey') ? '設定済み' : '未設定'}</em></h2>
  <label class="fl" for="ckKey">Claude APIキー</label>
  <input class="fld" id="ckKey" type="password" data-in="claudeKey" value="${esc(LP.setting('claudeKey') || '')}" placeholder="sk-ant-…" autocomplete="off" autocapitalize="off" autocorrect="off">
  <p class="hint">キーはこのiPhoneの中だけに保存し、バックアップにも入れません。写真やスクショは読み取りのときだけClaudeに送り、アプリには残しません。手順：docs/receipt-setup.md・docs/food-setup.md</p>
</section>
<section>
  <h2>Appleカレンダー<em>${LP.setting('icalImportedAt') ? '前回 ' + new Date(LP.setting('icalImportedAt')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '未取り込み'}</em></h2>
  <p class="hint" style="margin:0">ショートカットで予定をコピーし、今日画面の「Appleカレンダーから貼り付け」で取り込みます。手順：docs/apple-calendar-setup.md</p>
</section>
<section>
  <h2>朝・夜・日曜の合図</h2>
  <p class="hint" style="margin:0">リマインダーで7:00・23:30・日曜21:00に合図を出し、ホーム画面のアイコンから開きます（Safariで開くとデータが別になります）。手順：docs/notify-setup.md</p>
</section>
<section>
  <h2>バックアップ<em>${lastBk ? '前回 ' + new Date(lastBk).toLocaleDateString('ja-JP') : 'まだ保存していません'}</em></h2>
  <p class="hint" style="margin:0 0 8px">データはこのiPhoneの中だけにあります。週1回「保存」して、ファイルアプリやiCloud Driveに置いてください。</p>
  <div class="row"><button class="btn pri" data-act="export">バックアップを保存</button></div>
  <div class="row"><button class="btn" data-act="pickImport">バックアップ・初期データを読み込む</button></div>
  <input type="file" id="fileIn" accept="application/json,.json" hidden>
</section>
<section>
  <h2>保存されているデータ<em>${LP.backend() === 'idb' ? '端末内（IndexedDB）' : LP.backend() === 'local' ? '端末内（簡易保存）' : '保存されません（プレビュー）'}</em></h2>
  ${[['days', '日の記録'], ['todos', 'ToDo'], ['blocks', '予定・結果'], ['habitLogs', '習慣の記録'], ['expenses', '出費'], ['foods', '食べたもの'], ['health', '運動'], ['assets', '資産の記録'], ['reviews', '週・月の振り返り'], ['principles', '理念・ビジョン'], ['goals', '目標'], ['lists', 'ビジョンの一覧'], ['learnings', '学びメモ'], ['proposals', 'Museからの提案（未処理）']].map(([k, n]) => `<div class="kv"><span>${n}</span><span class="n">${c[k] || 0}件</span></div>`).join('')}
</section>
<section>
  <h2>すべて消す</h2>
  <p class="hint" style="margin:0 0 8px">先にバックアップを保存してください。2回押すと消えます。</p>
  <div class="row"><button class="btn dan" data-act="wipe">すべてのデータを消す</button></div>
</section>
<p class="hint" style="text-align:center;margin-top:16px">人生経営 v0.7.3 ・ データ形式 ${LP.SCHEMA_VERSION}</p>`;
  }

  // ---------- タイムラインの予定をドラッグで動かす・長さを変える ----------
  // 移動：予定を長押し（0.35秒）してから指を動かす。長押し前に動かせば普通にスクロールする
  // 長さ：予定の下端のつまみを長押ししてから上下に動かす。どちらも15分刻み（ちょっと触れただけでは変わらない）
  const DRAG_STEP = 15;
  let drag = null;
  let suppressClick = false;
  function dragSetup(el, mode, ev) {
    const b = LP.get('blocks', el.dataset.id);
    const col = el.closest('.col');
    if (!b || !col) return null;
    const H0 = LP.setting('dayStartHour');
    return { el, b, mode, y0: ev.clientY, s0: LP.toMin(b.start), e0: LP.toMin(b.end), pxMin: col.getBoundingClientRect().height / ((24 - H0) * 60), H0, s: LP.toMin(b.start), e: LP.toMin(b.end), on: false };
  }
  function dragStart(d) {
    d.on = true;
    d.el.classList.add('drag');
    document.body.classList.add('dragging');
  }
  function dragMove(ev) {
    const d = drag;
    if (!d || !d.on) return;
    const dm = Math.round((ev.clientY - d.y0) / d.pxMin / DRAG_STEP) * DRAG_STEP;
    const len = d.e0 - d.s0, lo = d.H0 * 60, hi = 24 * 60;
    if (d.mode === 'move') { d.s = Math.max(lo, Math.min(hi - len, d.s0 + dm)); d.e = d.s + len; }
    else d.e = Math.max(d.s0 + DRAG_STEP, Math.min(hi, d.e0 + dm));
    d.el.style.top = `calc(${d.s / 60 - d.H0} * var(--h) + 1px)`;
    d.el.style.height = `calc(${(d.e - d.s) / 60} * var(--h) - 2px)`;
    d.el.querySelector('.bt').textContent = `${LP.toHHMM(d.s)}–${LP.toHHMM(d.e)}`;
  }
  function dragEnd() {
    const d = drag;
    drag = null;
    if (!d) return;
    clearTimeout(d.timer);
    if (!d.on) return;
    document.body.classList.remove('dragging');
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 60);
    const start = LP.toHHMM(d.s), end = LP.toHHMM(d.e);
    if (start === d.b.start && end === d.b.end) return render();
    const nb = LP.update('blocks', d.b.id, { start, end });
    if (calOn() && nb.source.kind === 'gcal') pushBlockToCalendar(nb, 'update');
    render();
    toast(`${start}–${end} に${d.mode === 'move' ? '動かしました' : '変えました'}`);
  }
  document.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('.ok')) return; // ✓ はドラッグしない
    const el = ev.target.closest('.blk');
    if (!el || ev.button > 0) return;
    const rz = ev.target.closest('.rz');
    drag = dragSetup(el, rz ? 'resize' : 'move', ev);
    if (!drag) return;
    // マウスはすぐ、指は長押しで持ち上げる
    if (ev.pointerType === 'mouse') drag.wait = true;
    else drag.timer = setTimeout(() => drag && dragStart(drag), 350);
  });
  document.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    if (!drag.on) {
      if (Math.abs(ev.clientY - drag.y0) > 6) {
        if (drag.wait) dragStart(drag); // マウス：少し動かしたら持ち上げる
        else { clearTimeout(drag.timer); drag = null; return; } // 指：長押し前に動いた＝スクロール
      } else return;
    }
    dragMove(ev);
  });
  document.addEventListener('pointerup', dragEnd);
  document.addEventListener('pointercancel', () => { if (drag && !drag.on) { clearTimeout(drag.timer); drag = null; } else dragEnd(); });
  // 持ち上げている間は画面をスクロールさせない（iPhone）
  document.addEventListener('touchmove', (ev) => { if (drag && drag.on) ev.preventDefault(); }, { passive: false });
  document.addEventListener('contextmenu', (ev) => { if (ev.target.closest('.blk')) ev.preventDefault(); });
  // ドラッグの直後に「予定を直す」が開かないようにする
  document.addEventListener('click', (ev) => { if (suppressClick && ev.target.closest('.col')) { ev.stopPropagation(); ev.preventDefault(); suppressClick = false; } }, true);

  // ---------- 画面切り替え ----------
  function render() {
    document.querySelectorAll('nav.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.t === tab));
    document.body.dataset.tab = tab;
    if (screens[tab]) screens[tab].render();
    else if (tab === 'plan') renderReview();
    else if (tab === 'money') renderMoney();
    else if (tab === 'settings') renderSettings();
    else { renderToday(); syncCalendar(cur); }
  }
  function route() {
    let h = location.hash.slice(1);
    if (h === 'goals') h = 'vision'; // 旧「理念・目標」タブ
    if (h === 'review') h = 'plan'; // 旧「振り返り」タブ
    tab = ['today', 'plan', 'money', 'settings', ...Object.keys(screens)].includes(h) ? h : 'today';
    render();
    window.scrollTo(0, 0);
  }

  // ---------- 操作 ----------
  const act = {
    day: (el) => { cur = LP.addDays(cur, +el.dataset.n); render(); },
    goToday: () => { cur = LP.today(); render(); },
    jump: (el) => $(el.dataset.to).scrollIntoView({ behavior: 'smooth', block: 'start' }),
    declMore: (el) => { const p = $('declTx'); p.classList.toggle('short'); el.textContent = p.classList.contains('short') ? '全文を読む' : '閉じる'; },
    read: (el) => { const r = Object.assign({}, day().declRead); r[el.dataset.k] = !r[el.dataset.k]; saveDay({ declRead: r }); render(); },
    addTodo: () => {
      const text = $('nTx').value.trim();
      if (!text) return $('nTx').focus();
      LP.add('todos', { date: cur, priority: $('nPr').value, text, minutes: Math.max(0, +$('nMin').value || 0), done: false, areaId: (day().focus || {}).areaId || null });
      render();
      $('nTx').focus();
    },
    toggleTodo: (el) => { const t = LP.get('todos', el.dataset.id); LP.update('todos', t.id, { done: !t.done, doneAt: !t.done ? new Date().toISOString() : null }); render(); },
    cyclePri: (el) => { const t = LP.get('todos', el.dataset.id); const i = LP.PRIORITIES.indexOf(t.priority); LP.update('todos', t.id, { priority: LP.PRIORITIES[(i + 1) % LP.PRIORITIES.length] }); render(); },
    editTodo: (el) => openTodoSheet(el.dataset.id),
    saveTodo: (el) => {
      LP.update('todos', el.dataset.id, { text: $('tT').value.trim() || '（無題）', priority: $('tP').value, minutes: +$('tM').value || 0, areaId: $('tA').value || null });
      closeSheet(); render();
    },
    delTodo: (el) => { LP.remove('todos', el.dataset.id); closeSheet(); render(); toast('削除しました'); },
    carry: (el) => {
      const t = LP.get('todos', el.dataset.id);
      LP.add('todos', { date: LP.addDays(t.date, 1), priority: t.priority, text: t.text, minutes: t.minutes, done: false, areaId: t.areaId, carriedFrom: t.id });
      LP.update('todos', t.id, { carriedTo: LP.addDays(t.date, 1) });
      LP.remove('todos', t.id);
      closeSheet(); render(); toast('明日のToDoに回しました');
    },
    editBlock: (el, ev) => { ev.stopPropagation(); openBlockSheet({ id: el.dataset.id }); },
    saveBlock: () => {
      const s = $('sheetIn');
      const title = $('bT').value.trim();
      if (!title) return $('bT').focus();
      let st = LP.timeVal('bS'), en = LP.timeVal('bE');
      if (!st || !en) return toast('時刻を入れてください');
      if (en === '00:00') en = '24:00';
      if (LP.toMin(en) <= LP.toMin(st)) return toast('終了は開始より後にしてください');
      const f = { title, start: st, end: en, areaId: $('bA').value || null };
      if ($('bK')) f.isFocus = $('bK').checked;
      if (s.dataset.id) {
        const b = LP.update('blocks', s.dataset.id, f);
        if (calOn() && b.source.kind === 'gcal') pushBlockToCalendar(b, 'update');
      } else {
        const b = LP.add('blocks', Object.assign({ date: cur, lane: s.dataset.lane }, f));
        if ($('bG') && $('bG').checked) pushBlockToCalendar(b, 'add');
      }
      closeSheet(); render();
    },
    donePlan: (el, ev) => {
      ev.stopPropagation();
      const p = LP.get('blocks', el.dataset.id);
      const linked = LP.all('blocks', (r) => r.lane === 'result' && r.planId === p.id);
      if (linked.length) { linked.forEach((r) => LP.remove('blocks', r.id)); render(); return toast('結果から外しました'); }
      LP.add('blocks', { date: p.date, lane: 'result', title: p.title, start: p.start, end: p.end, areaId: p.areaId, planId: p.id });
      render(); toast('予定どおり、結果に入れました');
    },
    doneAll: () => {
      const res = blocks('result');
      const ov = (a, b) => Math.min(LP.toMin(a.end), LP.toMin(b.end)) - Math.max(LP.toMin(a.start), LP.toMin(b.start)) > 0;
      const nowMin = cur === LP.today() ? new Date().getHours() * 60 + new Date().getMinutes() : 24 * 60;
      let n = 0;
      blocks('plan').forEach((p) => {
        if (LP.toMin(p.end) > nowMin || res.some((r) => r.planId === p.id || ov(p, r))) return; // 結果をもう書いた時間は触らない
        LP.add('blocks', { date: p.date, lane: 'result', title: p.title, start: p.start, end: p.end, areaId: p.areaId, planId: p.id });
        n++;
      });
      render(); toast(n ? `${n}件を結果に入れました` : '結果に入れる予定はありませんでした');
    },
    asPlanned: (el) => {
      const p = LP.get('blocks', el.dataset.id);
      LP.add('blocks', { date: p.date, lane: 'result', title: p.title, start: p.start, end: p.end, areaId: p.areaId, planId: p.id });
      closeSheet(); render(); toast('結果に入れました');
    },
    dupBlock: (el) => {
      // 入力欄で直した内容のまま写す（元の予定は変えない）
      const b = LP.get('blocks', el.dataset.id);
      const title = $('bT').value.trim() || b.title;
      openDupSheet({ title, areaId: $('bA').value || null, isFocus: $('bK').checked, location: b.location || '' }, b.date, LP.timeVal('bS') || b.start, LP.timeVal('bE') || b.end);
    },
    dupPage: (el) => { dup.from = LP.addDays(dup.from, +el.dataset.n * DUP_DAYS); renderDupCal(); },
    dupDay: (el) => { const d = el.dataset.d; if (!dup.days.delete(d)) dup.days.add(d); renderDupCal(); },
    dupSave: async () => {
      const st = LP.timeVal('bS');
      let en = LP.timeVal('bE');
      if (!st || !en) return toast('時刻を入れてください');
      if (en === '00:00') en = '24:00';
      if (LP.toMin(en) <= LP.toMin(st)) return toast('終了は開始より後にしてください');
      if (!dup.days.size) return;
      const push = $('bG') && $('bG').checked;
      const { added, skipped } = LP.duplicatePlan(Object.assign({}, dup.base, { start: st, end: en }), [...dup.days].sort());
      closeSheet(); render();
      toast(added.length ? `${added.length}日に複製しました${skipped ? `（${skipped}日は同じ予定があり省略）` : ''}` : '同じ予定がすでに入っています');
      if (push) for (const b of added) await pushBlockToCalendar(b, 'add');
    },
    delBlock: (el) => { const b = LP.remove('blocks', el.dataset.id); if (calOn() && b.source.kind === 'gcal') pushBlockToCalendar(b, 'delete'); closeSheet(); render(); toast('削除しました'); },
    closeSheet,
    habit: (el) => {
      const id = el.dataset.id, v = (habitMark(id) + 1) % 4;
      LP.upsert('habitLogs', `${cur}:${id}`, { date: cur, habitId: id, mark: v });
      render();
    },
    meal: (el) => {
      const M = JSON.parse(JSON.stringify(day().meals || {}));
      const m = (M[el.dataset.m] = M[el.dataset.m] || {});
      m[el.dataset.g] = el.getAttribute('aria-pressed') !== 'true';
      saveDay({ meals: M }); render();
    },
    counsel: () => openCounselSheet(),
    editHabits: () => openHabitSheet(),
    hAdd: () => {
      const name = $('hNew').value.trim();
      if (!name) return $('hNew').focus();
      const order = LP.all('habits', (h) => h.group === 'custom').reduce((m, h) => Math.max(m, h.order ?? 0), -1) + 1;
      LP.add('habits', { name, areaId: null, group: 'custom', order, active: true });
      openHabitSheet(); $('hNew').focus();
    },
    hMove: (el) => {
      const h = LP.get('habits', el.dataset.id);
      const L = LP.all('habits', (x) => x.group === h.group && x.active !== false).sort((a, b) => a.order - b.order);
      const i = L.findIndex((x) => x.id === h.id), j = i + +el.dataset.n;
      if (j < 0 || j >= L.length) return;
      [L[i], L[j]] = [L[j], L[i]];
      L.forEach((x, k) => x.order !== k && LP.update('habits', x.id, { order: k }));
      openHabitSheet();
    },
    hOff: (el) => { LP.update('habits', el.dataset.id, { active: false }); openHabitSheet(); },
    hOn: (el) => {
      const h = LP.get('habits', el.dataset.id);
      const order = LP.all('habits', (x) => x.group === h.group && x.active !== false).length;
      LP.update('habits', h.id, { active: true, order });
      openHabitSheet();
    },
    hDone: () => { closeSheet(); render(); },
    icalPaste: async () => {
      let t = '';
      try { if (navigator.clipboard && navigator.clipboard.readText) t = await navigator.clipboard.readText(); } catch (e) { t = ''; }
      if (t && LP.icalParse(t).from) return icalDone(t);
      $('sheetIn').innerHTML = `
        <h3>Appleカレンダーの予定を貼り付け</h3>
        <p class="hint" style="margin:0 0 8px">先にショートカット「予定を人生経営へ」を実行し、下の枠を長押しして「ペースト」します。</p>
        <textarea class="t" id="icTx" rows="6" placeholder="2026-12-24 09:00|2026-12-24 10:00|仕事|営業会議"></textarea>
        <div class="row"><button class="btn pri" data-act="icalDo">取り込む</button><button class="btn" data-act="closeSheet">閉じる</button></div>
        <p class="hint">作り方：docs/apple-calendar-setup.md</p>`;
      $('sheet').classList.add('open');
    },
    icalDo: () => icalDone($('icTx').value),
    score: (el) => { const rv = Object.assign({}, day().review); rv.score = rv.score === +el.dataset.v ? null : +el.dataset.v; saveDay({ review: rv }); render(); },
    grade: (el) => {
      const g = Object.assign({}, day().grade), k = el.dataset.k, v = +el.dataset.v;
      // 自動と同じ印を押したら、手で直した印を外して自動のままにする
      g[k] = g[k] === v || (k === 'exercise' && v === LP.exerciseGrade(cur)) ? 0 : v;
      saveDay({ grade: g }); render();
    },
    exAuto: () => { saveDay({ grade: Object.assign({}, day().grade, { exercise: 0 }) }); render(); },
    heart: (el) => { const rv = Object.assign({ heart: {} }, day().review); rv.heart = Object.assign({}, rv.heart); rv.heart[el.dataset.k] = ((rv.heart[el.dataset.k] || 0) + 1) % 4; saveDay({ review: rv }); render(); },
    moveToTomorrow: () => {
      const t = ((day().review || {}).nextMove || '').trim();
      if (!t) return toast('先に「明日すぐ打つ一手」を書いてください');
      LP.add('todos', { date: LP.addDays(cur, 1), priority: 'A1', text: t, minutes: 0, done: false, fromReview: cur });
      toast('明日のToDoに入れました');
    },
    // お金
    addExp: () => {
      const amount = LP.parseAmount($('xAmt').value), payee = $('xTx').value.trim();
      if (!amount) return $('xAmt').focus();
      const now = new Date();
      newExpense({ date: cur, time: cur === LP.today() ? LP.toHHMM(now.getHours() * 60 + now.getMinutes()) : '', amount, payee });
      render(); toast('出費を入れました');
    },
    cycleK3: (el) => {
      const e = LP.get('expenses', el.dataset.id);
      // 推測のものは1回目のタップで確定、確定済みは次の区分へ
      if (!e.kind3Confirmed) LP.update('expenses', e.id, { kind3Confirmed: true });
      else { const i = LP.KIND3.findIndex((k) => k.id === e.kind3); LP.update('expenses', e.id, { kind3: LP.KIND3[(i + 1) % 3].id }); }
      render();
    },
    editExp: (el) => openExpSheet(el.dataset.id),
    pickK3: (el) => { $('sheetIn').dataset.k3 = el.dataset.v; $('eK').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el)); },
    saveExp: (el) => {
      LP.update('expenses', el.dataset.id, { amount: LP.parseAmount($('eA').value), date: $('eD').value || cur, payee: $('eP').value.trim(), category: $('eC').value, kind3: $('sheetIn').dataset.k3, kind3Confirmed: true, memo: $('eM').value.trim() });
      closeSheet(); render();
    },
    delExp: (el) => { LP.remove('expenses', el.dataset.id); closeSheet(); render(); toast('削除しました'); },
    confirmAll: () => { expenses((e) => LP.monthKey(e.date) === moneyMonth && !e.kind3Confirmed).forEach((e) => LP.update('expenses', e.id, { kind3Confirmed: true })); render(); toast('確定しました'); },
    moMove: (el) => { const d = LP.parseYmd(moneyMonth + '-01'); d.setMonth(d.getMonth() + +el.dataset.n); moneyMonth = LP.monthKey(LP.ymd(d)); render(); },
    editAsset: () => openAssetSheet(),
    saveAsset: () => {
      const items = {};
      let total = 0;
      LP.ASSET_ITEMS.forEach((i) => { const v = parseFloat($('as-' + i.id).value); if (!isNaN(v)) { items[i.id] = Math.round(v * 1e4); total += (i.minus ? -1 : 1) * items[i.id]; } });
      LP.upsert('assets', moneyMonth, { month: moneyMonth, items, total });
      closeSheet(); render(); toast('資産を記録しました'); sendMoney(false);
    },
    editTargets: () => openTargetSheet(),
    saveTargets: () => {
      const T = {};
      ['short', 'mid', 'long'].forEach((k) => { const v = parseFloat($('tg-' + k).value); if (!isNaN(v)) T[k] = { amount: v * 1e4, label: $('tl-' + k).value.trim() }; });
      LP.setSetting('assetTargets', T);
      LP.setSetting('hourlyValue', parseFloat($('tg-wage').value) || null);
      closeSheet(); render(); sendMoney(false);
    },
    importStatement,
    copyMoney,
    sendMoney: () => sendMoney(true),
    sync: async () => { await syncInbox(true); if (LP.syncMuseInbox) await LP.syncMuseInbox(true); },
    syncAll: async () => { await syncInbox(true); await syncZaim(true); if (LP.syncMuseInbox) await LP.syncMuseInbox(true); if (calOn()) { await syncCalendar(LP.today(), true); toast('カレンダーを読み込みました'); } },
    hubCheck: async () => {
      if (!hubOn()) return toast('URLを入れてください');
      try { const j = await hubGet({ action: 'ping' }); toast(`つながりました。カレンダー：${(j.calendar || []).join('、') || 'なし'}・Zaim：${j.zaim ? '連携済み' : '未連携'}・Muse受け箱：${j.muse ? '対応' : '未対応（ハブの更新が必要）'}`); }
      catch (e) { toast('つながりません：' + e.message); }
    },
    // 週・月の振り返り
    rvLevel: (el) => { rvLevel = el.dataset.v; render(); },
    rvMove: (el) => {
      const n = +el.dataset.n;
      if (rvLevel === 'week') rvAnchor = LP.addDays(rvAnchor, 7 * n);
      else if (rvLevel === 'year') rvAnchor = `${+LP.yearKey(rvAnchor) + n}-01-01`;
      else { const d = LP.parseYmd(LP.monthKey(rvAnchor) + '-01'); d.setMonth(d.getMonth() + n); rvAnchor = LP.ymd(d); }
      render();
    },
    rvNow: () => { rvAnchor = LP.today(); render(); },
    rvMode: (el) => { rvMode = el.dataset.v; render(); },
    openDay: (el) => { cur = el.dataset.d; location.hash = '#today'; },
    // 理念・目標
    edition: (el) => { LP.setSetting('edition', el.dataset.v); render(); },
    newEdition: () => {
      const ne = $('newEd').value.trim(), ed = edition();
      if (!/^\d{4}$/.test(ne)) return toast('西暦4けたで入れてください');
      if (editions().includes(ne)) { LP.setSetting('edition', ne); render(); return toast(`${ne}年版はもうあります`); }
      LP.all('principles', (p) => p.edition === ed).forEach((p) => LP.upsert('principles', `${ne}:${p.kind}`, { edition: ne, kind: p.kind, text: p.text, copiedFrom: p.id }));
      LP.all('goals', (g) => g.edition === ed).forEach((g) => LP.upsert('goals', `${ne}:${g.areaId}:${g.horizon}`, { edition: ne, areaId: g.areaId, horizon: g.horizon, text: g.text, copiedFrom: g.id }));
      LP.setSetting('edition', ne); render(); toast(`${ne}年版を作りました`);
    },
    // 設定
    weekStart: (el) => { LP.setSetting('weekStart', +el.dataset.v); render(); },
    export: () => {
      const blob = new Blob([JSON.stringify(LP.exportAll(), null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `lifeplanner-backup-${LP.today()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      LP.setSetting('lastBackupAt', new Date().toISOString());
      render(); toast('バックアップを保存しました');
    },
    pickImport: () => $('fileIn').click(),
    wipe: async (el) => {
      if (!el.classList.contains('arm')) { el.classList.add('arm'); el.textContent = 'もう一度押すと消えます'; return; }
      await LP.wipe(); ensureStandardHabits(); render(); toast('すべて消しました');
    },
  };

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-act]');
    if (el && act[el.dataset.act]) return act[el.dataset.act](el, ev);
    if (el && LP.acts[el.dataset.act]) return LP.acts[el.dataset.act](el, ev);
    // タイムラインの空いている所をタップ → その時刻で追加
    const col = ev.target.closest('.col');
    if (col) {
      const r = col.getBoundingClientRect();
      const hpx = r.height / (24 - LP.setting('dayStartHour'));
      const min = LP.setting('dayStartHour') * 60 + Math.floor(((ev.clientY - r.top) / hpx) * 2) * 30;
      openBlockSheet({ lane: col.dataset.lane, start: LP.toHHMM(Math.min(min, 23 * 60)) });
    }
    if (ev.target.id === 'sheet') closeSheet();
  });

  // 文字入力は打つたびに保存（画面は描き直さない）
  let tmr = {};
  const later = (k, fn) => { clearTimeout(tmr[k]); tmr[k] = setTimeout(fn, 300); };
  document.addEventListener('input', (ev) => {
    const el = ev.target;
    const k = el.dataset.in;
    if (el.dataset.lin) later('l' + el.dataset.lin, () => LP.onInput[el.dataset.lin.split(':')[0]](el));
    else if (k === 'focus') later(k, () => saveDay({ focus: Object.assign({}, day().focus, { text: el.value }) }));
    else if (k === 'cause' || k === 'nextMove' || k === 'thanks') later(k, () => saveDay({ review: Object.assign({}, day().review, { [k]: el.value }) }));
    else if (el.dataset.hname) later('h' + el.dataset.hname, () => { const v = el.value.trim(); if (v) { LP.update('habits', el.dataset.hname, { name: v }); render(); } });
    else if (el.dataset.cs) later('cs' + el.dataset.cs, () => saveDay({ counsel: Object.assign({}, day().counsel, { [el.dataset.cs]: el.value }) }));
    else if (k === 'voice') later(k, () => saveDay({ voiceNote: el.value }));
    else if (k === 'inboxUrl' || k === 'inboxToken' || k === 'claudeKey') later(k, () => LP.setSetting(k, el.value.trim()));
    else if (el.dataset.pf) {
      const [level, period] = el.dataset.pf.split(':');
      later('pf' + el.dataset.pf, () => setPeriodFocus(level, period, el.value));
    } else if (el.dataset.rq) {
      const [level, period, q] = el.dataset.rq.split(':');
      later('rq' + el.dataset.rq, () => {
        const R = LP.get('reviews', `${level}:${period}`);
        LP.upsert('reviews', `${level}:${period}`, { level, period, answers: Object.assign({}, R && R.answers, { [q]: el.value }) });
      });
    } else if (el.dataset.pin) {
      const ed = edition(), kind = el.dataset.pin;
      later('p' + kind, () => LP.upsert('principles', `${ed}:${kind}`, { edition: ed, kind, text: el.value }));
    } else if (el.dataset.gin) {
      const ed = edition(), [areaId, horizon] = el.dataset.gin.split(':');
      later('g' + el.dataset.gin, () => LP.upsert('goals', `${ed}:${areaId}:${horizon}`, { edition: ed, areaId, horizon, text: el.value }));
    }
  });
  document.addEventListener('change', async (ev) => {
    const el = ev.target;
    if (el.dataset.in === 'focusArea') { saveDay({ focus: Object.assign({}, day().focus, { areaId: el.value || null }) }); }
    else if (el.dataset.in === 'calendarOn' || el.dataset.in === 'zaimOn') { LP.setSetting(el.dataset.in, el.checked); toast(el.checked ? 'オンにしました' : 'オフにしました'); if (el.checked) el.dataset.in === 'zaimOn' ? syncZaim(true) : syncCalendar(LP.today(), true); }
    else if (el.dataset.in === 'moneyShareOn') { LP.setSetting('moneyShareOn', el.checked); render(); if (el.checked) sendMoney(true); else toast('自動送信をオフにしました'); }
    else if (el.dataset.in === 'museInboxOn') { LP.setSetting('museInboxOn', el.checked); toast(el.checked ? 'Muse受け箱をオンにしました' : 'Muse受け箱をオフにしました'); if (el.checked && LP.syncMuseInbox) LP.syncMuseInbox(true); }
    else if (el.dataset.harea) { LP.update('habits', el.dataset.harea, { areaId: el.value || null }); render(); }
    else if (el.dataset.in === 'birthDate') { LP.setSetting('birthDate', el.value || null); toast('生年月日を保存しました'); }
    else if (el.dataset.in === 'dayStart') { LP.setSetting('dayStartHour', +el.value); toast('変更しました'); }
    else if (el.id === 'fileIn' && el.files[0]) {
      try {
        const n = LP.importAll(JSON.parse(await el.files[0].text()));
        ensureStandardHabits(); render(); toast(`${n}件を読み込みました`);
      } catch (e) { toast('読み込めませんでした：' + e.message); }
      el.value = '';
    }
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.id === 'nTx' && !ev.isComposing) act.addTodo();
    if (ev.key === 'Enter' && ev.target.id === 'xTx' && !ev.isComposing) act.addExp();
    if (ev.key === 'Enter' && ev.target.id === 'hNew' && !ev.isComposing) act.hAdd();
    if (ev.key === 'Escape') closeSheet();
  });

  // 取り込みが終わってから、最新の集計を送る
  const syncMoney = async () => { await Promise.all([syncInbox(false), syncZaim(false), LP.syncMuseInbox ? LP.syncMuseInbox(false) : null]); await sendMoney(false); };

  // 日付が変わったまま開きっぱなしでも、戻ってきたら今日に合わせる
  let lastToday = LP.today();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { syncMoney(); if (tab === 'today') syncCalendar(cur, true); }
    if (document.visibilityState === 'visible' && LP.today() !== lastToday) {
      if (cur === lastToday) cur = LP.today();
      lastToday = LP.today(); render();
    }
  });

  window.addEventListener('hashchange', route);

  // 別ファイルの画面から使う道具
  LP.ui = {
    $, esc, toast, sim, render, closeSheet, gradeBtns, periodFocus, periodKey, periodDates, calOn, pushBlockToCalendar, edition, editions, principle, goalText,
    view: () => view,
    cur: () => cur,
    openSheet: (html) => { $('sheetIn').innerHTML = html; $('sheetIn').dataset.id = ''; $('sheet').classList.add('open'); },
  };

  LP.init().then(() => {
    ensureStandardHabits();
    route();
    syncMoney();
  });

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // 新しい版が届いたら知らせる（初回の登録では出さない）
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || document.getElementById('upd')) return;
      const b = document.createElement('button');
      b.id = 'upd';
      b.className = 'upd';
      b.textContent = '新しい版が届きました。タップして更新';
      b.onclick = () => location.reload();
      document.body.appendChild(b);
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      // ホーム画面のアプリは開きっぱなしになりやすいので、画面に戻るたびに新しい版を確かめる
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
})();
