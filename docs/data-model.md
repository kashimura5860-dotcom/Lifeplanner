# データ設計（v0.6）

アプリの中身が変わっても、iPhoneアプリ（SwiftUI）に移っても、この形のまま持っていけることを目標にした設計です。

## 1. 共通のルール

すべての記録は次の項目を持ちます。

| 項目 | 意味 |
|---|---|
| `id` | 記録の番号（ランダム、または決まった形） |
| `createdAt` / `updatedAt` | 作った日時・最後に直した日時（ISO 8601） |
| `source.kind` | 取込元：`manual`（手入力）/ `voice`（音声日報）/ `shortcut`（iPhoneショートカット）/ `sheet`（スプレッドシート）/ `healthkit` / `seed`（初期データ）/ `muse`（Muse受け箱。`externalId` は受け箱の行ID `muse:…`）/ `gcal`（Googleカレンダー）/ `ical`（Appleカレンダー）/ `applepay`・`statement`・`zaim`・`receipt`（お金の取込）/ `ai`（食事の概算） |
| `source.externalId` | 取込元での元データのID（同じものを二重に取り込まないため） |
| `deleted` | 削除の印。実際には消さず印だけ付ける（同期・取り込みで復活させないため） |

日付は `YYYY-MM-DD`（端末の現地時刻）、時刻は `HH:MM`（24:00 まで）。

## 2. データの種類とつながり

```
理念・ビジョン (principles) ── 年版
  └ 7分野 × 長期・中期・短期の目標 (goals) ── 年版
      └ 年・月・週の計画 (plans)            ← フェーズ1の後半で画面を作る
          └ 日の記録 (days)：最重点目標・夜の振り返り
              ├ ToDo (todos)
              ├ 予定と結果 (blocks)
              └ 習慣の○△× (habitLogs) ← 習慣の定義 (habits)
お金 (expenses)・健康 (health)・学びメモ (learnings) も日付と分野を持つ
```

下の記録は `areaId`（7分野）と、必要に応じて `goalId` / `planId` で上につながります。

| ストア | id | 主な項目 |
|---|---|---|
| settings | 設定名 | `value`（weekStart=1 月曜、dayStartHour、edition、birthDate（生年月日・端末内のみ。年齢は日付の画面は満年齢、年だけの表示はその年に迎える年齢）、birthYear（旧）、lastBackupAt、inboxUrl、inboxToken、inboxSince、assetTargets、hourlyValue、foodTarget{kcal, fiber, salt}（食事の1日の上限と目安）、body{sex, age, height, weight, activity, deficit}（カロリー上限と運動の消費カロリーの計算に使う体の数値。年齢は birthDate があればそちらから）、exerciseTarget{ok, mid}（運動の○・△の基準kcal。空なら体重から計算）、exerciseLevel（前回の筋トレの強度）、claudeKey（レシートと食事の読み取りのAPIキー。端末内のみで、バックアップに書き出さない）、moneyShareOn、moneySentAt、moneySentKey（前回送った集計。同じなら送らない）、museInboxOn（Muse受け箱の取り込み。未設定ならオン）、museSyncedAt、musePendingAcks（シートへ送り直す取り込み結果）） |
| principles | `年版:種類` 例 `2027:purpose` | `edition`, `kind`（motto/purpose/vision/declaration/value_*/reasons/life/job/contract）, `text` |
| goals | `年版:分野:期間` 例 `2027:wealth:short` | `edition`, `areaId`, `horizon`（short/mid/long）, `text`（後で `metric`, `target`, `due` を足す） |
| plans | ランダム。決まった形：`week:週の初日:focus`・`:goal`・`:need:survival|love|power|freedom|fun` / `month:YYYY-MM:focus`・`:goal` / `year:YYYY:focus`・`:check10` | `level`（year/month/week）, `period`（`2027` / `2027-01` / 週の初日 `2027-01-04`）, `kind`（focus/goal/need/q2 第2領域/event 大きな予定/theme テーマ×日/row 年間行動計画/check10）, `text`, `areaId`。q2 は `minutes`・`blockId`（入れた予定）、event は `date`、theme は `from`・`to`（日）・`isFocus`、row は `theme`・`image`・`point`・`fromM`・`toM`・`isFocus`、check10 は `checks{0..9}` |
| days | 日付 | `focus{text, areaId, goalId}`, `declRead{am, pm}`, `review{score, cause, nextMove, heart{gratitude,sunao,seijitsu,ai}, thanks}`, `voiceNote`, `meals{am,noon,pm}{staple,veg,protein,fruit}`（手で押した印。true/false があれば、foods から分かった群より優先）, `counsel{want,doing,effective,better}`, `grade{meal, exercise, money}`（食事・運動・出費の今日の達成 0=未記入 1=○ 2=△ 3=×。exercise は手で直したときだけ入り、0なら消費カロリーから自動で付く。週・月は ○=1 △=0.5 ×=0 の平均を達成度として表示）, `icalAllDay`（Appleカレンダーの終日予定の題名） |
| todos | ランダム | `date`, `priority`（A1〜C3）, `text`, `minutes`, `done`, `doneAt`, `areaId`, `carriedFrom`, `fromReview` |
| blocks | ランダム | `date`, `lane`（plan/result）, `start`, `end`, `title`, `areaId`, `isFocus`, `planId`（結果が対応する予定）, `location`, `calendar`。Googleカレンダーの予定は `source.kind = gcal`、`externalId` = 予定ID@開始時刻。Appleカレンダー（ショートカット経由）は `source.kind = ical`、`externalId` = `ical:日付|開始|題名` |
| habits | `std-1`〜 / `my-1`〜 | `name`, `group`（custom/standard）, `areaId`, `order`, `active` |
| habitLogs | `日付:習慣id` | `date`, `habitId`, `mark`（0空 1○ 2△ 3×） |
| expenses | ランダム | `date`, `time`, `amount`, `payee`, `category`, `kind3`（invest/consume/waste）, `kind3Confirmed`, `card`, `memo`, `items[{name, amount}]`（レシートの品目。割引はマイナス。写真は残さない）, `refs{statement, zaim, applepay}`（後から届いた記録と照合済みの印。別のカードの明細にも出た支払いは `statement_カード名` を足す。旧 `statementRef`）。`source.kind` = applepay（受け箱の行ID）/ manual / statement（`カード:日付:金額:店名`、時刻があれば `@HH:MM`、同じ行の2件目からは `#2`）/ zaim（`zaim:記録ID`）/ receipt（レシートの読み取り。1枚＝1件）/ muse（Muse受け箱。照合した既存の支払いには `refs.muse` に行IDを付ける） |
| assets | `YYYY-MM` | `month`, `items{cash, invest, ownStock, other, debt}`（円）, `total` |
| foods | ランダム | `date`, `meal`（am/noon/pm/snack）, `items[{name, amount, portion, kcal, protein, fat, carb, fiber, salt, groups[]}]`, `note`。栄養の値は `amount` を全部食べたときの量で、集計のときに `portion`（食べた割合）を掛ける。`groups` は staple/veg/protein/fruit。`own`（自分で数字を直した）・`kind`（表にないときに選んだ種類。skip は計算に入れない）・`src`（table なら内蔵の表の値）・`unit`・`g`（表の1人前）・`q`（1人前に対する倍数）は、次に同じ名前を打ったときに値を引き直すための項目。`source.kind` = table（内蔵の表）/ ai（Claudeの概算）/ manual / muse（Muse受け箱）。写真は残さない |
| health | `日付:種類` 例 `2027-01-04:steps` | `date`, `metric`（steps/run/strength。weight/bodyFat/sleep/wake はフェーズ2）, `value`（steps は歩数、run・strength は分）, `unit`, `kg`（記録したときの体重。カロリーの計算に使い、後で体重が変わっても過去の値を動かさない）。run は `km`、strength は `level`（light/mid/hard）。カロリーと○△×は保存せず、表示のたびに計算する |
| reviews | `week:週の初日` / `month:YYYY-MM` | `level`, `period`, `answers`（週：good/bad/waste/nextGoal、月：achieve/effective/ineffective/redo/nextMonth） |
| lists | ランダム（マンダラは `mandala:main` / `mandala:0`〜`7`） | `kind`（history 100年史 / family 家族 / wish やりたいこと / strength 長所 / win 勝利 / mandala 思考拡張シート）, `text`, `order`。history は `year`、family は `birthYear`、wish は `done`・`doneAt`、win は `date`、mandala は `center`・`cells[8]`。年版は持たない |
| learnings | ランダム | `date`, `title`, `origin`（研修名・書名など）, `body`, `summary`, `actions`, `areaIds`, `tags` |
| proposals | ランダム | Museからの提案。`kind`（todo/block/expense/food/learning/dayPatch）, `payload`（入れる先の記録の項目）, `reason`, `sourceLabel`, `confidence`（high/medium/low）, `expiresAt`, `status`（pending/accepted/rejected）, `appRecordId`（確定先の記録ID）。確定・破棄したら `deleted` の印を付けて残し、同じ受け箱の行を二重に取り込まない。`source.kind = muse`、`externalId` = 受け箱の行ID。カレンダー同期の予定は `block` の `op`（upsert/delete）で更新・削除し、終日予定は `dayPatch.icalAllDay` で置き換える |

## 3. 時間の単位

- 日：`YYYY-MM-DD`。夜0時をまたいでも、その日の振り返りはその日の記録に入れる。
- 週：**月曜はじまり**（本人決定 2026/12/18）。週のIDはその週の初日の日付。設定で日曜に変えられる。
- 月：`YYYY-MM`、年：`YYYY`。

## 4. 理念・目標の版

理念・ビジョン・7分野の目標は「年版」（`edition`、例 `2027`）で持つ。新しい年版は前の版を写して作り、古い版は残す。日々の記録は版を持たず、日付からその年の版をたどる。

## 5. 保存・バックアップ・移行

- 保存先は端末内の IndexedDB（使えないときは localStorage）。サーバーには送らない（連携ハブを登録し「自動で送る」をオンにしたときだけ、お金の集計を自分のスプレッドシートに書く。レシートと食事の写真・文字は、APIキーを設定したときだけ読み取りのためClaudeに送る）。Muse受け箱では、Museが自分のスプレッドシートの「Muse受け箱」タブに候補を書き、アプリが取り込んで結果（imported/rejected/error）だけをシートに返す。候補の中身は取り込み後もシートに残るため、30日を目安に掃除する。
- 「設定」→「バックアップを保存」で全データを1つのJSONにして書き出す。読み込みは同じidなら新しい方を残す（初期データの取り込みも同じ仕組み）。
- iPhoneアプリ化やサーバー同期のときは `db.js` だけを差し替え、このJSONをそのまま取り込む。
- 個人の中身（理念・目標など）はコードに含めない。初期データJSONとして別に持ち、アプリから読み込む。
