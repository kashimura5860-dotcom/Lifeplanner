/* Appleカレンダーの予定を取り込む（iPhoneのショートカット → クリップボード → アプリで貼り付け）
 * Webアプリはカレンダーを直接読めないため、ショートカットが予定を1行1件の文字にしてコピーし、アプリがそれを読む。
 * 1行の形：開始|終了|カレンダー名|タイトル（日時は 2026-12-24 09:00 / 2026/12/24 9:00 / 2026年12月24日 9:00 などを受け付ける）
 * 手順：docs/apple-calendar-setup.md */
(function () {
  const LP = (window.LP = window.LP || {});
  const pad = (n) => String(n).padStart(2, '0');

  // 日時の文字 → {date:'YYYY-MM-DD', min:分}（時刻なしは min=null）
  function parseDT(s) {
    s = String(s || '').normalize('NFKC').trim();
    const m = s.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:\s*\([^)]*\))?(?:[\sT,]*(午前|午後|AM|PM)?\s*(\d{1,2})\s*[:時]\s*(\d{2})?\s*(AM|PM)?)?/i);
    if (!m) return null;
    const date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    if (m[5] == null) return { date, min: null };
    let h = +m[5];
    const ap = (m[4] || m[7] || '').toUpperCase();
    if ((ap === '午後' || ap === 'PM') && h < 12) h += 12;
    if ((ap === '午前' || ap === 'AM') && h === 12) h = 0;
    return { date, min: h * 60 + (+m[6] || 0) };
  }

  /** 貼り付けた文字 → 日ごとの予定 */
  LP.icalParse = (text) => {
    const timed = [], allDay = [], bad = [];
    String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((line) => {
      const parts = line.split('|').map((x) => x.trim());
      if (parts.length < 3) return bad.push(line);
      const s = parseDT(parts[0]), e = parseDT(parts[1]);
      if (!s || !e) return bad.push(line);
      const calendar = parts.length >= 4 ? parts[2] : '';
      const title = (parts.length >= 4 ? parts.slice(3) : parts.slice(2)).join('|') || '（無題）';
      const sMin = s.min ?? 0, eMin = e.min ?? 0;
      // 終日：時刻なし、または 0:00 始まりで 23:59 以降・翌日以降まで
      const isAll = s.min == null || (sMin === 0 && (e.date > s.date ? eMin === 0 || e.date > LP.addDays(s.date, 1) || eMin >= 23 * 60 + 59 : eMin >= 23 * 60 + 59));
      if (isAll) {
        let last = e.min == null || eMin === 0 ? (e.date > s.date ? LP.addDays(e.date, -1) : s.date) : e.date;
        if (last < s.date) last = s.date;
        for (let d = s.date, i = 0; d <= last && i < 62; d = LP.addDays(d, 1), i++) allDay.push({ date: d, title, calendar });
        return;
      }
      // 日をまたぐ予定は日ごとに分ける
      for (let d = s.date, i = 0; d <= e.date && i < 31; d = LP.addDays(d, 1), i++) {
        const a = d === s.date ? sMin : 0;
        const b = d === e.date ? eMin : 24 * 60;
        if (b > a) timed.push({ date: d, start: LP.toHHMM(a), end: LP.toHHMM(b), title, calendar });
      }
    });
    const dates = [...timed, ...allDay].map((x) => x.date).sort();
    return { timed, allDay, bad, from: dates[0] || null, to: dates[dates.length - 1] || null };
  };

  /** 取り込み：範囲内の日は、カレンダー側をそのまま写す（消えた予定は消す、アプリで消した予定は戻さない） */
  LP.icalImport = (text) => {
    const P = LP.icalParse(text);
    if (!P.from) return Object.assign(P, { added: 0, updated: 0, removed: 0 });
    let added = 0, updated = 0, removed = 0;
    const seen = new Set();
    P.timed.forEach((ev) => {
      const xid = `ical:${ev.date}|${ev.start}|${ev.title}`;
      if (seen.has(xid)) return;
      seen.add(xid);
      const b = LP.findBySource('blocks', 'ical', xid);
      if (b && b.deleted) return;
      const f = { date: ev.date, lane: 'plan', title: ev.title, start: ev.start, end: ev.end, calendar: ev.calendar };
      if (!b) { LP.add('blocks', f, { kind: 'ical', externalId: xid }); added++; }
      else if (b.end !== ev.end || b.calendar !== ev.calendar) { LP.update('blocks', b.id, f); updated++; }
    });
    LP.all('blocks', (b) => b.source.kind === 'ical' && b.date >= P.from && b.date <= P.to && !seen.has(b.source.externalId)).forEach((b) => { LP.remove('blocks', b.id); removed++; });
    // 終日の予定は日の記録に名前だけ持つ
    for (let d = P.from; d <= P.to; d = LP.addDays(d, 1)) {
      const list = [...new Set(P.allDay.filter((x) => x.date === d).map((x) => x.title))];
      const cur = LP.get('days', d);
      if (list.length || (cur && (cur.icalAllDay || []).length)) LP.upsert('days', d, { date: d, icalAllDay: list });
    }
    LP.setSetting('icalImportedAt', new Date().toISOString());
    return Object.assign(P, { added, updated, removed });
  };
})();
