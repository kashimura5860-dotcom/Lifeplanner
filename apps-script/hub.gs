/**
 * 人生経営アプリの「連携ハブ」（Googleスプレッドシートに付けるApps Script）
 *  - 受け箱：iPhoneのショートカットからウォレット決済を受け取る
 *  - Zaim：家計簿の記録を読み出す
 *  - Googleカレンダー：予定を読み書きする
 *  - お金の集計：アプリから届いた合計をシートに書く（資産計画のClaudeが読む）
 * アプリとショートカットは、このウェブアプリのURLと合言葉（TOKEN）で話す。
 * 設定手順は docs/money-setup.md と docs/calendar-setup.md。
 */
const TOKEN = 'ここを自分だけの合言葉に変える'; // アプリの「設定 → 連携ハブ → 合言葉」と同じにする
const SHEET_NAME = '受け箱';
const MONEY_SHEET_NAME = 'お金の集計';
const HEADER = ['id', 'at', 'amount', 'merchant', 'card', 'note', 'source'];
// 読み書きするカレンダー。空なら「メインのカレンダー」。複数読むならIDを並べる（書き込みは先頭）
const CALENDAR_IDS = [];

// ---------------- 入口 ----------------
function doGet(e) {
  const p = e.parameter || {};
  if (p.token !== TOKEN) return out_({ ok: false, error: 'token' });
  try {
    if (p.action === 'events') return out_({ ok: true, events: listEvents_(p.start, p.end) });
    if (p.action === 'zaim') return out_({ ok: true, rows: zaimMoney_(p.start, p.end) });
    if (p.action === 'ping') return out_({ ok: true, money: true, zaim: zaimReady_(), calendar: calendars_().map((c) => c.getName()) });
    return out_({ ok: true, rows: inboxRows_(p.since || '') });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  let b = {};
  try { b = JSON.parse(e.postData.contents); } catch (err) { b = e.parameter || {}; }
  if (b.token !== TOKEN) return out_({ ok: false, error: 'token' });
  try {
    if (b.action === 'addEvent') return out_({ ok: true, id: addEvent_(b) });
    if (b.action === 'updateEvent') return out_({ ok: true, id: updateEvent_(b) });
    if (b.action === 'deleteEvent') { deleteEvent_(b.id); return out_({ ok: true }); }
    if (b.action === 'saveMoney') return out_({ ok: true, count: saveMoney_(b.rows) });
    if (b.action) throw new Error('この操作には対応していません：' + b.action);
    // action なし＝ショートカットからの決済
    const id = Utilities.getUuid();
    sheet_().appendRow([id, new Date().toISOString(), String(b.amount || ''), String(b.merchant || ''), String(b.card || ''), String(b.note || ''), String(b.source || 'applepay')]);
    return out_({ ok: true, id: id });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------- 受け箱 ----------------
function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
    sh.appendRow(HEADER);
    sh.getRange('C:C').setNumberFormat('@');
  }
  return sh;
}

function inboxRows_(since) {
  const v = sheet_().getDataRange().getValues();
  const rows = [];
  for (let i = 1; i < v.length; i++) {
    const r = v[i];
    const at = r[1] instanceof Date ? r[1].toISOString() : String(r[1]);
    if (at > since) rows.push({ id: String(r[0]), at: at, amount: String(r[2]), merchant: String(r[3]), card: String(r[4]), note: String(r[5]), source: String(r[6] || 'applepay') });
  }
  return rows;
}

function testAdd() {
  sheet_().appendRow([Utilities.getUuid(), new Date().toISOString(), '¥100', 'テスト決済', 'テスト', '', 'applepay']);
}

// ---------------- お金の集計 ----------------
// rows は [種類, 期間, 項目, 値] の並び。毎回まるごと書き直す。読み出しの入口は作らない（シートを直接見る）
function saveMoney_(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('集計が空です');
  const values = rows.map((r) => [String(r[0]), String(r[1]), String(r[2]), Number(r[3]) || 0]);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(MONEY_SHEET_NAME) || ss.insertSheet(MONEY_SHEET_NAME);
    sh.clearContents();
    sh.getRange('A:C').setNumberFormat('@'); // 「2027-01」が日付に変わらないように
    sh.getRange(1, 1, 1, 6).setValues([['種類', '期間', '項目', '値（円・件）', '更新日時', new Date().toISOString()]]);
    sh.getRange(2, 1, values.length, 4).setValues(values);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return values.length;
}

// ---------------- Googleカレンダー ----------------
function calendars_() {
  if (!CALENDAR_IDS.length) return [CalendarApp.getDefaultCalendar()];
  return CALENDAR_IDS.map((id) => CalendarApp.getCalendarById(id)).filter(Boolean);
}

// start, end は YYYY-MM-DD（end を含む）
function listEvents_(start, end) {
  const s = new Date(start + 'T00:00:00'), e = new Date((end || start) + 'T00:00:00');
  e.setDate(e.getDate() + 1);
  const out = [];
  calendars_().forEach((cal) => {
    cal.getEvents(s, e).forEach((ev) => {
      out.push({
        id: ev.getId() + '@' + ev.getStartTime().getTime(), // 繰り返しの予定も1回ずつ区別する
        eventId: ev.getId(), calendar: cal.getName(), title: ev.getTitle(), location: ev.getLocation(),
        allDay: ev.isAllDayEvent(), start: ev.getStartTime().toISOString(), end: ev.getEndTime().toISOString(),
        updated: ev.getLastUpdated().toISOString(),
      });
    });
  });
  return out;
}

function findEvent_(id) {
  const eventId = String(id).split('@')[0];
  for (const cal of calendars_()) {
    const ev = cal.getEventById(eventId);
    if (ev) return ev;
  }
  return null;
}

function addEvent_(b) {
  const ev = calendars_()[0].createEvent(b.title || '（無題）', new Date(b.start), new Date(b.end), { description: '人生経営アプリから' });
  return ev.getId() + '@' + ev.getStartTime().getTime();
}

function updateEvent_(b) {
  const ev = findEvent_(b.id);
  if (!ev) throw new Error('予定が見つかりません');
  if (b.title) ev.setTitle(b.title);
  if (b.start && b.end && !ev.isRecurringEvent()) ev.setTime(new Date(b.start), new Date(b.end));
  return ev.getId() + '@' + ev.getStartTime().getTime();
}

function deleteEvent_(id) {
  const ev = findEvent_(id);
  if (ev && !ev.isRecurringEvent()) ev.deleteEvent();
}

// ---------------- Zaim ----------------
// 事前に：ライブラリ OAuth1 を追加し、スクリプト プロパティに ZAIM_KEY と ZAIM_SECRET を入れる（docs/money-setup.md）
function zaimService_() {
  const p = PropertiesService.getScriptProperties();
  return OAuth1.createService('zaim')
    .setRequestTokenUrl('https://api.zaim.net/v2/auth/request')
    .setAuthorizationUrl('https://auth.zaim.net/users/auth')
    .setAccessTokenUrl('https://api.zaim.net/v2/auth/access')
    .setConsumerKey(p.getProperty('ZAIM_KEY'))
    .setConsumerSecret(p.getProperty('ZAIM_SECRET'))
    .setCallbackFunction('zaimCallback')
    .setPropertyStore(PropertiesService.getScriptProperties());
}

function zaimReady_() {
  try { return typeof OAuth1 !== 'undefined' && zaimService_().hasAccess(); } catch (e) { return false; }
}

// Apps Scriptの画面でこれを実行し、ログに出たURLを開いて「許可」する
function zaimAuthorize() {
  const s = zaimService_();
  if (s.hasAccess()) { Logger.log('Zaimとはもうつながっています'); return; }
  Logger.log('このURLを開いてZaimで許可してください：\n' + s.authorize());
}

function zaimCallback(request) {
  const ok = zaimService_().handleCallback(request);
  return HtmlService.createHtmlOutput(ok ? 'Zaimとつながりました。このタブを閉じてください。' : '許可されませんでした。');
}

function zaimReset() { zaimService_().reset(); }

// 支出（payment）を期間で取り出す。start, end は YYYY-MM-DD
function zaimMoney_(start, end) {
  if (!zaimReady_()) throw new Error('Zaimとまだつながっていません');
  const s = zaimService_();
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const url = 'https://api.zaim.net/v2/home/money?mapping=1&mode=payment&limit=100&page=' + page +
      '&start_date=' + encodeURIComponent(start) + '&end_date=' + encodeURIComponent(end || start);
    const res = JSON.parse(s.fetch(url).getContentText());
    const list = res.money || [];
    list.forEach((m) => {
      if (m.active === -1) return; // 削除済み
      rows.push({ id: String(m.id), date: String(m.date).slice(0, 10), amount: m.amount, place: m.place || '', name: m.name || '', comment: m.comment || '', categoryId: m.category_id, accountId: m.from_account_id });
    });
    if (list.length < 100) break;
  }
  return rows;
}

// 動作確認用：今日の予定をログに出す（初回はカレンダーの許可を求められる）
function calendarTest() {
  const d = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  Logger.log(JSON.stringify(listEvents_(d, d), null, 1));
}
