/* データ層：端末内保存（IndexedDB、使えなければ localStorage）＋バックアップ
 * 画面はこのファイルの関数だけを通してデータを読み書きする。
 * iPhoneアプリ化やサーバー同期のときは、このファイルだけを差し替えればよい作りにしている。
 */
(function () {
  const LP = (window.LP = window.LP || {});

  LP.SCHEMA_VERSION = 6; // 2: reviews 3: assets 4: lists 5: foods 6: proposals
  LP.DB_NAME = 'lifeplanner';

  // データの種類（ストア）。docs/data-model.md に各項目の説明あり
  LP.STORES = [
    'settings',   // 設定（週の始まりなど）
    'principles', // 理念・目的・ビジョン・自己宣言文（年版つき）
    'goals',      // 7分野×長期・中期・短期の目標（年版つき）
    'plans',      // 年・月・週の計画（最重点・テーマ・予定）
    'days',       // 日の記録（最重点、夜の振り返り4項目、音声日報）
    'todos',      // ToDo（A1・B2…の優先順位）
    'blocks',     // タイムライン（予定と結果）
    'habits',     // 習慣の定義（黄金の習慣）
    'habitLogs',  // 習慣の○△×
    'expenses',   // 出費（投資・消費・浪費）※フェーズ3で画面を作る
    'health',     // 健康の数値（歩数・ランニング・筋トレ。id = 日付:種類。体重・睡眠はフェーズ2）
    'foods',      // 食べたもの（カロリーと栄養の概算）
    'learnings',  // 学びメモ
    'assets',     // 資産の記録（月ごと。id = YYYY-MM）
    'reviews',    // 週・月の振り返り（id = week:週の初日 / month:YYYY-MM）
    'lists',      // ビジョンの一覧（100年史・家族・やりたいこと・長所・勝利・マンダラ）
    'proposals',  // Museからの提案（確定・破棄の印も残し、二重に取り込まない）
  ];

  const mem = {};
  LP.STORES.forEach((s) => (mem[s] = new Map()));
  let backend = 'memory';
  let idb = null;

  // ---------- 共通 ----------
  LP.uid = () =>
    (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  const now = () => new Date().toISOString();

  /** すべての記録が持つ共通の形。source は外部連携のための「取込元」と「元データのID」 */
  LP.newRecord = (fields, source) => ({
    id: LP.uid(),
    createdAt: now(),
    updatedAt: now(),
    source: Object.assign({ kind: 'manual', externalId: null }, source || {}),
    deleted: false,
    ...fields,
  });

  // ---------- 保存先 ----------
  function openIDB() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('no indexedDB'));
      const req = indexedDB.open(LP.DB_NAME, LP.SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        LP.STORES.forEach((s) => {
          if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
        });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function idbAll(store) {
    return new Promise((resolve, reject) => {
      const r = idb.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }

  const LS_KEY = 'lifeplanner-data-v1';
  let lsTimer = null;
  function lsFlush() {
    const out = {};
    LP.STORES.forEach((s) => (out[s] = [...mem[s].values()]));
    try { localStorage.setItem(LS_KEY, JSON.stringify(out)); } catch (e) { console.warn(e); }
  }

  function persist(store, rec) {
    if (backend === 'idb') {
      try { idb.transaction(store, 'readwrite').objectStore(store).put(rec); } catch (e) { console.warn(e); }
    } else if (backend === 'local') {
      clearTimeout(lsTimer);
      lsTimer = setTimeout(lsFlush, 200);
    }
  }

  LP.init = async function () {
    try {
      idb = await openIDB();
      for (const s of LP.STORES) (await idbAll(s)).forEach((r) => mem[s].set(r.id, r));
      backend = 'idb';
    } catch (e) {
      try {
        const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
        LP.STORES.forEach((s) => (raw[s] || []).forEach((r) => mem[s].set(r.id, r)));
        backend = 'local';
      } catch (e2) {
        backend = 'memory';
      }
    }
    // ブラウザが勝手にデータを消さないように頼む（iPhoneのホーム画面アプリでは基本的に保持される）
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) {}
    return backend;
  };
  LP.backend = () => backend;

  // ---------- 読み書き ----------
  LP.get = (store, id) => {
    const r = mem[store].get(id);
    return r && !r.deleted ? r : null;
  };
  LP.all = (store, pred) => [...mem[store].values()].filter((r) => !r.deleted && (!pred || pred(r)));

  LP.put = (store, rec) => {
    rec.updatedAt = now();
    mem[store].set(rec.id, rec);
    persist(store, rec);
    return rec;
  };
  LP.add = (store, fields, source) => LP.put(store, LP.newRecord(fields, source));
  LP.update = (store, id, patch) => {
    const r = mem[store].get(id);
    if (!r) return null;
    return LP.put(store, Object.assign(r, patch));
  };
  /** 削除は印を付けるだけ（同期や取り込みのやり直しで復活させないため） */
  LP.remove = (store, id) => LP.update(store, id, { deleted: true });

  /** id を決めて1件だけ持つ記録（日の記録、習慣の○△×、設定）用 */
  LP.upsert = (store, id, patch, base) => {
    const r = mem[store].get(id);
    if (r) return LP.update(store, id, Object.assign(patch, { deleted: false }));
    return LP.put(store, Object.assign(LP.newRecord(base || {}), { id }, patch));
  };

  // ---------- 設定 ----------
  const DEFAULTS = { weekStart: 1, dayStartHour: 5, dayEndHour: 24, edition: '2027', birthYear: 1988 };
  LP.setting = (k) => {
    const r = LP.get('settings', k);
    return r ? r.value : DEFAULTS[k];
  };
  LP.setSetting = (k, v) => LP.upsert('settings', k, { value: v });

  // ---------- バックアップ ----------
  const SECRET_SETTINGS = ['claudeKey']; // お金のかかるキーなので、ファイルに書き出さない
  LP.exportAll = () => {
    const data = {};
    LP.STORES.forEach((s) => (data[s] = [...mem[s].values()]));
    data.settings = data.settings.filter((r) => !SECRET_SETTINGS.includes(r.id));
    return { app: 'lifeplanner', schemaVersion: LP.SCHEMA_VERSION, exportedAt: now(), data };
  };

  /** 取り込み：同じidは新しい方を残す。件数を返す */
  LP.importAll = (json) => {
    if (!json || json.app !== 'lifeplanner' || !json.data) throw new Error('このアプリのバックアップファイルではありません');
    let n = 0;
    LP.STORES.forEach((s) => {
      (json.data[s] || []).forEach((r) => {
        if (!r || !r.id) return;
        const cur = mem[s].get(r.id);
        if (cur && cur.updatedAt && r.updatedAt && cur.updatedAt > r.updatedAt) return;
        mem[s].set(r.id, r);
        persist(s, r);
        n++;
      });
    });
    return n;
  };

  /** 取込元の元データIDで探す（削除済みも含む＝消したものを再取込しない） */
  LP.findBySource = (store, kind, externalId) =>
    [...mem[store].values()].find((r) => r.source && r.source.externalId === externalId && (!kind || r.source.kind === kind)) || null;

  LP.counts = () => Object.fromEntries(LP.STORES.map((s) => [s, LP.all(s).length]));

  LP.wipe = async () => {
    LP.STORES.forEach((s) => mem[s].clear());
    if (backend === 'idb') {
      for (const s of LP.STORES) idb.transaction(s, 'readwrite').objectStore(s).clear();
    } else if (backend === 'local') lsFlush();
  };
})();
