/* 運動：歩数・ランニング・筋トレから、消費カロリーと○△×を自動で出す
 * 記録は health に「日付:種類」で1日1件ずつ持つ（steps / run / strength）。
 * カロリーは「安静にしていたときより多く使った分」。食事の上限は活動量込みで計算しているので、上限には足さない。
 * メッツ値：2024 Adult Compendium of Physical Activities（https://pacompendium.com/） */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const $ = (id) => document.getElementById(id);
  const kc = (n) => Math.round(n).toLocaleString('ja-JP');
  const r1 = (v) => Math.round(v * 10) / 10;

  const WALK = { met: 3.0, perMin: 100 };  // 普通の歩行（時速4km）は1分に約100歩
  const RUN_STEPS = 160;                   // ランニング中の1分あたりの歩数（歩数と二重に数えないために引く）
  const JOG_MET = 7.5;                     // 距離が分からないとき：自分のペースのジョギング
  const RUN_KMH = 8;                       // 時間が分からないときの速さ
  // [時速km, メッツ]。間の速さは直線でつなぐ。時速6km未満は歩行の値
  const RUN_MET = [[3.2, 2.8], [4, 3.0], [5, 3.8], [6, 4.8], [6.6, 6.5], [7.3, 7.8], [8.2, 8.5], [9.1, 9.0], [9.9, 9.3], [10.8, 10.5], [11.3, 11.0], [12.1, 11.8], [12.9, 12.0], [13.8, 12.5], [14.5, 13.0], [15.2, 14.8], [16.1, 14.8], [17.7, 16.8], [19.3, 18.5]];
  LP.STRENGTH_LEVELS = [
    { id: 'light', name: '軽い', met: 3.5, note: '8〜15回を楽に続けられる重さ' },
    { id: 'mid', name: 'ふつう', met: 5.0, note: 'スクワットやデッドリフトなど大きな筋肉を使う' },
    { id: 'hard', name: 'きつい', met: 6.0, note: '重い重量で追い込む' },
  ];
  const GOAL_STEPS = 8000; // 目標の初期値は、この歩数を歩いたときのカロリー（身体活動・運動ガイド2023の成人の目安）
  // ふだんの生活（運動と歩数を除く）：身体活動レベル「低い」1.40〜1.60の下限。「食事」で選んだ活動量は通勤や運動を含むので、ここでは使わない
  const LIFE = 1.4;
  const LIMITS = { steps: 200000, min: 1440, km: 300 };

  // ---------- 計算 ----------
  /** 安静時（1メッツ）を引いた消費カロリー＝（メッツ−1）×体重×時間 */
  const burn = (met, min, kg) => Math.max(0, met - 1) * kg * (min / 60);
  LP.runMet = (kmh) => {
    const T = RUN_MET;
    if (kmh <= T[0][0]) return T[0][1];
    for (let i = 1; i < T.length; i++) {
      const [x0, y0] = T[i - 1], [x1, y1] = T[i];
      if (kmh <= x1) return y0 + ((y1 - y0) * (kmh - x0)) / (x1 - x0);
    }
    return T[T.length - 1][1];
  };
  /** { steps, runMin, runKm, stMin, stLevel, kg } → 種類ごとと合計のkcal。体重がなければ null */
  LP.exerciseBurn = ({ steps, runMin, runKm, stMin, stLevel, kg }) => {
    if (!(kg > 0)) return null;
    const min = runMin || (runKm ? (runKm / RUN_KMH) * 60 : 0);
    const met = runMin && runKm ? LP.runMet(runKm / (runMin / 60)) : runKm ? LP.runMet(RUN_KMH) : JOG_MET;
    const walkSteps = Math.max(0, (steps || 0) - min * RUN_STEPS);
    const L = LP.STRENGTH_LEVELS.find((l) => l.id === stLevel) || LP.STRENGTH_LEVELS[1];
    const walk = Math.round(burn(WALK.met, walkSteps / WALK.perMin, kg));
    const run = Math.round(burn(met, min, kg));
    const strength = Math.round(burn(L.met, stMin || 0, kg));
    return { walk, run, strength, total: walk + run + strength };
  };
  /** 評価の基準。設定がなければ体重から出す */
  LP.exerciseGoal = (kg) => {
    const s = LP.setting('exerciseTarget');
    if (s && s.ok) return { ok: s.ok, mid: s.mid, auto: false };
    if (!(kg > 0)) return null;
    // 切り捨てて、ちょうどその歩数の日が必ず届くようにする
    const at = (steps) => Math.floor(burn(WALK.met, steps / WALK.perMin, kg) / 10) * 10;
    return { ok: at(GOAL_STEPS), mid: at(GOAL_STEPS / 2), auto: true };
  };
  /** 1=○ 2=△ 3=× */
  LP.exerciseMark = (kcal, goal) => (kcal >= goal.ok ? 1 : kcal >= goal.mid ? 2 : 3);

  // ---------- 記録 ----------
  const rec = (date, metric) => LP.get('health', `${date}:${metric}`);
  const nowKg = () => (LP.setting('body') || {}).weight || null;
  /** その日の記録と計算結果。体重は記録した日の値を使い、後で体重が変わっても過去のカロリーは動かさない */
  LP.exerciseDay = (date) => {
    const s = rec(date, 'steps'), r = rec(date, 'run'), t = rec(date, 'strength');
    if (!s && !r && !t) return null;
    const kg = (s && s.kg) || (r && r.kg) || (t && t.kg) || nowKg();
    const d = { steps: s ? s.value : null, runMin: r ? r.value : null, runKm: r ? r.km : null, stMin: t ? t.value : null, stLevel: t ? t.level : null, kg };
    const B = LP.exerciseBurn(d), goal = LP.exerciseGoal(kg);
    return Object.assign(d, { burn: B, goal, mark: B ? LP.exerciseMark(B.total, goal) : 0 });
  };
  /** 自動の○△×（0=記録なし） */
  LP.exerciseGrade = (date) => (LP.exerciseDay(date) || {}).mark || 0;

  /** 1日の総消費＝基礎代謝＋ふだんの生活＋記録した運動。体の数値（性別・年齢・身長・体重）がそろっていなければ null */
  LP.totalBurn = (date) => {
    const b = LP.setting('body') || {}, d = LP.exerciseDay(date);
    const P = LP.energyPlan({ sex: b.sex, age: LP.setting('birthDate') ? LP.ageOn(date) : b.age, height: b.height, weight: (d && d.kg) || b.weight, activity: LIFE, deficit: 0 });
    if (!P) return null;
    const exercise = d && d.burn ? d.burn.total : 0;
    return { bmr: P.bmr, life: P.burn - P.bmr, exercise, total: P.burn + exercise, noSteps: !d || d.steps == null };
  };

  const put = (date, metric, unit, value, extra) => {
    const id = `${date}:${metric}`, old = LP.get('health', id);
    if (value == null && !Object.values(extra || {}).some((v) => typeof v === 'number')) { if (old) LP.remove('health', id); return; }
    LP.upsert('health', id, Object.assign({ date, metric, unit, value, kg: (old && old.kg) || nowKg() }, extra));
  };

  // ---------- 今日画面 ----------
  const field = (k, label, v, unit, mode, ph) => `<label class="exf"><span>${label}</span><input class="fld n" type="number" inputmode="${mode}" min="0" ${mode === 'decimal' ? 'step="0.01"' : ''} data-ex="${k}" value="${v ?? ''}" placeholder="${ph}"><em>${unit}</em></label>`;

  const result = (date) => {
    const d = LP.exerciseDay(date);
    if (!d) return `<p class="empty">歩数・ランニング・筋トレのどれかを入れると、運動の消費カロリーと○△×が自動で出ます。</p>`;
    if (!d.burn) return `<p class="hint warn">消費カロリーの計算には体重が必要です。<button class="link" data-act="fdTarget">体重を入れる</button></p>`;
    const B = d.burn, G = d.goal, kmh = d.runMin && d.runKm ? d.runKm / (d.runMin / 60) : 0;
    const next = d.mark === 1 ? '○を達成' : d.mark === 2 ? `○まであと${kc(G.ok - B.total)}` : `△まであと${kc(G.mid - B.total)}`;
    const pace = kmh ? Math.round((d.runMin / d.runKm) * 60) : 0;
    return `
    <div class="kcal">運動 <b class="n">約${kc(B.total)}</b> kcal<span class="n">${next}</span></div>
    <div class="bar g"><i style="width:${Math.min(100, (B.total / G.ok) * 100)}%"></i></div>
    <p class="hint n">歩く ${kc(B.walk)}・ランニング ${kc(B.run)}・筋トレ ${kc(B.strength)} kcal${pace && kmh <= 25 ? `・1kmあたり ${Math.floor(pace / 60)}分${String(pace % 60).padStart(2, '0')}秒` : ''}</p>
    ${kmh > 25 ? '<p class="hint warn">ランニングが速すぎます。時間と距離を確かめてください。</p>' : ''}`;
  };

  const totalView = (date) => {
    const T = LP.totalBurn(date);
    return `<p class="subh">1日の総消費（基礎代謝＋生活＋運動）</p>${T ? `
    <div class="kcal"><b class="n">約${kc(T.total)}</b> kcal</div>
    <p class="hint n">基礎代謝 ${kc(T.bmr)}・ふだんの生活 ${kc(T.life)}・運動 ${kc(T.exercise)} kcal${T.noSteps ? '。歩数を入れると、歩いた分が足されます' : ''}</p>` : `
    <p class="hint">計算には性別・年齢・身長・体重が必要です。<button class="link" data-act="fdTarget">体の数値を入れる</button></p>`}`;
  };

  const levels = (date) => {
    const t = rec(date, 'strength'), v = (t && t.level) || LP.setting('exerciseLevel') || 'mid';
    return LP.STRENGTH_LEVELS.map((l) => `<button class="${l.id === v ? 'on' : ''}" data-act="exLevel" data-v="${l.id}" aria-pressed="${l.id === v}">${l.name}</button>`).join('');
  };

  /** gradeBtns は○△×のボタンを作る関数、manual は手で直した評価（なければ0） */
  LP.exerciseSection = (date, gradeBtns, manual) => {
    const s = rec(date, 'steps'), r = rec(date, 'run'), t = rec(date, 'strength');
    return `<section id="sEx">
  <h2>運動</h2>
  <div class="grow"><span>今日の達成${manual ? `（手で直した評価）<button class="link" data-act="exAuto">自動に戻す</button>` : '（自動）'}</span><div id="exGrade">${gradeBtns()}</div></div>
  <div id="exOut" aria-live="polite">${result(date)}</div>
  <div id="exTotal" aria-live="polite">${totalView(date)}</div>
  <p class="subh">歩数</p>
  <div class="exr">${field('steps', '歩数', s && s.value, '歩', 'numeric', '例 8000')}</div>
  <p class="subh">ランニング</p>
  <div class="exr">${field('runMin', '時間', r && r.value, '分', 'numeric', '例 30')}${field('runKm', '距離', r && r.km, 'km', 'decimal', '例 5')}</div>
  <p class="subh">筋トレ</p>
  <div class="exr">${field('stMin', '時間', t && t.value, '分', 'numeric', '例 40')}<div class="seg l" id="exLv" role="group" aria-label="筋トレの強度">${levels(date)}</div></div>
  <p class="hint">その日の合計を入れてください。カロリーは運動で余分に使った分の目安です。<button class="link" data-act="exTarget">○△×の基準を変える</button></p>
</section>`;
  };

  /** 入力欄を読んで保存する。打っている途中で欄が作り直されないよう、結果の所だけ描き直す */
  const read = (k, max) => {
    const el = document.querySelector(`[data-ex=${k}]`), v = el.value === '' ? null : +el.value;
    return v != null && Number.isFinite(v) && v >= 0 && v <= max ? v : null;
  };
  const redraw = (date) => { $('exOut').innerHTML = result(date); $('exTotal').innerHTML = totalView(date); $('exGrade').innerHTML = U().gradeBtns('exercise', '運動'); };
  function save(k) {
    const date = U().cur();
    if (k === 'steps') { const v = read('steps', LIMITS.steps); put(date, 'steps', '歩', v == null ? null : Math.round(v)); }
    // ランニングの0は「走っていない」なので記録しない
    else if (k === 'runMin' || k === 'runKm') put(date, 'run', '分', read('runMin', LIMITS.min) || null, { km: read('runKm', LIMITS.km) || null });
    else put(date, 'strength', '分', read('stMin', LIMITS.min) || null, { level: $('exLv').querySelector('.on').dataset.v });
    redraw(date);
  }

  // ---------- 週・月の振り返り ----------
  LP.exercisePeriod = (dates) => {
    const L = dates.map(LP.exerciseDay).filter(Boolean);
    if (!L.length) return '';
    const A = dates.filter(LP.exerciseDay).map(LP.totalBurn).filter(Boolean);
    const sum = (f) => L.reduce((s, d) => s + (f(d) || 0), 0);
    const kcal = sum((d) => d.burn && d.burn.total), S = L.filter((d) => d.steps != null), R = L.filter((d) => d.runMin || d.runKm), T = L.filter((d) => d.stMin);
    const runMin = sum((d) => d.runMin), km = sum((d) => d.runKm);
    const row = (n, v) => `<div class="kv"><span>${n}</span><span class="n">${v}</span></div>`;
    return `<section>
  <h2>運動<em class="n">記録 ${L.length}/${dates.length}日</em></h2>
  <div class="kcal">運動の合計 <b class="n">約${kc(kcal)}</b> kcal<span class="n">1日平均 ${kc(kcal / L.length)}</span></div>
  ${A.length ? row('1日の総消費の平均', `約${kc(A.reduce((s, t) => s + t.total, 0) / A.length)} kcal`) : ''}
  ${S.length ? row('歩数の1日平均', `${kc(sum((d) => d.steps) / S.length)}歩（合計 ${kc(sum((d) => d.steps))}歩）`) : ''}
  ${R.length ? row(`ランニング ${R.length}日`, [km ? `${r1(km)}km` : '', runMin ? LP.fmtDur(runMin) : ''].filter(Boolean).join('・')) : ''}
  ${T.length ? row(`筋トレ ${T.length}日`, LP.fmtDur(sum((d) => d.stMin))) : ''}
  <p class="hint">平均は記録のある日だけで計算します。</p>
</section>`;
  };

  // ---------- 基準の設定 ----------
  function openTarget() {
    const day = LP.exerciseDay(U().cur()), G = LP.exerciseGoal((day && day.kg) || nowKg()) || { ok: '', mid: '', auto: true };
    U().openSheet(`
      <h3>運動の○△×の基準</h3>
      <p class="hint" style="margin:0">1日の消費カロリー（歩く＋ランニング＋筋トレ）で決めます。△に届かない日は×、何も入れていない日は未記入です。</p>
      <div class="two">
        <div><label class="fl" for="exOk">○（kcal以上）</label><input class="fld n" id="exOk" type="number" inputmode="numeric" min="1" value="${G.ok}"></div>
        <div><label class="fl" for="exMid">△（kcal以上）</label><input class="fld n" id="exMid" type="number" inputmode="numeric" min="0" value="${G.mid}"></div>
      </div>
      <p class="hint">最初の値は、あなたの体重で${kc(GOAL_STEPS)}歩を歩いたときのカロリーを○、その半分を△にしています。基準を変えると、過去の日の自動の評価も変わります。</p>
      <p class="hint">筋トレの強度：${LP.STRENGTH_LEVELS.map((l) => `${l.name}＝${l.note}`).join('、')}</p>
      <div class="row"><button class="btn pri" data-act="exSave">保存</button>${G.auto ? '' : '<button class="btn" data-act="exReset">最初の値に戻す</button>'}<button class="btn" data-act="fdClose">閉じる</button></div>`);
  }
  const done = (v, msg) => { LP.setSetting('exerciseTarget', v); U().closeSheet(); U().render(); U().toast(msg); };

  Object.assign(LP.acts, {
    exLevel: (el) => {
      [...$('exLv').children].forEach((b) => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); });
      LP.setSetting('exerciseLevel', el.dataset.v); // 次の日の最初の値にする
      save('stMin');
    },
    exTarget: openTarget,
    exSave: () => {
      const ok = Math.round(+$('exOk').value), mid = Math.round(+$('exMid').value);
      if (!(ok > 0) || !(mid >= 0) || mid > ok) return U().toast('○は1以上、△は○以下の数にしてください');
      done({ ok, mid }, '基準を保存しました');
    },
    exReset: () => done(null, '最初の値に戻しました'),
  });
  document.addEventListener('input', (ev) => { if (ev.target.dataset && ev.target.dataset.ex) save(ev.target.dataset.ex); });
})();
