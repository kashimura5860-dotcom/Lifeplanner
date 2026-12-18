/* アプリの決まりごと（7分野、習慣の定型、日付の数え方）。個人の中身はここに書かない */
(function () {
  const LP = (window.LP = window.LP || {});

  // 7分野と5つの基本的欲求の対応
  LP.AREAS = [
    { id: 'health', name: '健康・体力', need: '生存' },
    { id: 'relation', name: '人間関係', need: '愛と所属' },
    { id: 'family', name: '家族・家庭', need: '愛と所属' },
    { id: 'work', name: '仕事・職業', need: '力' },
    { id: 'growth', name: '能力開発', need: '力' },
    { id: 'wealth', name: '経済・蓄財', need: '自由' },
    { id: 'hobby', name: '趣味・教養', need: '楽しみ' },
  ];
  LP.area = (id) => LP.AREAS.find((a) => a.id === id);

  LP.HORIZONS = [
    { id: 'short', name: '短期', span: '1年' },
    { id: 'mid', name: '中期', span: '1〜5年' },
    { id: 'long', name: '長期', span: '5年以上' },
  ];

  // 理念・ビジョンの項目（年版ごとに1件ずつ）
  LP.PRINCIPLE_KINDS = [
    { id: 'motto', name: '一言', rows: 1 },
    { id: 'purpose', name: '人生の目的', rows: 3 },
    { id: 'vision', name: '人生のビジョン', rows: 3 },
    { id: 'declaration', name: '自己宣言文', rows: 6 },
    { id: 'value_gratitude', name: '理念：感謝', rows: 2 },
    { id: 'value_sunao', name: '理念：素直', rows: 2 },
    { id: 'value_seijitsu', name: '理念：誠実', rows: 2 },
    { id: 'value_ai', name: '理念：愛', rows: 2 },
  ];

  // 夜の振り返り「心」：理念4つ（松下式の自己観照）
  LP.HEART = [
    { id: 'gratitude', name: '感謝', q: '感謝を忘れた場面はなかったか' },
    { id: 'sunao', name: '素直', q: '素直な心で人や物事に接したか' },
    { id: 'seijitsu', name: '誠実', q: '小さなことにも真摯だったか' },
    { id: 'ai', name: '愛', q: '自分と隣人を大切にできたか' },
  ];

  // 黄金の習慣チェック：手帳の定型12項目
  LP.STANDARD_HABITS = [
    ['早起き', 'health'],
    ['成功イメージ瞑想 10分', 'growth'],
    ['朝に目標と予定を確認', 'work'],
    ['栄養バランス', 'health'],
    ['適度な運動', 'health'],
    ['家族との会話', 'family'],
    ['パワーパートナーに貢献', 'relation'],
    ['最優先テーマに沿う', 'work'],
    ['能力開発', 'growth'],
    ['楽しみ', 'hobby'],
    ['ベストを尽くす', 'work'],
    ['振り返り', 'growth'],
  ];

  LP.MARKS = ['', '○', '△', '×']; // 0=未記入 1=○ 2=△ 3=×
  LP.PRIORITIES = ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5', 'C1', 'C2', 'C3'];

  // ---------- 日付 ----------
  const pad = (n) => String(n).padStart(2, '0');
  LP.ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  LP.parseYmd = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  LP.addDays = (s, n) => {
    const d = LP.parseYmd(s);
    d.setDate(d.getDate() + n);
    return LP.ymd(d);
  };
  LP.today = () => LP.ymd(new Date());
  LP.WD = '日月火水木金土';
  /** 週のID＝その週の初日の日付（週の始まりは設定で変えられる。0=日曜 1=月曜） */
  LP.weekKey = (s, weekStart) => {
    const d = LP.parseYmd(s);
    const back = (d.getDay() - weekStart + 7) % 7;
    d.setDate(d.getDate() - back);
    return LP.ymd(d);
  };
  LP.monthKey = (s) => s.slice(0, 7);
  LP.yearKey = (s) => s.slice(0, 4);

  LP.toMin = (hhmm) => {
    if (!hhmm) return 0;
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + (m || 0);
  };
  LP.toHHMM = (min) => {
    min = Math.max(0, Math.min(24 * 60, Math.round(min)));
    return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
  };
  LP.fmtDur = (min) => {
    const h = Math.floor(min / 60), m = min % 60;
    return h ? (m ? `${h}時間${m}分` : `${h}時間`) : `${m}分`;
  };
})();
