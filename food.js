/* 食べたもののカロリーと栄養の概算
 * ふだんは、打った文字を食べ物の表（foodtable.js）と照合し、大中小を選ぶだけで、その場で概算する。
 * 写真（料理、栄養成分表示、レシート）や、くわしく計算したいときは、Claudeが1品ずつ概算する。
 * 読み取り方はレシートと同じ2通り：APIキーがあれば直接、なければClaudeアプリに頼んで返事を貼り付ける。
 * Claudeの結果は確認画面で直してから保存する。写真は残さない。
 * 栄養の値は「amount を全部食べたとき」の量で持ち、食べた割合 portion を掛けて集計する */
(function () {
  const LP = (window.LP = window.LP || {});
  const U = () => LP.ui;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => U().esc(s);

  const MODEL = 'claude-opus-5-6';
  const API = 'https://api.anthropic.com/v1/messages';
  const MAX_PHOTOS = 6;
  const MEALS = [...LP.MEALS, { id: 'snack', name: '間食' }];
  const NUT = [
    { id: 'protein', name: 'たんぱく質', unit: 'g' },
    { id: 'fat', name: '脂質', unit: 'g' },
    { id: 'carb', name: '炭水化物', unit: 'g' },
    { id: 'fiber', name: '食物繊維', unit: 'g' },
    { id: 'salt', name: '塩分', unit: 'g' },
  ];
  const KEYS = ['kcal', ...NUT.map((n) => n.id)];
  const PORTIONS = [[0.25, '1/4'], [0.33, '1/3'], [0.5, '半分'], [0.7, '小（0.7倍）'], [1, '中（普通）'], [1.4, '大（1.4倍）'], [1.8, '特盛（1.8倍）'], [2, '2倍']];
  // 「日本人の食事摂取基準（2025年版）」の目標量（30〜49歳）。食物繊維と塩分の初期値は男性の値で、画面から変えられる
  const RATIO = { protein: [13, 20], fat: [20, 30], carb: [50, 65] };
  const PER_G = { protein: 4, fat: 9, carb: 4 };
  const target = () => Object.assign({ kcal: null, fiber: 22, salt: 7.5 }, LP.setting('foodTarget'));

  // ---------- 代謝とカロリーの上限 ----------
  // 身体活動レベル（日本人の食事摂取基準2025年版、18〜64歳）
  const ACTIVITY = [[1.5, '低い：ほとんど座って過ごす'], [1.75, 'ふつう：座り仕事＋通勤・家事・軽い運動'], [2, '高い：立ち仕事や、活発な運動の習慣']];
  const DEFICIT = [[0, '今の体重を保つ'], [250, 'ゆっくり減らす（1日−250）'], [400, '減らす（1日−400）'], [500, 'しっかり減らす（1日−500）']];
  const KCAL_PER_KG = 7700; // 体脂肪1kgあたり
  /** 基礎代謝（Mifflin-St Jeor式）・1日の消費・上限。体の数値がそろっていなければ null。上限は基礎代謝より下げない */
  LP.energyPlan = ({ sex, age, height, weight, activity, deficit }) => {
    if (!(age >= 18 && age <= 110 && height >= 100 && height <= 250 && weight >= 25 && weight <= 300)) return null;
    const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === 'female' ? -161 : 5);
    const burn = bmr * activity, want = burn - deficit;
    const floored = want < bmr;
    return { bmr: Math.round(bmr), burn: Math.round(burn), limit: floored ? Math.ceil(bmr / 50) * 50 : Math.round(want / 50) * 50, floored };
  };

  // ---------- 依頼文と返事の形 ----------
  const RULES = () => `食べたもののカロリーと栄養を概算してください。材料は、下の文字と、付いていれば写真です。

- 料理や食品ごとに1行にする。定食や弁当は、主な料理に分ける。
- amount は見積もった量（例：「茶碗1杯 150g」）。kcal・protein（たんぱく質g）・fat（脂質g）・carb（炭水化物g、食物繊維を含む）・fiber（食物繊維g）・salt（食塩相当量g）は、その量を全部食べたときの値。
- 量が書かれていないときは、日本での普通の1人前とする。チェーン店や市販品は、その商品の値に近づける。
- 写真では、器や箸の大きさから量を見積もり、調理の油や調味料も入れる。
- 栄養成分表示の写真は、書かれた値を使う。「100gあたり」なら食べた量に直す。
- レシートの写真は、食べ物と飲み物だけを1行ずつ出し、日用品・割引・税は除く。
- 文字と写真が同じものを指すときは二重に数えない。量や中身が食い違うときは文字を優先する。
- groups は当てはまる群をすべて入れる：staple（主食）、veg（野菜・海藻・きのこ）、protein（肉・魚・卵・大豆・乳）、fruit（果物）。薬味やソースほどの量なら入れない。
- note には、値が大きくずれそうな点だけを1文で書く。なければ空にする。
- 食べ物が見つからなければ foods を空にする。`;

  const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const SCHEMA = obj({
    foods: {
      type: 'array',
      items: obj({
        name: { type: 'string' }, amount: { type: 'string' },
        ...Object.fromEntries(KEYS.map((k) => [k, { type: 'number' }])),
        groups: { type: 'array', items: { type: 'string', enum: LP.FOOD_GROUPS.map((g) => g.id) } },
      }),
    },
    note: { type: 'string' },
  });
  const withText = (text) => `${RULES()}\n\n食べたもの（文字）：${text ? `\n${text}` : 'なし（写真を見てください）'}`;
  const PASTE_PROMPT = (text) => `${withText(text)}

結果は次の形のJSONだけを返してください。
{"foods":[{"name":"ご飯","amount":"茶碗1杯 150g","kcal":234,"protein":3.8,"fat":0.5,"carb":55.7,"fiber":2.3,"salt":0,"groups":["staple"]}],"note":""}`;

  // ---------- 計算 ----------
  const r1 = (v) => Math.round(v * 10) / 10;
  /** 0以上の数。読めなければ null */
  const num = (v) => {
    if (typeof v === 'string') v = v.normalize('NFKC').replace(/[,\s]|kcal|g$/gi, '');
    const n = v === '' || v == null ? NaN : +v;
    return Number.isFinite(n) && n >= 0 ? r1(n) : null;
  };
  LP.foodNormalize = (json) => {
    const L = Array.isArray(json) ? json : json && Array.isArray(json.foods) ? json.foods : [];
    const items = L.filter((f) => f && typeof f === 'object').map((f) => ({
      name: String(f.name || '').trim(), amount: String(f.amount || '').trim(), portion: 1,
      ...Object.fromEntries(KEYS.map((k) => [k, num(f[k])])),
      groups: LP.FOOD_GROUPS.map((g) => g.id).filter((g) => Array.isArray(f.groups) && f.groups.includes(g)),
    })).filter((f) => f.name || f.kcal != null);
    return { items, note: String((json && json.note) || '').trim() };
  };
  /** Claudeの返事の文字からJSONの部分を取り出す（前後の説明や ``` は捨てる） */
  LP.foodParseText = (text) => {
    const t = String(text || '');
    const a = t.search(/[{[]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (a < 0 || b < a) return { items: [], note: '' };
    try { return LP.foodNormalize(JSON.parse(t.slice(a, b + 1).replace(/[“”]/g, '"'))); } catch (e) { return { items: [], note: '' }; }
  };
  const sum = (items) => Object.fromEntries(KEYS.map((k) => [k, items.reduce((s, i) => s + (i[k] || 0) * (i.portion ?? 1), 0)]));
  /** たんぱく質・脂質・炭水化物が、3つの合計カロリーに占める割合（％） */
  const ratio = (T) => {
    const all = Object.keys(PER_G).reduce((s, k) => s + T[k] * PER_G[k], 0);
    return all ? Object.fromEntries(Object.keys(PER_G).map((k) => [k, Math.round((T[k] * PER_G[k] / all) * 100)])) : null;
  };
  const kc = (n) => Math.round(n).toLocaleString('ja-JP');
  const order = (f) => MEALS.findIndex((m) => m.id === f.meal);
  const foods = (date) => LP.all('foods', (f) => f.date === date).sort((a, b) => order(a) - order(b) || a.createdAt.localeCompare(b.createdAt));
  /** その日のその食事で、食べたものから分かった4群 */
  LP.foodGroups = (date, meal) => new Set(foods(date).filter((f) => f.meal === meal).flatMap((f) => f.items.flatMap((i) => i.groups || [])));

  // ---------- 今日画面・振り返り ----------
  const nutRows = (T, daily) => {
    const R = ratio(T), G = target();
    const tag = (s, bad) => `<em class="${bad ? 'bad' : ''}">${s}</em>`;
    return `<div class="nut">${NUT.map((n) => {
      let t = '';
      if (RATIO[n.id]) {
        if (R) { const [lo, hi] = RATIO[n.id], v = R[n.id]; t = tag(`${v}%・${v < lo ? '少なめ' : v > hi ? '多め' : '目安内'}（${lo}〜${hi}%）`, v < lo || v > hi); }
      } else if (n.id === 'fiber') t = T.fiber >= G.fiber ? tag(`目安${G.fiber}g以上`) : tag(daily ? `目安まであと${r1(G.fiber - T.fiber)}g` : `少なめ（目安${G.fiber}g以上）`, !daily);
      else t = tag(`${T.salt >= G.salt ? '多め・' : ''}目安${G.salt}g未満`, T.salt >= G.salt);
      return `<div><span>${n.name}</span><b class="n">${r1(T[n.id]).toFixed(1)}${n.unit}</b>${t}</div>`;
    }).join('')}</div>`;
  };
  const label = (f) => f.items.map((i) => i.name).filter(Boolean).join('、') || '（名前なし）';

  /** 期間の合計と目標。goal は期間の全日数分、used は記録のある日数分の上限 */
  const period = (dates) => {
    const L = dates.map(foods).filter((x) => x.length), lim = target().kcal;
    const T = sum(L.flat().flatMap((f) => f.items));
    T.kcal = Math.round(T.kcal);
    return { T, n: L.length, goal: lim ? lim * dates.length : null, used: lim ? lim * L.length : null };
  };

  LP.foodDay = (date) => {
    const L = foods(date), G = target();
    const T = sum(L.flatMap((f) => f.items));
    T.kcal = Math.round(T.kcal);
    return `
  ${L.length ? `<div class="kcal"><b class="n">約${kc(T.kcal)}</b> kcal${G.kcal ? `<span class="n">上限 ${kc(G.kcal)}・${T.kcal > G.kcal ? `${kc(T.kcal - G.kcal)}超え` : `あと${kc(G.kcal - T.kcal)}`}</span>` : ''}</div>
  ${G.kcal ? `<div class="bar"><i style="width:${Math.min(100, (T.kcal / G.kcal) * 100)}%"></i></div>` : ''}
  <ul class="fdl">${L.map((f) => `<li><button class="tt" data-act="fdEdit" data-id="${f.id}"><span>${(MEALS[order(f)] || {}).name || ''}</span><span>${esc(label(f))}</span><span class="n">${kc(sum(f.items).kcal)}</span></button></li>`).join('')}</ul>
  ${nutRows(T, true)}` : G.kcal ? `<div class="kcal">今日の上限 <b class="n">${kc(G.kcal)}</b> kcal</div>` : ''}
  ${['week', 'month'].map((lv) => {
    const P = period(U().periodDates(lv, U().periodKey(lv, date)));
    return P.n || P.goal ? `<div class="kv"><span>${lv === 'week' ? 'この週' : 'この月'}の合計</span><span class="n">${kc(P.T.kcal)}${P.goal ? ` / 目標 ${kc(P.goal)}` : ''} kcal</span></div>` : '';
  }).join('')}
  <div class="row"><button class="btn" data-act="fdNew">＋ 食べたものを入れる</button></div>
  <p class="hint">名前を打つだけで、カロリーと栄養の目安を出します。<button class="link" data-act="fdTarget">1日の上限と目安を変える</button></p>`;
  };

  /** 週・月の振り返り：合計と目標、記録のある日だけの1日平均 */
  LP.foodPeriod = (dates) => {
    const { T, n, goal, used } = period(dates);
    if (!n && !goal) return '';
    const A = Object.fromEntries(KEYS.map((k) => [k, n ? T[k] / n : 0]));
    const diff = T.kcal - used;
    return `<section>
  <h2>食事<em class="n">記録 ${n}/${dates.length}日</em></h2>
  <div class="kcal">合計 <b class="n">${kc(T.kcal)}</b> kcal${goal ? `<span class="n">目標 ${kc(goal)}（${dates.length}日分）</span>` : ''}</div>
  ${goal ? `<div class="bar"><i style="width:${Math.min(100, (T.kcal / goal) * 100)}%"></i></div>` : ''}
  ${n ? `${goal ? `<div class="kv"><span>記録した${n}日分の上限と比べて</span><span class="n">${diff > 0 ? `${kc(diff)} kcal 超え` : diff < 0 ? `${kc(-diff)} kcal 少ない` : '同じ'}</span></div>` : ''}
  <div class="kv"><span>1日平均</span><span class="n">約${kc(A.kcal)}${goal ? ` / 上限 ${kc(target().kcal)}` : ''} kcal</span></div>
  <p class="subh">栄養の1日平均</p>
  ${nutRows(A, false)}
  <p class="hint">平均は記録のある日だけで計算します。入れ忘れた食事があると、少なめに出ます。</p>` : '<p class="empty">食事の記録がまだありません。</p>'}
</section>`;
  };

  // ---------- 入力 ----------
  let job = 0;       // 閉じた後に届いた結果を捨てるための番号
  let draft = null;  // { date, meal, text, images, sizes・kinds: 打った品ごとに選んだ大きさと種類 }：計算に失敗しても書いた内容を残す
  let form = null;   // { id: 直す記録（なければ新規）, items, ai }

  const open = (html) => { U().openSheet(html); $('sheetIn').scrollTop = 0; };
  const reset = () => { job++; draft = form = null; };
  const close = () => { reset(); U().closeSheet(); };
  /** 今日なら時刻から、過去の日なら空いている食事から選ぶ */
  const guessMeal = (date) => {
    if (date !== LP.today()) return (LP.MEALS.find((m) => !foods(date).some((f) => f.meal === m.id)) || LP.MEALS[2]).id;
    const h = new Date().getHours();
    return h < 4 ? 'pm' : h < 10 ? 'am' : h < 15 ? 'noon' : h < 17 ? 'snack' : 'pm';
  };
  const mealSeg = (v) => `<div class="seg l" id="fdM">${MEALS.map((m) => `<button class="${m.id === v ? 'on' : ''}" data-act="fdMeal" data-v="${m.id}" aria-pressed="${m.id === v}">${m.name}</button>`).join('')}</div>`;

  /** 前に入れた食事（同じ中身は1つにまとめ、回数の多い順に5つ） */
  const usual = () => {
    const by = new Map();
    LP.all('foods').sort((a, b) => b.date.localeCompare(a.date)).forEach((f) => {
      const k = label(f), x = by.get(k);
      if (x) x.n++; else by.set(k, { f, n: 1 });
    });
    return [...by.values()].sort((a, b) => b.n - a.n).slice(0, 5).map((x) => x.f);
  };
  const receipts = () => {
    const from = LP.addDays(draft.date, -7);
    return LP.all('expenses', (e) => e.date >= from && e.date <= draft.date && (e.items || []).some((i) => i.name && !(i.amount < 0)))
      .sort((a, b) => b.date.localeCompare(a.date));
  };

  /** 前に自分で直した値や、選んだ種類を覚えておいて使う。表にない料理は、前にClaudeが出した値も使う */
  const past = (name, inTable) => {
    const k = LP.foodKey(name);
    const i = LP.all('foods').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).flatMap((f) => f.items)
      .find((x) => x.kcal != null && x.kind !== SKIP && (x.own || x.kind || !inTable) && LP.foodKey(x.name) === k);
    return i && Object.assign(Object.fromEntries(KEYS.map((n) => [n, (i[n] || 0) / (i.q || 1)])), { unit: i.unit || '1人前', g: i.g || 0, groups: i.groups || [] });
  };
  const SKIP = 'skip';
  const guess = (raw, kind) => (kind === SKIP
    ? Object.assign(LP.foodGuess(raw), { amount: '', portion: 1, groups: [], unknown: false, kind }, Object.fromEntries(KEYS.map((n) => [n, 0])))
    : LP.foodGuess(raw, { kind, past }));
  const sizeSeg = (it, act, i) => `<span class="sz">${LP.FOOD_SIZES.map(([n, v]) => `<button class="${it.portion === v ? 'on' : ''}" data-act="${act}" data-i="${i}" data-v="${v}" aria-pressed="${it.portion === v}" aria-label="${esc(it.name)}の量 ${n}">${n}</button>`).join('')}</span>`;
  const kindSel = (i) => `<select class="fld" data-fdkind="${i}" aria-label="近い種類"><option value="">表にない料理です。近い種類を選ぶ</option>${LP.FOOD_KINDS.map((k) => `<option>${k}</option>`).join('')}<option value="${SKIP}">計算に入れない</option></select>`;

  /** 打った文字を1品ずつにして、選んだ大きさと種類を重ねる */
  const typed = () => LP.foodSplit(draft.text).map((raw) => {
    const it = guess(raw, draft.kinds[raw]);
    if (draft.sizes[raw]) it.portion = draft.sizes[raw];
    return Object.assign(it, { raw });
  });
  const nutLine = (T) => NUT.map((n) => `${n.name} ${r1(T[n.id])}g`).join('・');
  function live() {
    const L = typed(), T = sum(L);
    $('fdLive').innerHTML = !L.length ? '' : `<ul class="lv">${L.map((it, i) => `<li><span class="nm">${esc(it.name)}<small>${esc(it.amount)}</small></span>${it.unknown ? '' : sizeSeg(it, 'fdLSize', i)}<b class="n">${it.unknown ? '—' : kc(it.kcal * it.portion)}</b>${it.unknown ? kindSel(i) : ''}</li>`).join('')}</ul>
      <div class="kcal"><b class="n">約${kc(T.kcal)}</b> kcal</div><p class="hint n">${nutLine(T)}</p>`;
  }

  function openInput() {
    const key = LP.setting('claudeKey'), n = draft.images.length, US = usual();
    open(`
      <h3>食べたものを入れる</h3>
      ${mealSeg(draft.meal)}
      <label class="fl" for="fdT">食べたもの（名前だけで計算します）</label>
      <textarea class="t" id="fdT" rows="2" placeholder="例：牛丼大盛、味噌汁、サラダ">${esc(draft.text)}</textarea>
      <div id="fdLive"></div>
      <div class="row"><button class="btn ${n ? '' : 'pri'}" data-act="fdQuick">保存</button><button class="btn" data-act="fdDetail">細かく直す</button></div>
      ${key || receipts().length ? `<div class="row">
        ${key ? `<button class="btn" data-act="fdPhoto">${n ? `写真${n}枚・選び直す` : '写真を付ける'}</button>` : ''}
        ${receipts().length ? '<button class="btn" data-act="fdReceipts">レシートから選ぶ</button>' : ''}
      </div>` : ''}
      ${key ? `<div class="row"><button class="btn ${n ? 'pri' : ''}" data-act="fdCalc">${n ? '写真から計算' : 'Claudeにくわしく計算してもらう'}</button></div>` : ''}
      ${US.length ? `<label class="fl">前に入れた食事から</label><ul class="fdl">${US.map((f) => `<li><button class="tt" data-act="fdAgain" data-id="${f.id}"><span>＋</span><span>${esc(label(f))}</span><span class="n">${kc(sum(f.items).kcal)}</span></button></li>`).join('')}</ul>` : ''}
      ${key ? '' : `<details class="fdmore"><summary>写真から計算する（Claudeアプリを使う）</summary>
      <ol class="rcst">
        <li><button class="btn sm" data-act="fdCopy">依頼文をコピー</button>（上に書いた文字も入ります）</li>
        <li>Claudeアプリに貼り、料理・栄養成分表示・レシートの写真を付けて送る</li>
        <li>返ってきた文字をコピーして、下に貼る</li>
      </ol>
      <textarea class="t" id="fdP" rows="3" placeholder='{"foods":[…]}' aria-label="Claudeの返事"></textarea>
      <div class="row"><button class="btn" data-act="fdPaste">内容を確認する</button></div></details>`}
      <p class="hint">一般的な作り方と量での、ざっくりした目安です。</p>
      <div class="row"><button class="btn" data-act="fdClose">閉じる</button></div>`);
    live();
  }
  const keepText = () => { if (draft && $('fdT')) draft.text = $('fdT').value.trim(); };

  function openReceipts() {
    open(`
      <h3>レシートから選ぶ</h3>
      <p class="hint" style="margin:0">この食事で食べたものにチェックしてください。家族の分や一部だけ食べた分は、大・中・小や「細かく直す」で調整できます。</p>
      ${receipts().map((e) => `<label class="fl">${+e.date.slice(5, 7)}/${+e.date.slice(8)} ${esc(e.payee || '（店名なし）')}</label>
        ${e.items.filter((i) => i.name && !(i.amount < 0) && !/^消費税/.test(i.name)).map((i) => `<label class="sw"><input type="checkbox" data-fdpick value="${esc(i.name)}"> <span>${esc(i.name)}</span></label>`).join('')}`).join('')}
      <div class="row"><button class="btn pri" data-act="fdPick">選んだものを入れる</button><button class="btn" data-act="fdBack">戻る</button></div>`);
  }

  // ---------- Claudeに頼む ----------
  async function ask(text, images) {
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
          output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
          messages: [{
            role: 'user',
            content: [
              ...images.map((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })),
              { type: 'text', text: withText(text) },
            ],
          }],
        }),
      });
    } catch (e) { throw new Error('つながりません。電波のよい所でもう一度押してください'); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(LP.claudeKit.apiError(r.status, j));
    if (!j || j.stop_reason !== 'end_turn') throw new Error('最後まで計算できませんでした。もう一度押してください');
    const t = (j.content || []).filter((b) => b.type === 'text').pop();
    try { return LP.foodNormalize(JSON.parse(t.text)); } catch (e) { throw new Error('計算結果が崩れていました。もう一度押してください'); }
  }

  async function calc() {
    if (!draft.text && !draft.images.length) return U().toast('食べたものを書くか、写真を付けてください');
    const my = ++job;
    open(`
      <h3>カロリーと栄養を計算しています…</h3>
      <p class="hint" role="status">10〜30秒ほどかかります。</p>
      <div class="row"><button class="btn" data-act="fdBack">やめる</button></div>`);
    try {
      const R = await ask(draft.text, draft.images);
      if (my !== job) return;
      if (!R.items.length) throw new Error('食べ物が見つかりませんでした。料理の名前を書き足してください');
      openForm(R.items, { note: R.note, ai: true });
    } catch (e) {
      if (my !== job) return;
      open(`
        <h3>計算できませんでした</h3>
        <p>${esc(e.message)}</p>
        <div class="row"><button class="btn pri" data-act="fdRetry">もう一度</button><button class="btn" data-act="fdBack">内容を直す</button></div>
        <div class="row"><button class="btn" data-act="fdClose">閉じる</button></div>`);
    }
  }

  const input = document.createElement('input');
  Object.assign(input, { type: 'file', accept: 'image/*', multiple: true, hidden: true, id: 'fdFile' });
  document.body.appendChild(input);
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = ''; // 同じ写真をもう一度選べるように
    if (!files.length || !draft) return;
    if (files.length > MAX_PHOTOS) return U().toast(`写真は一度に${MAX_PHOTOS}枚までです`);
    const d = draft;
    try {
      const L = [];
      for (const f of files) L.push(...await LP.claudeKit.shrink(f));
      if (d !== draft) return;
      keepText(); d.images = L; openInput();
    } catch (e) { U().toast(e.message); }
  });

  // ---------- 確認・修正 ----------
  const blank = () => ({ name: '', amount: '', portion: 1, groups: [] });
  const itemRow = (it, i) => `<li data-i="${i}">
    <div class="fd1"><input class="fld" data-fd="name" value="${esc(it.name)}" placeholder="料理・食品" aria-label="料理・食品"><button class="rcx" data-act="fdDelItem" aria-label="この行を消す">×</button></div>
    ${rowBody(it, i)}</li>`;
  const rowBody = (it, i, isOpen) => `<div class="fdb">
    <div class="fd2">${it.kcal == null && it.name ? kindSel(i) : `${sizeSeg(it, 'fdSize', i)}<b class="n" data-fdk>${kcalText(it)}</b>`}</div>
    <details ${isOpen ? 'open' : ''}><summary>数字を細かく直す</summary>
      <div class="fd3">
        <label>量<input class="fld" data-fd="amount" value="${esc(it.amount)}"></label>
        <label>食べた割合<select class="fld" data-fd="portion">${(PORTIONS.some(([v]) => v === it.portion) ? PORTIONS : [...PORTIONS, [it.portion, `${it.portion}倍`]]).map(([v, n]) => `<option value="${v}" ${v === it.portion ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>中のkcal<input class="fld n" data-fd="kcal" type="number" inputmode="decimal" min="0" value="${it.kcal ?? ''}"></label>
        ${NUT.map((n) => `<label>${n.name}<input class="fld n" data-fd="${n.id}" type="number" inputmode="decimal" min="0" step="0.1" value="${it[n.id] ?? ''}"></label>`).join('')}
      </div>
      <div class="fd4">${LP.FOOD_GROUPS.map((g) => `<label><input type="checkbox" data-fd="g:${g.id}" ${(it.groups || []).includes(g.id) ? 'checked' : ''}> ${g.name}</label>`).join('')}</div>
    </details></div>`;
  const kcalText = (it) => (it.kcal == null ? '—' : `約${kc(it.kcal * it.portion)} kcal`);

  function openForm(items, { id = null, note = '', ai = false } = {}) {
    form = { id, ai, note, items: items.map((i) => Object.assign({}, i, { was: i.kcal, groups: [...(i.groups || [])] })) };
    open(`
      <h3>${id ? '食べたものを直す' : '内容を確認'}</h3>
      ${mealSeg(draft.meal)}
      <label class="fl">量は大・中・小から選びます</label>
      <ul class="fdi" id="fdL">${form.items.map(itemRow).join('')}</ul>
      <button class="link" data-act="fdAddItem">＋ 1品足す</button>
      <div id="fdSum" aria-live="polite"></div>
      ${note ? `<p class="hint">${esc(note)}</p>` : ''}
      <p class="hint">数字は目安です。直した値は覚えておき、次に同じ名前を打ったときに使います。</p>
      <div class="row"><button class="btn pri" data-act="fdSave">保存</button>${id ? '<button class="btn dan" data-act="fdDel">この食事を消す</button>' : ''}<button class="btn" data-act="fdClose">閉じる</button></div>`);
    total();
  }
  function total() {
    const T = sum(form.items);
    $('fdSum').innerHTML = `<div class="kcal"><b class="n">約${kc(T.kcal)}</b> kcal</div><p class="hint n">${nutLine(T)}</p>`;
    [...$('fdL').children].forEach((li) => { const b = li.querySelector('[data-fdk]'); if (b) b.textContent = kcalText(form.items[+li.dataset.i]); });
  }
  /** 名前や種類が変わった品を表から引き直し、名前の欄はそのままに、下の部分だけ描き直す */
  function reguess(li, kind) {
    const i = +li.dataset.i, it = form.items[i], g = guess(it.name, kind);
    if (it.name === '' || g.unknown) Object.assign(it, { amount: '', groups: [], src: 'table' }, Object.fromEntries(KEYS.map((k) => [k, null])));
    else { Object.assign(it, g, { name: it.name }); if (!kind) delete it.kind; }
    delete it.base; it.was = it.kcal;
    redraw(li, i);
  }
  function redraw(li, i) {
    const b = li.querySelector('.fdb');
    b.outerHTML = rowBody(form.items[i], i, b.querySelector('details').open);
    total();
  }
  function edit(el) {
    const li = el.closest('li'), it = form.items[+li.dataset.i], k = el.dataset.fd;
    if (k.startsWith('g:')) it.groups = LP.FOOD_GROUPS.map((g) => g.id).filter((g) => (g === k.slice(2) ? el.checked : it.groups.includes(g)));
    else if (k === 'portion') { it.portion = +el.value; return redraw(li, +li.dataset.i); }
    else if (k === 'amount') it.amount = el.value.trim();
    else if (k === 'name') {
      it.name = el.value.trim();
      if (!it.own && (it.src === 'table' || it.kcal == null)) return reguess(li); // 自分で直した値やClaudeの値は、名前を変えても残す
    } else {
      it.own = true;
      it[k] = num(el.value);
      if (k !== 'kcal') it.touched = true;
      // 打っている途中の値（250の「2」など）で崩れないよう、いつも開いたときの値から計算する
      else if (it.kcal != null && !it.touched) {
        it.base = it.base || Object.assign({}, it, { kcal: it.was });
        if (it.base.kcal) NUT.forEach(({ id }) => {
          if (it.base[id] == null) return;
          it[id] = r1(it.base[id] * it.kcal / it.base.kcal);
          li.querySelector(`[data-fd=${id}]`).value = it[id];
        });
      }
    }
    total();
  }

  function save() {
    const items = form.items.filter((i) => i.name || i.kcal != null).map(({ base, was, touched, raw, unknown, ...i }) => i);
    if (!items.length) return U().toast('食べたものを入れてください');
    const un = items.find((i) => i.kcal == null);
    if (un) return U().toast(`「${un.name}」に近い種類を選んでください`);
    const f = { date: draft.date, meal: draft.meal, items, note: form.note };
    if (form.id) LP.update('foods', form.id, f); else LP.add('foods', f, { kind: form.ai ? 'ai' : items.every((i) => i.src === 'table' && !i.own) ? 'table' : 'manual' });
    const msg = form.id ? '直しました' : '食事を入れました';
    close(); U().render(); U().toast(msg);
  }

  function openTarget() {
    const G = target(), B = Object.assign({ sex: 'male', activity: 1.5, deficit: 400 }, LP.setting('body'));
    const sel = (id, L, v) => `<select class="fld" id="${id}" data-fg>${L.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    const dec = (id, v, ph) => `<input class="fld n" id="${id}" data-fg type="number" inputmode="decimal" min="0" step="0.1" value="${v ?? ''}" placeholder="${ph}">`;
    const age = LP.setting('birthDate') ? LP.ageOn(LP.today()) : B.age;
    open(`
      <h3>1日の上限と目安</h3>
      <p class="hint" style="margin:0">体格と活動量から、カロリーの上限を計算します。</p>
      <div class="two">
        <div><label class="fl" for="fgX">性別</label>${sel('fgX', [['male', '男性'], ['female', '女性']], B.sex)}</div>
        <div><label class="fl" for="fgA">年齢</label>${dec('fgA', age, '歳')}</div>
        <div><label class="fl" for="fgH">身長（cm）</label>${dec('fgH', B.height, 'cm')}</div>
        <div><label class="fl" for="fgW">体重（kg）</label>${dec('fgW', B.weight, 'kg')}</div>
      </div>
      <label class="fl" for="fgL">活動量</label>${sel('fgL', ACTIVITY, B.activity)}
      <label class="fl" for="fgD">減らし方</label>${sel('fgD', DEFICIT, B.deficit)}
      <div id="fgOut" aria-live="polite"></div>
      <label class="fl" for="fgK">1日の上限（kcal・手で直せます。空なら表示しません）</label><input class="fld n" id="fgK" type="number" inputmode="numeric" min="0" value="${G.kcal ?? ''}">
      <div class="two">
        <div><label class="fl" for="fgF">食物繊維（g以上）</label><input class="fld n" id="fgF" type="number" inputmode="decimal" min="0" step="0.1" value="${G.fiber}"></div>
        <div><label class="fl" for="fgS">塩分（g未満）</label><input class="fld n" id="fgS" type="number" inputmode="decimal" min="0" step="0.1" value="${G.salt}"></div>
      </div>
      <p class="hint">計算は目安で、個人差があります。2〜3週間の体重の動きを見て直してください。体重が変わったら、ここで体重を直すと計算し直します。</p>
      <p class="hint">食物繊維と塩分の最初の値は、厚生労働省「日本人の食事摂取基準（2025年版）」の30〜49歳男性の目標量です（女性は18g以上・6.5g未満）。体の数値は、この端末とバックアップの中だけに保存します。</p>
      <div class="row"><button class="btn pri" data-act="fgSave">保存</button><button class="btn" data-act="fdClose">閉じる</button></div>`);
    showPlan(false);
  }
  const readBody = () => ({ sex: $('fgX').value, age: num($('fgA').value), height: num($('fgH').value), weight: num($('fgW').value), activity: +$('fgL').value, deficit: +$('fgD').value });
  /** 計算結果を出す。体の数値を変えたとき（fill）だけ上限の欄も書き換え、手で直した上限は開いただけでは変えない */
  function showPlan(fill) {
    const B = readBody(), P = LP.energyPlan(B);
    $('fgOut').innerHTML = !P ? '<p class="hint">年齢・身長・体重を入れると計算します（18歳以上）。</p>' : `
      <div class="nut" style="margin-top:12px">
        <div><span>基礎代謝</span><b class="n">${kc(P.bmr)}</b><em>安静にしていても使うkcal</em></div>
        <div><span>1日の消費</span><b class="n">${kc(P.burn)}</b><em>基礎代謝×${B.activity}</em></div>
        <div><span>上限の計算</span><b class="n">${kc(P.limit)}</b><em>${P.floored ? '基礎代謝を下回らない値' : B.deficit ? `消費−${B.deficit}・月に約${r1((B.deficit * 30) / KCAL_PER_KG)}kg減` : '消費と同じ'}</em></div>
      </div>`;
    if (fill && P) $('fgK').value = P.limit;
  }

  Object.assign(LP.acts, {
    fdNew: () => { reset(); const date = U().cur(); draft = { date, meal: guessMeal(date), text: '', images: [], sizes: {}, kinds: {} }; openInput(); $('fdT').focus(); },
    fdMeal: (el) => { draft.meal = el.dataset.v; [...$('fdM').children].forEach((b) => { b.classList.toggle('on', b === el); b.setAttribute('aria-pressed', b === el); }); },
    fdPhoto: () => { keepText(); input.click(); },
    fdCalc: () => { keepText(); calc(); },
    fdRetry: () => calc(),
    fdBack: () => { job++; openInput(); },
    fdClose: close,
    fdReceipts: () => { keepText(); openReceipts(); },
    fdPick: () => {
      const L = [...document.querySelectorAll('[data-fdpick]:checked')].map((c) => c.value);
      draft.text = [draft.text, ...L].filter(Boolean).join('\n'); openInput();
    },
    fdCopy: async () => {
      keepText();
      try { await navigator.clipboard.writeText(PASTE_PROMPT(draft.text)); U().toast('コピーしました。Claudeアプリに貼り付けてください'); }
      catch (e) { $('fdP').value = PASTE_PROMPT(draft.text); $('fdP').select(); U().toast('自動でコピーできません。枠の文字をコピーしてください'); }
    },
    fdPaste: () => {
      keepText();
      const R = LP.foodParseText($('fdP').value);
      if (!R.items.length) return U().toast('読み取れません。返事の文字を全部貼り付けてください');
      openForm(R.items, { note: R.note, ai: true });
    },
    fdAgain: (el) => openForm(LP.get('foods', el.dataset.id).items),
    fdQuick: () => {
      keepText();
      const L = typed();
      if (!L.length) return U().toast(draft.images.length ? '「写真から計算」を押してください' : '食べたものを書いてください');
      form = { id: null, ai: false, note: '', items: L };
      save();
    },
    fdDetail: () => { keepText(); const L = typed(); openForm(L.length ? L : [blank()]); },
    fdLSize: (el) => { draft.sizes[typed()[+el.dataset.i].raw] = +el.dataset.v; live(); },
    fdSize: (el) => { form.items[+el.dataset.i].portion = +el.dataset.v; redraw(el.closest('li'), +el.dataset.i); },
    fdEdit: (el) => { reset(); const f = LP.get('foods', el.dataset.id); draft = { date: f.date, meal: f.meal, text: '', images: [] }; openForm(f.items, { id: f.id, note: f.note }); },
    fdAddItem: () => { form.items.push(blank()); $('fdL').insertAdjacentHTML('beforeend', itemRow(blank(), form.items.length - 1)); $('fdL').lastElementChild.querySelector('input').focus(); },
    fdDelItem: (el) => { const li = el.closest('li'); form.items[+li.dataset.i] = blank(); li.remove(); total(); },
    fdSave: save,
    fdDel: () => { LP.remove('foods', form.id); close(); U().render(); U().toast('消しました'); },
    fdTarget: () => { reset(); openTarget(); },
    fgSave: () => {
      const v = (id) => num($(id).value) || null, kcal = v('fgK'), fiber = v('fgF'), salt = v('fgS');
      LP.setSetting('body', readBody());
      LP.setSetting('foodTarget', Object.assign({ kcal }, fiber && { fiber }, salt && { salt }));
      close(); U().render(); U().toast('上限と目安を保存しました');
    },
  });
  document.addEventListener('input', (ev) => { if (ev.target.dataset && ev.target.dataset.fd && form && $('fdL')) edit(ev.target); });
  document.addEventListener('input', (ev) => { if (ev.target.id === 'fdT' && draft) { draft.text = ev.target.value; live(); } });
  document.addEventListener('change', (ev) => {
    const i = ev.target.dataset && ev.target.dataset.fdkind;
    if (i == null || !ev.target.value) return;
    if ($('fdLive')) { draft.kinds[typed()[+i].raw] = ev.target.value; live(); } else reguess(ev.target.closest('li'), ev.target.value);
  });
  document.addEventListener('input', (ev) => { if (ev.target.dataset && 'fg' in ev.target.dataset && $('fgOut')) showPlan(true); });
  // シートの外側をタップするかEscで閉じたときも、計算中の結果や写真を捨てる
  document.addEventListener('click', (ev) => { if (ev.target.id === 'sheet') reset(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') reset(); });
})();
