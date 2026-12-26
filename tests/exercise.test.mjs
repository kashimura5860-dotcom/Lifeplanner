/* 運動の消費カロリーと○△×のテスト。実行: node tests/exercise.test.mjs */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const settings = {}, health = new Map();
const LP = {
  acts: {},
  setting: (k) => settings[k],
  get: (s, id) => health.get(id) || null,
};
const ctx = { LP, document: { addEventListener() {} } };
ctx.window = ctx;
vm.runInNewContext(readFileSync(new URL('../exercise.js', import.meta.url), 'utf8'), ctx);
const burn = (o) => JSON.parse(JSON.stringify(LP.exerciseBurn({ kg: 60, ...o })));

// 6000歩＝60分×3メッツ → (3−1)×60kg×1時間
assert.deepEqual(burn({ steps: 6000 }), { walk: 120, run: 0, strength: 0, total: 120 });
// 筋トレは強度で変わる
assert.equal(burn({ stMin: 60, stLevel: 'light' }).strength, 150);
assert.equal(burn({ stMin: 60, stLevel: 'mid' }).strength, 240);
assert.equal(burn({ stMin: 60, stLevel: 'hard' }).strength, 300);
// ランニング中の歩数は、歩いた分から引く
assert.equal(burn({ steps: 4800, runMin: 30, runKm: 5 }).walk, 0);
assert.equal(burn({ steps: 6000, runMin: 30, runKm: 5 }).walk, 24);
// 片方だけでも計算する。時間だけ＝7.5メッツ、距離だけ＝時速8km
assert.equal(burn({ runMin: 60 }).run, 390);
assert.equal(burn({ runKm: 8 }).run, burn({ runKm: 8, runMin: 60 }).run);
// 速いほどメッツは下がらない。表の外でも値が出る
for (let v = 0, p = 0; v <= 30; v += 0.1) { const m = LP.runMet(v); assert.ok(m >= p && m <= 18.5); p = m; }
assert.equal(LP.exerciseBurn({ steps: 6000 }), null); // 体重なし

// 基準：8000歩を歩いた分が○、その半分が△
const G = LP.exerciseGoal(60);
assert.deepEqual([G.ok, G.mid, G.auto], [160, 80, true]);
assert.deepEqual([160, 159, 80, 79, 0].map((k) => LP.exerciseMark(k, G)), [1, 2, 2, 3, 3]);
// どの体重でも、8000歩ちょうどで○、4000歩ちょうどで△
for (let kg = 40; kg <= 120; kg++) {
  const m = (steps) => LP.exerciseMark(LP.exerciseBurn({ steps, kg }).total, LP.exerciseGoal(kg));
  assert.deepEqual([m(8000), m(4000)], [1, 2], `${kg}kg`);
}

// 記録なし＝未記入、0歩＝×、体重がなければ評価しない
assert.equal(LP.exerciseGrade('2027-01-04'), 0);
health.set('2027-01-04:steps', { value: 0, kg: 60 });
assert.equal(LP.exerciseGrade('2027-01-04'), 3);
health.set('2027-01-05:steps', { value: 9000, kg: null });
assert.equal(LP.exerciseGrade('2027-01-05'), 0);
settings.body = { weight: 60 };
assert.equal(LP.exerciseGrade('2027-01-05'), 1);
settings.exerciseTarget = { ok: 500, mid: 100 };
assert.equal(LP.exerciseGrade('2027-01-05'), 2);

// 1日の総消費＝基礎代謝×1.4＋運動。選んだ活動量には左右されず、体の数値が足りなければ出さない
LP.energyPlan = ({ height, weight, activity }) => (height && weight ? { bmr: 1500, burn: Math.round(1500 * activity) } : null);
assert.equal(LP.totalBurn('2027-01-05'), null);
settings.body = { weight: 60, height: 170, age: 30, sex: 'male', activity: 2 };
const T = LP.totalBurn('2027-01-05');
assert.deepEqual([T.bmr, T.life, T.exercise, T.total, T.noSteps], [1500, 600, 180, 2280, false]);
assert.deepEqual([LP.totalBurn('2027-01-06').total, LP.totalBurn('2027-01-06').noSteps], [2100, true]);
console.log('OK');
