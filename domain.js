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
    { id: 'reasons', name: '成功すべき理由', rows: 4 },
    { id: 'life', name: '望む生活', rows: 2 },
    { id: 'job', name: '望む仕事', rows: 2 },
    { id: 'contract', name: '自分自身との契約書「私の目標」', rows: 3 },
  ];

  // ビジョン画面の一覧（store lists の kind）
  LP.LIST_KINDS = {
    history: { name: '自分100年史', unit: '件' },
    family: { name: '家族', unit: '人' },
    wish: { name: 'やりたいこと100', unit: '件' },
    strength: { name: '長所カード', unit: '枚' },
    win: { name: '勝利リスト', unit: '件' },
    mandala: { name: '思考拡張シート', unit: '' },
  };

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

  // 食事バランス：手帳の4群×朝昼夜
  LP.FOOD_GROUPS = [
    { id: 'staple', name: '主食' },
    { id: 'veg', name: '野菜' },
    { id: 'protein', name: '肉魚乳' },
    { id: 'fruit', name: '果物' },
  ];
  LP.MEALS = [
    { id: 'am', name: '朝' },
    { id: 'noon', name: '昼' },
    { id: 'pm', name: '夜' },
  ];
  // セルフカウンセリング4問（選択理論）
  LP.COUNSEL = [
    { id: 'want', q: '自分は何を求めているのか？' },
    { id: 'doing', q: 'そのために今、何をしているのか？' },
    { id: 'effective', q: 'それは効果的か？' },
    { id: 'better', q: 'もっと良い方法はないか？考えて、実行してみよう' },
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

  // ---------- 年齢 ----------
  // 生年月日（設定 birthDate）は端末内だけに持つ。未設定なら旧設定の birthYear を使う
  const birthYearOf = () => {
    const bd = LP.setting('birthDate');
    return bd ? +bd.slice(0, 4) : LP.setting('birthYear');
  };
  /** その年に迎える年齢（年だけの表示：100年史・年間計画など） */
  LP.ageInYear = (y) => +y - birthYearOf();
  /** その日の満年齢（誕生日で1つ上がる） */
  LP.ageOn = (d) => {
    const bd = LP.setting('birthDate');
    if (!bd) return +d.slice(0, 4) - LP.setting('birthYear');
    return +d.slice(0, 4) - +bd.slice(0, 4) - (d.slice(5) < bd.slice(5) ? 1 : 0);
  };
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
  /** 時刻の入力：時と分（15分刻み）の2つの選択肢。iPhoneの標準の時刻入力は刻みを指定できないため */
  LP.timePick = (id, value, opts = {}) => {
    const [h, m] = String(value || '07:00').split(':').map(Number);
    const maxH = opts.allow24 ? 24 : 23;
    const mins = [0, 15, 30, 45];
    if (!mins.includes(m)) mins.push(m), mins.sort((a, b) => a - b); // 取り込んだ予定などの半端な分はそのまま残す
    return `<span class="tp"><select class="fld n" id="${id}-h" aria-label="時">${Array.from({ length: maxH + 1 }, (_, i) => `<option value="${i}" ${i === h ? 'selected' : ''}>${i}時</option>`).join('')}</select><select class="fld n" id="${id}-m" aria-label="分">${mins.map((x) => `<option value="${x}" ${x === m ? 'selected' : ''}>${pad(x)}分</option>`).join('')}</select></span>`;
  };
  LP.timeVal = (id) => {
    const h = document.getElementById(id + '-h'), m = document.getElementById(id + '-m');
    if (!h || !m) return '';
    const hh = +h.value;
    return `${pad(hh)}:${hh === 24 ? '00' : pad(+m.value)}`;
  };
  LP.fmtDur = (min) => {
    const h = Math.floor(min / 60), m = min % 60;
    return h ? (m ? `${h}時間${m}分` : `${h}時間`) : `${m}分`;
  };
})();

/* お金：カテゴリと、投資・消費・浪費の推測 */
(function () {
  const LP = window.LP;
  LP.KIND3 = [
    { id: 'invest', name: '投資', short: '投', note: '将来の価値を生む' },
    { id: 'consume', name: '消費', short: '消', note: '生活に必要' },
    { id: 'waste', name: '浪費', short: '浪', note: 'なくてよかった' },
  ];
  LP.CATEGORIES = [
    ['外食', /レストラン|食堂|ラーメン|寿司|すし|焼肉|居酒屋|カフェ|コーヒー|スターバックス|STARBUCKS|ドトール|タリーズ|マクドナルド|McDonald|吉野家|松屋|ランチ|ディナー|Uber ?Eats|出前館/i],
    ['食費', /スーパー|マート|ライフ|成城石井|イオン|西友|肉|魚|八百|食品/],
    ['会食・交際', /会食|接待|飲み会|手土産|贈|ギフト|お祝/],
    ['自己投資', /書店|本|Kindle|Amazon.*Kindle|紀伊國屋|丸善|蔦屋|TSUTAYA|研修|セミナー|講座|英語|スクール|ATC|Audible|書籍/i],
    ['健康', /ジム|GYM|フィットネス|ゴールド|エニタイム|ANYTIME|薬|ドラッグ|クリニック|病院|整体|サプリ/i],
    ['移動', /JR|Suica|PASMO|タクシー|TAXI|GO|Uber(?! ?Eats)|地下鉄|メトロ|バス|ENEOS|出光|コスモ|駐車|パーキング|ETC|新幹線|ANA|JAL/i],
    ['日用品', /コンビニ|セブン|ローソン|ファミリーマート|ファミマ|無印|ニトリ|ダイソー|ホームセンター|マツキヨ|ウエルシア|Amazon/i],
    ['家族', /子供|こども|キッズ|ベビー|トイザらス|学校|塾|習い事|家族/],
    ['通信・サブスク', /docomo|au|SoftBank|楽天モバイル|Apple\.com|iCloud|Netflix|Spotify|YouTube|Google|サブスク|月額/i],
    ['住まい', /家賃|電気|ガス|水道|管理費|東京電力|東京ガス/],
    ['趣味・装い', /時計|WATCH|ユナイテッドアローズ|ビームス|BEAMS|伊勢丹|三越|髙島屋|高島屋|阪急|ブランド|ゴルフ|映画|旅行|ホテル|HOTEL|旅館/i],
    ['その他', null],
  ];
  LP.CATEGORY_NAMES = LP.CATEGORIES.map((c) => c[0]);
  LP.guessCategory = (text) => {
    const t = String(text || '');
    for (const [name, re] of LP.CATEGORIES) if (re && re.test(t)) return name;
    return 'その他';
  };
  // カテゴリから投資・消費・浪費の案を出す（本人が確定する）
  LP.guessKind3 = (category, text) => {
    const t = String(text || '');
    if (/衝動|つい|ガチャ|課金|ゲーム|パチンコ|二次会/.test(t)) return 'waste';
    if (['自己投資', '健康', '会食・交際'].includes(category)) return 'invest';
    if (category === '外食' && /コンビニ|カフェ|コーヒー|スターバックス|ドトール|タリーズ/.test(t)) return 'waste';
    return 'consume';
  };
  /** "¥1,200" "1200円" "-1,200.5" などを数にする */
  LP.parseAmount = (v) => {
    if (typeof v === 'number') return v;
    const s = String(v || '').replace(/[,，\s¥￥円JPY]/gi, '').replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const m = s.match(/-?\d+(\.\d+)?/);
    return m ? Math.abs(parseFloat(m[0])) : 0;
  };
  LP.yen = (n) => '¥' + Math.round(n || 0).toLocaleString('ja-JP');
  LP.man = (n) => {
    // 円 → 「1億2,000万」「3,120万」
    n = Math.round((n || 0) / 1e4);
    const oku = Math.floor(n / 1e4), man = n % 1e4;
    return oku ? `${oku.toLocaleString('ja-JP')}億${man ? man.toLocaleString('ja-JP') + '万' : ''}` : `${man.toLocaleString('ja-JP')}万`;
  };
  LP.ASSET_ITEMS = [
    { id: 'cash', name: '現預金' },
    { id: 'invest', name: '投資（株・投信など）' },
    { id: 'ownStock', name: '自社株式の価値' },
    { id: 'other', name: 'その他' },
    { id: 'debt', name: '借入（マイナス）', minus: true },
  ];

  // ---------- 予定の複製 ----------
  /** 予定を選んだ日に写す。写しは手入力の予定として独立し、元の予定やカレンダーの取り込みとは結びつかない。
   *  同じ題名・時刻の予定がすでにある日は飛ばす */
  LP.duplicatePlan = (fields, dates) => {
    const added = [];
    let skipped = 0;
    dates.forEach((date) => {
      const same = LP.all('blocks', (b) => b.date === date && b.lane === 'plan' && b.title === fields.title && b.start === fields.start && b.end === fields.end);
      if (same.length) skipped++;
      else added.push(LP.add('blocks', Object.assign({}, fields, { date, lane: 'plan', planId: null })));
    });
    return { added, skipped };
  };
})();
