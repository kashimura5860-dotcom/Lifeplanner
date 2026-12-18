/**
 * 人生経営アプリ「お金の受け箱」
 * iPhoneのショートカットから決済を受け取り（doPost）、アプリに渡す（doGet）。
 * 使い方は docs/money-setup.md を参照。
 */
const TOKEN = 'ここを自分だけの合言葉に変える'; // アプリの「設定 → 受け箱 → 合言葉」と同じにする
const SHEET_NAME = '受け箱';
const HEADER = ['id', 'at', 'amount', 'merchant', 'card', 'note', 'source'];

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADER);
    sh.getRange('C:C').setNumberFormat('@'); // 金額は文字のまま残す
  }
  return sh;
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ショートカットから1件受け取る
function doPost(e) {
  let b = {};
  try { b = JSON.parse(e.postData.contents); } catch (err) { b = e.parameter || {}; }
  if (b.token !== TOKEN) return out_({ ok: false, error: 'token' });
  const id = Utilities.getUuid();
  const at = new Date().toISOString();
  sheet_().appendRow([id, at, String(b.amount || ''), String(b.merchant || ''), String(b.card || ''), String(b.note || ''), String(b.source || 'applepay')]);
  return out_({ ok: true, id: id });
}

// アプリが新しい分を取りに来る（since より後のもの）
function doGet(e) {
  const p = e.parameter || {};
  if (p.token !== TOKEN) return out_({ ok: false, error: 'token' });
  const since = p.since || '';
  const v = sheet_().getDataRange().getValues();
  const rows = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    const at = r[1] instanceof Date ? r[1].toISOString() : String(r[1]);
    if (at > since) rows.push({ id: String(r[0]), at: at, amount: String(r[2]), merchant: String(r[3]), card: String(r[4]), note: String(r[5]), source: String(r[6] || 'applepay') });
  }
  return out_({ ok: true, rows: rows });
}

// 動作確認用：Apps Scriptの画面でこの関数を実行すると、テストの1件が入る
function testAdd() {
  sheet_().appendRow([Utilities.getUuid(), new Date().toISOString(), '¥100', 'テスト決済', 'テスト', '', 'applepay']);
}
