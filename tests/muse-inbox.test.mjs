/* Muse受け箱の検証・取り込みテスト。実行: node tests/muse-inbox.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---- アプリのデータ層の代わり（メモリ上の簡易ストア） ----
function makeLP() {
  const stores = {};
  let seq = 0;
  const store = (s) => (stores[s] ||= new Map());
  const settings = new Map();
  const LP = {
    AREAS: ['health', 'relation', 'family', 'work', 'growth', 'wealth', 'hobby'].map((id) => ({ id })),
    PRIORITIES: ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5', 'C1', 'C2', 'C3'],
    CATEGORY_NAMES: ['外食', '食費', '会食・交際', '自己投資', '健康', '移動', '日用品', '家族', '通信・サブスク', '住まい', '趣味・装い', 'その他'],
    guessCategory: () => 'その他',
    guessKind3: () => 'consume',
    yen: (n) => '¥' + Math.round(n || 0).toLocaleString('ja-JP'),
    today: () => '2026-12-26',
    get: (s, id) => { const r = store(s).get(id); return r && !r.deleted ? r : null; },
    all: (s, pred) => [...store(s).values()].filter((r) => !r.deleted && (!pred || pred(r))),
    add: (s, fields, source) => {
      const rec = { id: `id-${++seq}`, createdAt: `2026-12-26T00:00:${String(seq).padStart(2, '0')}.000Z`, updatedAt: '', deleted: false, source: Object.assign({ kind: 'manual', externalId: null }, source || {}), ...fields };
      store(s).set(rec.id, rec);
      return rec;
    },
    update: (s, id, patch) => { const r = store(s).get(id); return r ? Object.assign(r, patch) : null; },
    remove: (s, id) => LP.update(s, id, { deleted: true }),
    upsert: (s, id, patch) => {
      const r = store(s).get(id);
      if (r) return Object.assign(r, patch, { deleted: false });
      const rec = { id, createdAt: '', updatedAt: '', deleted: false, source: { kind: 'manual', externalId: null }, ...patch };
      store(s).set(id, rec);
      return rec;
    },
    findBySource: (s, kind, externalId) => [...store(s).values()].find((r) => r.source && r.source.externalId === externalId && (!kind || r.source.kind === kind)) || null,
    setting: (k) => settings.get(k),
    setSetting: (k, v) => settings.set(k, v),
  };
  return LP;
}

function loadMuse(LP) {
  const context = { window: { LP }, console, URLSearchParams, TextEncoder, fetch: async () => { throw new Error('offline'); } };
  vm.createContext(context);
  vm.runInContext(readFileSync(join(root, 'muse.js'), 'utf8'), context);
  return context.window.LP;
}

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`ok - ${name}`); };
const acheck = async (name, fn) => { await fn(); passed++; console.log(`ok - ${name}`); };

const row = (id, kind, mode, payload, extra = {}) => ({
  id, kind, mode, status: 'pending', createdAt: '2026-12-26T00:00:00.000Z',
  payloadJson: JSON.stringify({ schema: 'lifeplanner.muse-inbox/v1', confidence: 'high', payload }),
  reason: 'テスト', sourceLabel: 'テスト', expiresAt: '', ...extra,
});

// ---------- 検証 ----------
{
  const LP = loadMuse(makeLP());

  check('正常なToDo提案を検証できる', () => {
    const v = LP.museValidateRow(row('muse:t:1', 'todo', 'proposal', { date: '2026-12-27', priority: 'A2', text: '資料を送る', minutes: 30, areaId: 'work', evil: 'x' }));
    assert.equal(v.ok, true);
    assert.equal(v.value.payload.text, '資料を送る');
    assert.equal('evil' in v.value.payload, false); // 知らない項目は捨てる
  });

  check('壊れたJSONはエラーになる（落ちない）', () => {
    const v = LP.museValidateRow({ id: 'muse:t:2', kind: 'todo', mode: 'proposal', payloadJson: '{壊れている' });
    assert.equal(v.ok, false);
  });

  check('知らないkind（理念・目標など）は受け付けない', () => {
    for (const kind of ['principles', 'goals', 'assets', 'settings', 'delete']) {
      assert.equal(LP.museValidateRow(row('muse:t:3', kind, 'confirmed', {})).ok, false, kind);
    }
  });

  check('長すぎる文字列・大きすぎるpayloadはエラー', () => {
    assert.equal(LP.museValidateRow(row('muse:t:4', 'todo', 'proposal', { date: '2026-12-27', text: 'あ'.repeat(201) })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:5', 'learning', 'confirmed', { date: '2026-12-26', title: 'x', body: 'あ'.repeat(4001) })).ok, false);
    const big = row('muse:t:6', 'learning', 'confirmed', { date: '2026-12-26', title: 'x', body: 'あ'.repeat(3000) });
    assert.equal(LP.museValidateRow(big).ok, false); // 8KB超
  });

  check('日付・時刻・分野・優先順位・金額の検証', () => {
    assert.equal(LP.museValidateRow(row('muse:t:7', 'todo', 'proposal', { date: '2026-02-30', text: 'x' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:8', 'todo', 'proposal', { date: '2026-12-27', text: 'x', priority: 'Z9' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:9', 'todo', 'proposal', { date: '2026-12-27', text: 'x', areaId: 'unknown' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:10', 'block', 'proposal', { date: '2026-12-27', start: '10:00', end: '09:00', title: '会議' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:11', 'block', 'proposal', { date: '2026-12-27', start: '23:00', end: '24:00', title: '会議' })).ok, true);
    assert.equal(LP.museValidateRow(row('muse:t:12', 'expense', 'confirmed', { date: '2026-12-26', amount: 0, payee: '店' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:13', 'expense', 'confirmed', { date: '2026-12-26', amount: -500, payee: '店' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:14', 'food', 'confirmed', { date: '2026-12-26', meal: 'brunch', items: [{ name: 'そば' }] })).ok, false);
  });

  check('idは muse: で始まること、modeは2種類だけ', () => {
    assert.equal(LP.museValidateRow(row('gmail:1', 'todo', 'proposal', { date: '2026-12-27', text: 'x' })).ok, false);
    assert.equal(LP.museValidateRow(row('muse:t:15', 'todo', 'auto', { date: '2026-12-27', text: 'x' })).ok, false);
  });

  check('dayPatchは空欄だけ埋める', () => {
    const cur = { focus: { text: '自分の最重点', areaId: 'work' }, review: { score: 8, thanks: '既存' }, voiceNote: '' };
    const { patch, applied } = LP.museDayPatchApply(cur, {
      date: '2026-12-26',
      focus: { text: 'Museの案', areaId: 'health' },
      review: { score: 5, cause: '原因', thanks: '上書きしない' },
      voiceNote: 'メモ',
    });
    assert.equal('focus' in patch, false); // 入っている欄は触らない
    assert.equal(patch.review.score, 8);
    assert.equal(patch.review.cause, '原因');
    assert.equal(patch.review.thanks, '既存');
    assert.equal(patch.voiceNote, 'メモ');
    assert.ok(applied.includes('夜の振り返り'));
  });

  check('期限切れ判定（予定・ToDoの日付過ぎ、expiresAt）', () => {
    assert.equal(LP.museIsExpired({ kind: 'todo', payload: { date: '2026-12-25' } }, '2026-12-26'), true);
    assert.equal(LP.museIsExpired({ kind: 'todo', payload: { date: '2026-12-26' } }, '2026-12-26'), false);
    assert.equal(LP.museIsExpired({ kind: 'expense', payload: { date: '2026-12-20' } }, '2026-12-26'), false);
    assert.equal(LP.museIsExpired({ kind: 'learning', payload: { date: '2026-12-26' }, expiresAt: '2026-12-25T00:00:00.000Z' }, '2026-12-26', '2026-12-26T00:00:00.000Z'), true);
  });
}

// ---------- 取り込み ----------
await acheck('proposalは提案カードへ、confirmedは直接入る', async () => {
  const LP = loadMuse(makeLP());
  const r = LP.museImportRows([
    row('muse:a:1', 'todo', 'proposal', { date: '2026-12-27', priority: 'A1', text: '提案のToDo' }),
    row('muse:a:2', 'expense', 'confirmed', { date: '2026-12-26', amount: 1200, payee: 'コンビニ', category: '日用品', kind3: 'consume' }),
    row('muse:a:3', 'food', 'confirmed', { date: '2026-12-26', meal: 'noon', items: [{ name: 'そば', amount: '1杯', kcal: 400, groups: ['staple'] }] }),
    { id: 'muse:a:4', kind: 'todo', mode: 'proposal', payloadJson: '{壊れ' },
  ]);
  assert.equal(r.proposals, 1);
  assert.equal(r.imported.join(','), 'expense,food');
  assert.equal(r.errors, 1);
  assert.equal(LP.musePendingCount(), 1);
  assert.equal(LP.all('todos').length, 0); // 提案はまだToDoに入らない
  const exp = LP.all('expenses')[0];
  assert.equal(exp.source.kind, 'muse');
  assert.equal(exp.kind3Confirmed, false); // 区分は点線の推測
  assert.ok(r.results.some((x) => x.id === 'muse:a:2' && x.status === 'imported'));
  assert.ok(r.results.some((x) => x.id === 'muse:a:4' && x.status === 'error'));
  assert.ok(!r.results.some((x) => x.id === 'muse:a:1')); // 提案のackは決めたとき

  // ［入れる］
  const prop = LP.musePendingProposals()[0];
  const appId = await LP.museAcceptProposal(prop.id);
  assert.equal(LP.all('todos').length, 1);
  assert.equal(LP.all('todos')[0].id, appId);
  assert.equal(LP.all('todos')[0].source.externalId, 'muse:a:1');
  assert.equal(LP.musePendingCount(), 0);
});

await acheck('捨てた提案は復活せず、同じIDは二重に入らない', async () => {
  const LP = loadMuse(makeLP());
  const rows = [row('muse:b:1', 'todo', 'proposal', { date: '2026-12-27', text: '捨てる提案' })];
  LP.museImportRows(rows);
  LP.museImportRows(rows); // 同期のやり直し
  assert.equal(LP.musePendingCount(), 1);
  await LP.museRejectProposal(LP.musePendingProposals()[0].id);
  const r = LP.museImportRows(rows); // シートに残っていても戻らない
  assert.equal(LP.musePendingCount(), 0);
  assert.ok(r.results.some((x) => x.id === 'muse:b:1' && x.status === 'rejected'));

  const conf = [row('muse:b:2', 'learning', 'confirmed', { date: '2026-12-26', title: '学び' })];
  LP.museImportRows(conf);
  LP.museImportRows(conf);
  assert.equal(LP.all('learnings').length, 1);
});

await acheck('出費はウォレット等の既存記録と二重に数えない', async () => {
  const LP = loadMuse(makeLP());
  LP.add('expenses', { date: '2026-12-26', time: '12:05', amount: 1200, payee: 'セブンイレブン', category: '日用品', kind3: 'consume', kind3Confirmed: false, refs: {} }, { kind: 'applepay', externalId: 'wallet-1' });
  const r = LP.museImportRows([row('muse:c:1', 'expense', 'confirmed', { date: '2026-12-26', time: '12:06', amount: 1200, payee: 'セブンイレブン 渋谷', items: [{ name: 'おにぎり', amount: 150 }] })]);
  assert.equal(LP.all('expenses').length, 1); // 増えない
  assert.equal(LP.all('expenses')[0].refs.muse, 'muse:c:1'); // 印だけ付く
  assert.equal(LP.all('expenses')[0].items.length, 1);
  assert.ok(r.results.some((x) => x.status === 'imported'));
});

await acheck('同じToDo・食事の提案は出さない', async () => {
  const LP = loadMuse(makeLP());
  LP.add('todos', { date: '2026-12-27', priority: 'A1', text: '資料を送る', minutes: 0, done: false });
  LP.add('foods', { date: '2026-12-26', meal: 'noon', items: [{ name: 'そば' }], note: '' });
  const r = LP.museImportRows([
    row('muse:d:1', 'todo', 'proposal', { date: '2026-12-27', text: '資料 を送る！' }),
    row('muse:d:2', 'food', 'proposal', { date: '2026-12-26', meal: 'noon', items: [{ name: 'そば' }] }),
  ]);
  assert.equal(r.proposals, 0);
  assert.equal(r.results.filter((x) => x.status === 'rejected').length, 2);
});

await acheck('dayPatchの確定で空欄だけ埋まる／期限切れ一括破棄', async () => {
  const LP = loadMuse(makeLP());
  LP.upsert('days', '2026-12-26', { date: '2026-12-26', focus: { text: '自分の最重点' }, review: {} });
  LP.museImportRows([
    row('muse:e:1', 'dayPatch', 'proposal', { date: '2026-12-26', focus: { text: 'Museの案' }, review: { cause: '原因', thanks: '感謝' } }),
    row('muse:e:2', 'todo', 'proposal', { date: '2026-12-20', text: '過ぎたToDo' }),
  ]);
  assert.equal(LP.musePendingCount(), 2);
  const prop = LP.musePendingProposals().find((p) => p.kind === 'dayPatch');
  await LP.museAcceptProposal(prop.id);
  const day = LP.get('days', '2026-12-26');
  assert.equal(day.focus.text, '自分の最重点');
  assert.equal(day.review.cause, '原因');
  assert.equal(await LP.museRejectExpired(), 1);
  assert.equal(LP.musePendingCount(), 0);
});

await acheck('予定の重なり警告', async () => {
  const LP = loadMuse(makeLP());
  LP.add('blocks', { date: '2026-12-27', lane: 'plan', start: '10:00', end: '11:00', title: '営業会議' });
  const over = LP.museBlockOverlap({ date: '2026-12-27', lane: 'plan', start: '10:30', end: '11:30', title: '別件' });
  assert.equal(over.title, '営業会議');
  assert.equal(LP.museBlockOverlap({ date: '2026-12-27', lane: 'plan', start: '11:00', end: '12:00', title: '次' }), null);
});

await acheck('カレンダー同期：upsertで更新、deleteで消える、消した予定は復活しない', async () => {
  const LP = loadMuse(makeLP());
  const ev = { date: '2026-12-28', lane: 'plan', start: '11:00', end: '12:00', title: '情報セキュリティ会議', calendar: '仕事用', areaId: 'work' };
  LP.museImportRows([row('muse:cal:1', 'block', 'confirmed', ev)]);
  assert.equal(LP.all('blocks').length, 1);
  // 終了時刻と場所の変更が写る（同じID）
  LP.museImportRows([row('muse:cal:1', 'block', 'confirmed', { ...ev, end: '12:30', location: '会議室③' })]);
  assert.equal(LP.all('blocks').length, 1);
  assert.equal(LP.all('blocks')[0].end, '12:30');
  assert.equal(LP.all('blocks')[0].location, '会議室③');
  // アプリ側で消したら、同期で復活しない
  LP.remove('blocks', LP.all('blocks')[0].id);
  LP.museImportRows([row('muse:cal:1', 'block', 'confirmed', ev)]);
  assert.equal(LP.all('blocks').length, 0);
  // deleteで消える／知らないIDのdeleteは落ちない
  LP.museImportRows([row('muse:cal:2', 'block', 'confirmed', { ...ev, start: '13:00', end: '14:00', title: 'WEEKLY MTG' })]);
  assert.equal(LP.all('blocks').length, 1);
  const r = LP.museImportRows([
    row('muse:cal:2', 'block', 'confirmed', { op: 'delete' }),
    row('muse:cal:unknown', 'block', 'confirmed', { op: 'delete' }),
  ]);
  assert.equal(LP.all('blocks').length, 0);
  assert.equal(r.results.filter((x) => x.status === 'imported').length, 2);
});

await acheck('カレンダー同期：既存の取り込み分と重複せず引き継ぐ／confirmedの重複は飛ばす', async () => {
  const LP = loadMuse(makeLP());
  LP.add('blocks', { date: '2026-12-28', lane: 'plan', start: '11:00', end: '12:00', title: '情報セキュリティ会議', calendar: '仕事用' },
    { kind: 'ical', externalId: 'ical:2026-12-28|11:00|情報セキュリティ会議' });
  LP.add('todos', { date: '2026-12-27', priority: 'A1', text: '資料を送る', minutes: 0, done: false });
  LP.museImportRows([
    row('muse:cal:1', 'block', 'confirmed', { date: '2026-12-28', start: '11:00', end: '12:00', title: '情報セキュリティ会議', calendar: '仕事用', location: '会議室③' }),
    row('muse:t:dup', 'todo', 'confirmed', { date: '2026-12-27', text: '資料を送る' }),
  ]);
  assert.equal(LP.all('blocks').length, 1);
  assert.equal(LP.all('blocks')[0].location, '会議室③');
  assert.equal(LP.all('todos').length, 1);
  // 引き継いだ予定はdeleteで消える
  LP.museImportRows([row('muse:cal:1', 'block', 'confirmed', { op: 'delete' })]);
  assert.equal(LP.all('blocks').length, 0);
});

await acheck('終日予定は置き換わる（dayPatchのicalAllDay）', async () => {
  const LP = loadMuse(makeLP());
  LP.upsert('days', '2026-12-31', { date: '2026-12-31', focus: { text: '自分の最重点' }, icalAllDay: ['古い終日'] });
  LP.museImportRows([row('muse:cal:allday:2026-12-31', 'dayPatch', 'confirmed', { date: '2026-12-31', icalAllDay: ['大晦日'] })]);
  const day = LP.get('days', '2026-12-31');
  assert.equal(day.icalAllDay.join(','), '大晦日');
  assert.equal(day.focus.text, '自分の最重点');
  LP.museImportRows([row('muse:cal:allday:2026-12-31', 'dayPatch', 'confirmed', { date: '2026-12-31', icalAllDay: [] })]);
  assert.equal(LP.get('days', '2026-12-31').icalAllDay.length, 0);
});


await acheck('歩数連携：healthの保存と上書き（運動の欄と同じ形）', async () => {
  const LP = loadMuse(makeLP());
  LP.setSetting('body', { weight: 78 });
  LP.museImportRows([row('muse:health:steps:2026-12-26', 'health', 'confirmed', { date: '2026-12-26', metric: 'steps', value: 1514 })]);
  assert.equal(LP.get('health', '2026-12-26:steps').value, 1514);
  assert.equal(LP.get('health', '2026-12-26:steps').kg, 78);
  // 同じIDで確定値に上書きされる
  LP.museImportRows([row('muse:health:steps:2026-12-26', 'health', 'confirmed', { date: '2026-12-26', metric: 'steps', value: 8297 })]);
  assert.equal(LP.get('health', '2026-12-26:steps').value, 8297);
  // ランニング・筋トレ・体重も同じ管で入る
  LP.museImportRows([
    row('muse:health:run:2026-12-26', 'health', 'confirmed', { date: '2026-12-26', metric: 'run', value: 30, km: 5.02 }),
    row('muse:health:strength:2026-12-26', 'health', 'confirmed', { date: '2026-12-26', metric: 'strength', value: 30, level: 'mid' }),
    row('muse:health:weight:2026-12-26', 'health', 'confirmed', { date: '2026-12-26', metric: 'weight', value: 78.24 }),
  ]);
  assert.equal(LP.get('health', '2026-12-26:run').km, 5.02);
  assert.equal(LP.get('health', '2026-12-26:strength').level, 'mid');
  assert.equal(LP.get('health', '2026-12-26:weight').value, 78.2);
  // 範囲外・未知metricはエラー（落ちない）
  const bad = LP.museImportRows([
    row('muse:health:steps:bad', 'health', 'confirmed', { date: '2026-12-26', metric: 'steps', value: 999999 }),
    row('muse:health:hr:1', 'health', 'confirmed', { date: '2026-12-26', metric: 'heartRate', value: 60 }),
  ]);
  assert.equal(bad.errors, 2);
});


console.log(`\n${passed}件すべて成功`);
