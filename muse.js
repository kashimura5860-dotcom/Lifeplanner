/* Muse受け箱：連携ハブの「Muse受け箱」タブから、Museが書いた候補を取り込む。
 * mode=confirmed はそのまま記録へ、mode=proposal は今日画面の提案カードでタップ確定する。
 * シートは誰でも書ける場所として扱い、ここで必ず検証する（ホワイトリスト方式）。
 * 理念・目標・資産・設定・削除は受け付けない。手順は docs/muse-setup.md。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const LP = (root.LP = root.LP || {});

  const KINDS = ['todo', 'block', 'expense', 'food', 'learning', 'dayPatch', 'health'];
  const KIND_NAMES = { todo: 'ToDo', block: '予定・結果', expense: '出費', food: '食事', learning: '学び', dayPatch: '今日の下書き', health: '健康の数値' };
  const STORE_OF = { todo: 'todos', block: 'blocks', expense: 'expenses', food: 'foods', learning: 'learnings', dayPatch: 'days', health: 'health' };
  const AREA_IDS = (LP.AREAS || [
    { id: 'health' }, { id: 'relation' }, { id: 'family' }, { id: 'work' },
    { id: 'growth' }, { id: 'wealth' }, { id: 'hobby' },
  ]).map((a) => a.id);
  const PRIORITIES = LP.PRIORITIES || ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5', 'C1', 'C2', 'C3'];
  const CATEGORIES = LP.CATEGORY_NAMES || ['外食', '食費', '会食・交際', '自己投資', '健康', '移動', '日用品', '家族', '通信・サブスク', '住まい', '趣味・装い', 'その他'];
  const KIND3 = ['invest', 'consume', 'waste'];
  const FOOD_GROUPS = ['staple', 'veg', 'protein', 'fruit'];
  const MEALS = ['am', 'noon', 'pm', 'snack'];
  const LEARN_TYPES = ['book', 'training', 'person', 'other'];
  const HEART_KEYS = ['gratitude', 'sunao', 'seijitsu', 'ai'];
  const COUNSEL_KEYS = ['want', 'doing', 'effective', 'better'];
  const MAX_PAYLOAD_BYTES = 8192;
  const MAX_NEW_PER_SYNC = 50;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const byteLen = (s) => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length);

  function fail(msg) { throw new Error(msg); }
  function str(v, max, name, required) {
    if (v == null) v = '';
    if (typeof v !== 'string') fail(`${name}は文字列にしてください`);
    v = v.trim();
    if (required && !v) fail(`${name}が空です`);
    if (v.length > max) fail(`${name}が長すぎます（${max}字まで）`);
    return v;
  }
  function num(v, name, min, max) {
    if (typeof v === 'string' && v.trim() !== '') v = Number(v.replace(/,/g, ''));
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${name}は数にしてください`);
    if (v < min || v > max) fail(`${name}の範囲がおかしいです`);
    return v;
  }
  function optNum(v, name, min, max, dflt) {
    return v == null || v === '' ? dflt : num(v, name, min, max);
  }
  function dateStr(v, name) {
    const s = str(v, 10, name || '日付', true);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) fail('日付は YYYY-MM-DD にしてください');
    const y = +m[1], mo = +m[2], d = +m[3];
    const dt = new Date(y, mo - 1, d);
    if (y < 2000 || y > 2100 || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) fail('日付がおかしいです');
    return s;
  }
  function timeStr(v, name, allow24) {
    const s = str(v, 5, name, true);
    const m = s.match(/^(\d{2}):(\d{2})$/);
    if (!m) fail(`${name}は HH:MM にしてください`);
    const h = +m[1], mi = +m[2];
    if (mi > 59 || h > (allow24 ? 24 : 23) || (h === 24 && mi !== 0)) fail(`${name}がおかしいです`);
    return s;
  }
  const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
  function areaId(v) {
    if (v == null || v === '') return null;
    if (!AREA_IDS.includes(v)) fail('分野（areaId）がおかしいです');
    return v;
  }
  function areaIds(v) {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > AREA_IDS.length) fail('分野（areaIds）がおかしいです');
    return [...new Set(v.map((x) => areaId(x)).filter(Boolean))];
  }
  function strList(v, maxItems, maxLen, name) {
    if (v == null) return [];
    if (!Array.isArray(v) || v.length > maxItems) fail(`${name}がおかしいです`);
    return v.map((x) => str(x, maxLen, name, true));
  }

  // ---------- 検証（純粋関数。Nodeのテストでも使う） ----------
  function validateTodo(p) {
    const priority = p.priority == null || p.priority === '' ? 'B1' : p.priority;
    if (!PRIORITIES.includes(priority)) fail('優先順位は A1〜C3 にしてください');
    return {
      date: dateStr(p.date), priority, text: str(p.text, 200, 'やること', true),
      minutes: Math.round(optNum(p.minutes, '所要時間', 0, 1440, 0)), areaId: areaId(p.areaId),
    };
  }
  function validateBlock(p) {
    const op = p.op == null || p.op === '' ? 'upsert' : p.op;
    if (!['upsert', 'delete'].includes(op)) fail('op は upsert / delete にしてください');
    if (op === 'delete') return { op, date: p.date ? dateStr(p.date) : null };
    const lane = p.lane == null || p.lane === '' ? 'plan' : p.lane;
    if (!['plan', 'result'].includes(lane)) fail('lane は plan / result にしてください');
    const start = timeStr(p.start, '開始'), end = timeStr(p.end, '終了', true);
    if (toMin(end) <= toMin(start)) fail('終了は開始より後にしてください');
    return {
      op, date: dateStr(p.date), lane, start, end, title: str(p.title, 200, '内容', true),
      areaId: areaId(p.areaId), location: str(p.location, 200, '場所'),
      calendar: str(p.calendar, 100, 'カレンダー名'), isFocus: p.isFocus === true,
    };
  }
  function validateExpense(p) {
    const payee = str(p.payee, 200, '内容・店名', true);
    let category = str(p.category, 50, 'カテゴリ');
    if (!CATEGORIES.includes(category)) category = LP.guessCategory ? LP.guessCategory(payee) : 'その他';
    let kind3 = p.kind3;
    if (!KIND3.includes(kind3)) kind3 = LP.guessKind3 ? LP.guessKind3(category, payee) : 'consume';
    let items = [];
    if (p.items != null) {
      if (!Array.isArray(p.items) || p.items.length > 50) fail('品目がおかしいです');
      items = p.items.map((i) => {
        if (!isObj(i)) fail('品目がおかしいです');
        return {
          name: str(i.name, 200, '品名'),
          amount: i.amount == null ? null : Math.round(num(i.amount, '品目の金額', -100000000, 100000000)),
        };
      }).filter((i) => i.name || i.amount != null);
    }
    return {
      date: dateStr(p.date), time: p.time ? timeStr(p.time, '時刻') : '',
      amount: Math.round(num(p.amount, '金額', 1, 100000000)), payee, category, kind3,
      card: str(p.card, 100, '支払い'), memo: str(p.memo, 1000, 'メモ'), items,
    };
  }
  function validateFood(p) {
    if (!MEALS.includes(p.meal)) fail('食事区分は am / noon / pm / snack にしてください');
    if (!Array.isArray(p.items) || !p.items.length || p.items.length > 30) fail('食べたもの（items）がおかしいです');
    const items = p.items.map((i) => {
      if (!isObj(i)) fail('食べたものがおかしいです');
      const out = {
        name: str(i.name, 200, '品名', true), amount: str(i.amount, 100, '量'),
        portion: optNum(i.portion, '食べた割合', 0.01, 5, 1),
        groups: Array.isArray(i.groups) ? [...new Set(i.groups.filter((g) => FOOD_GROUPS.includes(g)))] : [],
      };
      ['kcal', 'protein', 'fat', 'carb', 'fiber', 'salt'].forEach((k) => {
        out[k] = i[k] == null ? null : Math.round(num(i[k], k, 0, 100000) * 10) / 10;
      });
      return out;
    });
    return { date: dateStr(p.date), meal: p.meal, items, note: str(p.note, 1000, 'メモ') };
  }
  function validateLearning(p) {
    const title = str(p.title, 200, '題名'), body = str(p.body, 4000, '内容');
    if (!title && !body) fail('題名か内容を入れてください');
    return {
      date: dateStr(p.date), title: title || body.split('\n')[0].slice(0, 40),
      type: LEARN_TYPES.includes(p.type) ? p.type : 'other',
      origin: str(p.origin, 200, '出典'), body,
      summary: str(p.summary, 1000, '要約'), actions: str(p.actions, 1000, '行動'),
      areaIds: areaIds(p.areaIds), tags: strList(p.tags, 20, 50, 'タグ'),
    };
  }
  function validateDayPatch(p) {
    const out = { date: dateStr(p.date) };
    if (p.focus != null) {
      if (!isObj(p.focus)) fail('focus がおかしいです');
      const text = str(p.focus.text, 200, '最重点目標');
      if (text) out.focus = { text, areaId: areaId(p.focus.areaId) };
    }
    if (p.review != null) {
      if (!isObj(p.review)) fail('review がおかしいです');
      const r = {};
      if (p.review.score != null) {
        const s = num(p.review.score, '達成度', 1, 10);
        if (!Number.isInteger(s)) fail('達成度は1〜10の整数にしてください');
        r.score = s;
      }
      ['cause', 'nextMove', 'thanks'].forEach((k) => { const v = str(p.review[k], 1000, k); if (v) r[k] = v; });
      if (p.review.heart != null) {
        if (!isObj(p.review.heart)) fail('heart がおかしいです');
        const heart = {};
        HEART_KEYS.forEach((k) => {
          if (p.review.heart[k] == null) return;
          const v = num(p.review.heart[k], '心の印', 0, 3);
          if (!Number.isInteger(v)) fail('心の印は0〜3の整数にしてください');
          if (v) heart[k] = v;
        });
        if (Object.keys(heart).length) r.heart = heart;
      }
      if (Object.keys(r).length) out.review = r;
    }
    const voiceNote = str(p.voiceNote, 4000, '音声日報のメモ');
    if (voiceNote) out.voiceNote = voiceNote;
    if (p.counsel != null) {
      if (!isObj(p.counsel)) fail('counsel がおかしいです');
      const c = {};
      COUNSEL_KEYS.forEach((k) => { const v = str(p.counsel[k], 1000, k); if (v) c[k] = v; });
      if (Object.keys(c).length) out.counsel = c;
    }
    if (p.icalAllDay != null) {
      if (!Array.isArray(p.icalAllDay) || p.icalAllDay.length > 20) fail('終日予定がおかしいです');
      out.icalAllDay = [...new Set(p.icalAllDay.map((t) => str(t, 200, '終日予定')).filter(Boolean))];
    }
    if (!out.focus && !out.review && !out.voiceNote && !out.counsel && !out.icalAllDay) fail('下書きの中身が空です');
    return out;
  }
  // 健康の数値。歩数・ランニング・筋トレは運動の欄（exercise.js）と同じ形で持つ
  const HEALTH_METRICS = {
    steps: { unit: '歩', min: 0, max: 200000, name: '歩数' },
    run: { unit: '分', min: 0, max: 1440, name: 'ランニング時間' },
    strength: { unit: '分', min: 0, max: 1440, name: '筋トレ時間' },
    weight: { unit: 'kg', min: 30, max: 200, name: '体重' },
    sleep: { unit: '時間', min: 0, max: 24, name: '睡眠' },
  };
  function validateHealth(p) {
    const m = HEALTH_METRICS[p.metric];
    if (!m) fail('metric は steps / run / strength / weight / sleep にしてください');
    const value = num(p.value, m.name, m.min, m.max);
    const out = { date: dateStr(p.date), metric: p.metric, value: Math.round(value * 10) / 10, unit: m.unit };
    if (p.metric === 'steps') out.value = Math.round(value);
    if (p.metric === 'run' && p.km != null) out.km = Math.round(num(p.km, '距離', 0, 300) * 100) / 100;
    if (p.metric === 'strength') out.level = ['light', 'mid', 'hard'].includes(p.level) ? p.level : 'mid';
    return out;
  }

  const VALIDATORS = { todo: validateTodo, block: validateBlock, expense: validateExpense, food: validateFood, learning: validateLearning, dayPatch: validateDayPatch, health: validateHealth };

  /** payload だけを検証して、知らない項目を捨てた形で返す。だめなら例外 */
  LP.museValidatePayload = (kind, payload) => {
    if (!KINDS.includes(kind)) fail(`この種類は受け付けていません：${kind}`);
    if (!isObj(payload)) fail('payload がおかしいです');
    return VALIDATORS[kind](payload);
  };

  /** 受け箱の1行を検証する。{ok:true, value} か {ok:false, error} */
  LP.museValidateRow = (row) => {
    try {
      if (!isObj(row)) fail('行がおかしいです');
      const id = str(row.id, 200, 'id', true);
      if (!id.startsWith('muse:')) fail('id は muse: で始めてください');
      const kind = row.kind;
      if (!KINDS.includes(kind)) fail(`この種類は受け付けていません：${kind}`);
      const mode = row.mode == null || row.mode === '' ? 'proposal' : row.mode;
      if (!['confirmed', 'proposal'].includes(mode)) fail('mode は confirmed / proposal にしてください');
      const raw = typeof row.payloadJson === 'string' ? row.payloadJson : JSON.stringify(row.payloadJson || '');
      if (!raw || byteLen(raw) > MAX_PAYLOAD_BYTES) fail('payloadJson が空か、大きすぎます（8KBまで）');
      let parsed;
      try { parsed = JSON.parse(raw); } catch (e) { fail('payloadJson がJSONとして読めません'); }
      let confidence = 'medium', payload = parsed;
      if (isObj(parsed) && ('payload' in parsed || 'schema' in parsed)) {
        if (parsed.schema && parsed.schema !== 'lifeplanner.muse-inbox/v1') fail('schema が違います');
        if (['high', 'medium', 'low'].includes(parsed.confidence)) confidence = parsed.confidence;
        payload = parsed.payload;
      }
      const expiresAt = str(row.expiresAt, 40, '期限');
      if (expiresAt && isNaN(Date.parse(expiresAt))) fail('期限（expiresAt）がおかしいです');
      return {
        ok: true,
        value: {
          id, kind, mode, confidence, expiresAt: expiresAt || null,
          reason: str(row.reason, 200, '理由'), sourceLabel: str(row.sourceLabel, 100, '出どころ'),
          createdAt: str(row.createdAt, 40, '作成日時'),
          payload: LP.museValidatePayload(kind, payload),
        },
      };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  };

  /** 比較用の正規化：空白と記号を除いて小文字に */
  LP.museNormText = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

  /** dayPatch を今の日の記録に当てはめる。空欄だけ埋め、入っている欄は触らない（純粋関数） */
  LP.museDayPatchApply = (current, payload) => {
    const cur = current || {};
    const patch = {}, applied = [];
    const empty = (v) => v == null || v === '' || v === 0;
    if (payload.focus && empty((cur.focus || {}).text)) {
      patch.focus = { text: payload.focus.text, areaId: payload.focus.areaId || (cur.focus || {}).areaId || null };
      applied.push('最重点目標');
    }
    if (payload.review) {
      const rv = Object.assign({}, cur.review);
      let changed = false;
      ['score', 'cause', 'nextMove', 'thanks'].forEach((k) => {
        if (payload.review[k] != null && empty(rv[k])) { rv[k] = payload.review[k]; changed = true; }
      });
      if (payload.review.heart) {
        const heart = Object.assign({}, rv.heart);
        HEART_KEYS.forEach((k) => {
          if (payload.review.heart[k] && empty(heart[k])) { heart[k] = payload.review.heart[k]; changed = true; }
        });
        rv.heart = heart;
      }
      if (changed) { patch.review = rv; applied.push('夜の振り返り'); }
    }
    if (payload.voiceNote && empty(cur.voiceNote)) { patch.voiceNote = payload.voiceNote; applied.push('音声日報のメモ'); }
    // 終日予定はカレンダー取り込み専用の欄なので、空欄でなくても置き換える（同期の写し）
    if (payload.icalAllDay) { patch.icalAllDay = payload.icalAllDay; applied.push('終日予定'); }
    if (payload.counsel) {
      const c = Object.assign({}, cur.counsel);
      let changed = false;
      COUNSEL_KEYS.forEach((k) => { if (payload.counsel[k] && empty(c[k])) { c[k] = payload.counsel[k]; changed = true; } });
      if (changed) { patch.counsel = c; applied.push('セルフカウンセリング'); }
    }
    return { patch, applied };
  };

  /** 提案の期限切れ判定。予定・ToDoは日付が過ぎたら期限切れ */
  LP.museIsExpired = (proposal, today, nowIso) => {
    if (proposal.expiresAt && proposal.expiresAt < (nowIso || new Date().toISOString())) return true;
    const d = proposal.payload && proposal.payload.date;
    return !!d && (proposal.kind === 'todo' || proposal.kind === 'block') && d < today;
  };

  /** 提案カード・トースト用の1行要約 */
  LP.museSummary = (kind, p) => {
    const md = (d) => (d ? `${+d.slice(5, 7)}/${+d.slice(8)}` : '');
    const yen = LP.yen || ((n) => '¥' + Math.round(n || 0).toLocaleString('ja-JP'));
    switch (kind) {
      case 'todo': return `${md(p.date)} ${p.priority} ${p.text}${p.minutes ? `（${p.minutes}分）` : ''}`;
      case 'block': return `${md(p.date)} ${p.start}–${p.end} ${p.title}${p.lane === 'result' ? '（結果）' : ''}`;
      case 'expense': return `${md(p.date)} ${p.payee} ${yen(p.amount)}`;
      case 'food': return `${md(p.date)} ${{ am: '朝', noon: '昼', pm: '夜', snack: '間食' }[p.meal]} ${p.items.map((i) => i.name).join('・')}`;
      case 'learning': return `${md(p.date)} ${p.title}`;
      case 'health': return `${md(p.date)} ${{ steps: '歩数', run: 'ランニング', strength: '筋トレ', weight: '体重', sleep: '睡眠' }[p.metric]} ${p.value.toLocaleString('ja-JP')}${p.unit}`;
      case 'dayPatch': {
        const parts = [];
        if (p.focus) parts.push(`最重点「${p.focus.text}」`);
        if (p.review) parts.push('夜の振り返りの下書き');
        if (p.voiceNote) parts.push('音声日報のメモ');
        if (p.counsel) parts.push('セルフカウンセリングの下書き');
        if (p.icalAllDay) parts.push(`終日 ${p.icalAllDay.join('・') || 'なし'}`);
        return `${md(p.date)} ${parts.join('・')}`;
      }
      default: return '';
    }
  };

  // ---------- 重複・競合 ----------
  const bigrams = (t) => { t = LP.museNormText(t); const o = new Set(); for (let i = 0; i < t.length - 1; i++) o.add(t.slice(i, i + 2)); return o; };
  const sim = (a, b) => {
    const A = bigrams(a), B = bigrams(b);
    if (!A.size || !B.size) return LP.museNormText(a) === LP.museNormText(b) ? 1 : 0;
    let n = 0; A.forEach((x) => B.has(x) && n++);
    return n / Math.max(1, Math.min(A.size, B.size));
  };
  const dayDiff = (a, b) => Math.abs((Date.parse(a + 'T00:00:00') - Date.parse(b + 'T00:00:00')) / 864e5);

  /** すでに同じものがあるか。あれば {record, how}（how: sameId / sameContent / match） */
  function findDuplicate(kind, p, externalId) {
    const store = STORE_OF[kind];
    const byId = LP.findBySource(store, 'muse', externalId);
    if (byId) return { record: byId, how: 'sameId' };
    if (kind === 'expense') {
      const byRef = LP.all('expenses', (e) => (e.refs || {}).muse === externalId)[0];
      if (byRef) return { record: byRef, how: 'sameId' };
      // ウォレット・明細・Zaim・手入力と二重に数えない（同じ金額・日付±2日・店名が近い）
      const C = LP.all('expenses', (e) => +e.amount === +p.amount && dayDiff(e.date, p.date) <= 2)
        .map((e) => ({ e, s: sim(e.payee, p.payee) }))
        .filter((x) => x.s >= 0.3 || (p.time && x.e.time && Math.abs(toMin(x.e.time) - toMin(p.time)) <= 10 && x.e.date === p.date))
        .sort((a, b) => b.s - a.s);
      if (C[0]) return { record: C[0].e, how: 'match' };
    }
    if (kind === 'todo') {
      const t = LP.all('todos', (x) => x.date === p.date && LP.museNormText(x.text) === LP.museNormText(p.text))[0];
      if (t) return { record: t, how: 'sameContent' };
    }
    if (kind === 'block') {
      const b = LP.all('blocks', (x) => x.date === p.date && x.lane === p.lane && x.start === p.start && x.end === p.end && LP.museNormText(x.title) === LP.museNormText(p.title))[0];
      if (b) return { record: b, how: 'sameContent' };
    }
    if (kind === 'food') {
      const names = new Set(p.items.map((i) => LP.museNormText(i.name)));
      const f = LP.all('foods', (x) => x.date === p.date && x.meal === p.meal && (x.items || []).some((i) => names.has(LP.museNormText(i.name))))[0];
      if (f) return { record: f, how: 'sameContent' };
    }
    if (kind === 'learning') {
      const l = LP.all('learnings', (x) => x.date === p.date && LP.museNormText(x.title) === LP.museNormText(p.title))[0];
      if (l) return { record: l, how: 'sameContent' };
    }
    return null;
  }

  /** 予定の提案が既存の予定と重なるか（カードの警告用） */
  LP.museBlockOverlap = (p) => LP.all('blocks', (b) => b.date === p.date && b.lane === p.lane &&
    Math.min(toMin(b.end), toMin(p.end)) - Math.max(toMin(b.start), toMin(p.start)) > 0)[0] || null;

  // ---------- 記録へ入れる ----------
  function applyPayload(kind, p, externalId) {
    const source = { kind: 'muse', externalId };
    if (kind === 'todo') return LP.add('todos', Object.assign({ done: false }, p), source).id;
    if (kind === 'block') {
      const cur = LP.findBySource('blocks', 'muse', externalId);
      if (p.op === 'delete') {
        if (cur && !cur.deleted) LP.remove('blocks', cur.id);
        return cur ? cur.id : '';
      }
      if (cur) {
        // 同期の更新：終了・場所・カレンダー名・分野だけ写す。アプリで消した予定は復活させない
        if (!cur.deleted) LP.update('blocks', cur.id, { end: p.end, location: p.location, calendar: p.calendar, areaId: p.areaId });
        return cur.id;
      }
      const { op, ...fields } = p;
      // ショートカット等の取り込みで同じ予定がすでにある場合は、二重に入れず引き継ぐ
      const same = LP.all('blocks', (x) => x.date === p.date && x.lane === p.lane && x.start === p.start &&
        x.end === p.end && LP.museNormText(x.title) === LP.museNormText(p.title))[0];
      if (same) {
        if (['ical', 'gcal'].includes(same.source.kind)) {
          LP.update('blocks', same.id, { location: p.location, calendar: p.calendar, areaId: p.areaId, source });
        }
        return same.id;
      }
      return LP.add('blocks', Object.assign({ planId: null }, fields), source).id;
    }
    if (kind === 'expense') {
      const dup = findDuplicate(kind, p, externalId);
      if (dup && dup.how === 'match') {
        // すでにある支払いに印を付けるだけ（金額は二重に数えない）
        const e = dup.record;
        LP.update('expenses', e.id, {
          refs: Object.assign({}, e.refs, { muse: externalId }),
          card: e.card || p.card || '', memo: e.memo || p.memo || '',
          items: (e.items || []).length ? e.items : p.items,
        });
        return e.id;
      }
      return LP.add('expenses', Object.assign({ kind3Confirmed: false, refs: {} }, p), source).id;
    }
    if (kind === 'food') return LP.add('foods', p, source).id;
    if (kind === 'learning') return LP.add('learnings', p, source).id;
    if (kind === 'health') {
      // 運動の欄と同じ持ち方：health に「日付:種類」で1日1件。体重は記録した日の値を残す
      const id = `${p.date}:${p.metric}`;
      const old = LP.get('health', id);
      const kg = (old && old.kg) || (LP.setting && (LP.setting('body') || {}).weight) || null;
      const { date, metric, ...rest } = p;
      LP.upsert('health', id, Object.assign({ date, metric, kg }, rest));
      return id;
    }
    if (kind === 'dayPatch') {
      const cur = LP.get('days', p.date) || {};
      const { patch } = LP.museDayPatchApply(cur, p);
      LP.upsert('days', p.date, Object.assign({ date: p.date }, patch));
      return p.date;
    }
    fail(`この種類は受け付けていません：${kind}`);
  }

  /**
   * 受け箱の行を取り込む（通信なし。ackは呼び出し側）。
   * 戻り値: { results: シートへ返す結果, imported: 直接入った種類の一覧, proposals: 新しい提案の数, errors: 数 }
   */
  LP.museImportRows = (rows) => {
    const results = [], imported = [];
    let proposals = 0, errors = 0, fresh = 0;
    for (const row of rows || []) {
      if (fresh >= MAX_NEW_PER_SYNC) break;
      const v = LP.museValidateRow(row);
      if (!v.ok) {
        errors++; fresh++;
        if (row && typeof row.id === 'string' && row.id) results.push({ id: row.id, status: 'error', appRecordId: '' });
        continue;
      }
      const { id, kind, mode, payload } = v.value;
      // すでに提案として持っている／捨てた／入れたものは、二重に扱わない
      const prop = LP.findBySource('proposals', 'muse', id);
      if (prop) {
        if (!prop.deleted) continue; // まだ提案カードにある（ackは決めたとき）
        results.push({ id, status: prop.status === 'rejected' ? 'rejected' : 'imported', appRecordId: prop.appRecordId || '' });
        continue;
      }
      // カレンダー同期（blockのupsert/delete）は、既存の同じIDを更新・削除するのが仕事なので先に処理する
      if ((kind === 'block' || kind === 'health') && mode === 'confirmed') {
        fresh++;
        const appRecordId = applyPayload(kind, payload, id);
        imported.push(kind);
        results.push({ id, status: 'imported', appRecordId });
        continue;
      }
      const dup = findDuplicate(kind, payload, id);
      if (dup && dup.how === 'sameId') { results.push({ id, status: 'imported', appRecordId: dup.record.id }); continue; }
      if (dup && mode === 'proposal') { results.push({ id, status: 'rejected', appRecordId: dup.record.id }); continue; }
      // confirmedでも、同じ内容がすでに入っていれば二重に入れない（ショートカット取り込み分など）
      if (dup && dup.how === 'sameContent') { results.push({ id, status: 'imported', appRecordId: dup.record.id }); continue; }
      fresh++;
      if (mode === 'proposal') {
        LP.add('proposals', {
          kind, payload, reason: v.value.reason, sourceLabel: v.value.sourceLabel,
          confidence: v.value.confidence, expiresAt: v.value.expiresAt, status: 'pending',
        }, { kind: 'muse', externalId: id });
        proposals++;
      } else {
        const appRecordId = applyPayload(kind, payload, id);
        imported.push(kind);
        results.push({ id, status: 'imported', appRecordId });
      }
    }
    return { results, imported, proposals, errors };
  };

  LP.musePendingProposals = () => LP.all('proposals', (p) => p.status === 'pending')
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  LP.musePendingCount = () => LP.musePendingProposals().length;

  // ---------- ハブとの通信 ----------
  const hubUrl = () => LP.setting && LP.setting('inboxUrl');
  async function hubGet(params) {
    const url = hubUrl();
    const q = new URLSearchParams(Object.assign({ token: LP.setting('inboxToken') || '' }, params));
    const j = await (await fetch(`${url}${url.includes('?') ? '&' : '?'}${q}`)).json();
    if (!j.ok) throw new Error(j.error === 'token' ? '合言葉が違います' : j.error || '連携ハブが応答しません');
    return j;
  }
  async function hubPost(body) {
    // text/plain で送ると、ブラウザの事前確認なしでApps Scriptに届く（app.jsと同じ）
    const r = await fetch(hubUrl(), { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: LP.setting('inboxToken') || '' }, body)) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || '連携ハブが応答しません');
    return j;
  }

  // ackが送れなかった分は覚えておき、次の同期で送り直す（オフラインで決めても結果が届く）
  function queueAcks(results) {
    if (!results.length) return;
    const q = new Map((LP.setting('musePendingAcks') || []).map((r) => [r.id, r]));
    results.forEach((r) => q.set(r.id, r));
    LP.setSetting('musePendingAcks', [...q.values()]);
  }
  async function flushAcks() {
    const q = LP.setting('musePendingAcks') || [];
    if (!q.length || !hubUrl()) return;
    await hubPost({ action: 'museAck', results: q });
    LP.setSetting('musePendingAcks', []);
  }
  async function ack(results) {
    queueAcks(results);
    try { await flushAcks(); } catch (e) { /* 次の同期で送り直す */ }
  }

  let busy = false, lastTry = 0;
  LP.syncMuseInbox = async (manual) => {
    const ui = LP.ui || {};
    if (LP.setting('museInboxOn') === false) { if (manual && ui.toast) ui.toast('Muse受け箱はオフです。設定でオンにしてください'); return 0; }
    if (!hubUrl()) { if (manual && ui.toast) ui.toast('設定で連携ハブのURLを入れてください'); return 0; }
    if (busy) return 0;
    if (!manual && Date.now() - lastTry < 120e3) return 0; // 自動は2分に1回まで
    busy = true; lastTry = Date.now();
    try {
      try { await flushAcks(); } catch (e) { /* 取り込みは続ける */ }
      const j = await hubGet({ action: 'museInbox' });
      if (!j.muse) throw new Error('連携ハブのスクリプトを新しい版にしてください（docs/muse-setup.md）');
      const r = LP.museImportRows(j.rows || []);
      await ack(r.results);
      LP.setSetting('museSyncedAt', new Date().toISOString());
      const n = r.imported.length + r.proposals;
      if (n && ui.render) ui.render();
      if (ui.toast && (manual || n)) {
        if (!n && !r.errors) ui.toast('Muse受け箱に新しいものはありません');
        else {
          const byKind = {};
          r.imported.forEach((k) => (byKind[k] = (byKind[k] || 0) + 1));
          const parts = Object.entries(byKind).map(([k, c]) => `${KIND_NAMES[k]} ${c}`);
          if (r.proposals) parts.push(`提案 ${r.proposals}`);
          ui.toast(`Museから取り込みました（${parts.join('・')}${r.errors ? `・読めない行 ${r.errors}` : ''}）`);
        }
      }
      return n;
    } catch (e) {
      if (manual && ui.toast) ui.toast('Muse受け箱を取り込めませんでした：' + e.message);
      else if (typeof console !== 'undefined') console.warn(e);
      return 0;
    } finally { busy = false; }
  };

  // ---------- 提案の確定・破棄 ----------
  LP.museAcceptProposal = async (proposalId) => {
    const prop = LP.get('proposals', proposalId);
    if (!prop || prop.status !== 'pending') return null;
    const externalId = prop.source.externalId;
    const dup = findDuplicate(prop.kind, prop.payload, externalId);
    let appRecordId;
    if (dup && dup.how !== 'match') appRecordId = dup.record.id; // すでにあるものは二重に入れない
    else appRecordId = applyPayload(prop.kind, prop.payload, externalId);
    LP.update('proposals', prop.id, { status: 'accepted', appRecordId, deleted: true });
    await ack([{ id: externalId, status: 'imported', appRecordId }]);
    return appRecordId;
  };
  LP.museRejectProposal = async (proposalId) => {
    const prop = LP.get('proposals', proposalId);
    if (!prop || prop.status !== 'pending') return false;
    LP.update('proposals', prop.id, { status: 'rejected', deleted: true });
    await ack([{ id: prop.source.externalId, status: 'rejected', appRecordId: '' }]);
    return true;
  };
  LP.museRejectExpired = async () => {
    const today = LP.today ? LP.today() : new Date().toISOString().slice(0, 10);
    const expired = LP.musePendingProposals().filter((p) => LP.museIsExpired(p, today));
    for (const p of expired) await LP.museRejectProposal(p.id);
    return expired.length;
  };

  // ---------- 今日画面の提案カード ----------
  LP.museProposalSection = () => {
    const L = LP.musePendingProposals();
    if (!L.length) return '';
    const today = LP.today ? LP.today() : new Date().toISOString().slice(0, 10);
    const expired = L.filter((p) => LP.museIsExpired(p, today)).length;
    const item = (p) => {
      const over = p.kind === 'block' ? LP.museBlockOverlap(p.payload) : null;
      const meta = [p.sourceLabel, p.reason].filter(Boolean).join('・');
      return `<li class="prop">
        <div class="prop-main">
          <span class="tag2">${KIND_NAMES[p.kind]}</span><b>${esc(LP.museSummary(p.kind, p.payload))}</b>
          ${meta ? `<small>${esc(meta)}</small>` : ''}
          ${over ? `<small class="warn">「${esc(over.title)}」（${over.start}–${over.end}）と重なります</small>` : ''}
          ${LP.museIsExpired(p, today) ? '<small class="warn">期限が過ぎています</small>' : ''}
        </div>
        <div class="prop-btns">
          <button class="btn sm pri" data-act="museAccept" data-id="${p.id}">入れる</button>
          <button class="btn sm" data-act="museReject" data-id="${p.id}">捨てる</button>
        </div>
      </li>`;
    };
    return `<section class="musebox">
  <h2>Museからの提案<em class="n">${L.length}件</em></h2>
  <ul class="props">${L.map(item).join('')}</ul>
  ${expired ? `<div class="row"><button class="btn" data-act="museRejectExpired">期限切れ${expired}件をまとめて捨てる</button></div>` : ''}
  <p class="hint">入れたものは、あとからいつもの編集画面で直せます。</p>
</section>`;
  };

  LP.acts = LP.acts || {};
  Object.assign(LP.acts, {
    museAccept: async (el) => {
      const prop = LP.get('proposals', el.dataset.id);
      await LP.museAcceptProposal(el.dataset.id);
      if (LP.ui) { LP.ui.render(); LP.ui.toast(prop ? `${KIND_NAMES[prop.kind]}に入れました` : '入れました'); }
    },
    museReject: async (el) => {
      await LP.museRejectProposal(el.dataset.id);
      if (LP.ui) { LP.ui.render(); LP.ui.toast('提案を捨てました'); }
    },
    museRejectExpired: async () => {
      const n = await LP.museRejectExpired();
      if (LP.ui) { LP.ui.render(); LP.ui.toast(n ? `期限切れ${n}件を捨てました` : '期限切れはありません'); }
    },
  });
})();
