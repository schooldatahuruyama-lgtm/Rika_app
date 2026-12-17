# 期間を指定した学習集計の実装報告

## 実装内容
先生画面に開始日・終了日と今日、今週、先週、今月の選択肢を追加しました。期間内の同じ本問は最初の解答で１回だけ数えます。日付をまたぐ時間を分けて保存し、同期時に本問を解いた日と前回日ごとの件数・正解数を作ります。旧版の時間は週全体の記録が残っている分だけ集計し、日別に分けられない場合は注記します。

## 変更ファイル
- README.md
- js/study-period.js
- tests/study-period.test.js
- .ai-tasks/20261217-022500_study-period.md
- .ai-tasks/20261217-022500_study-period_result.md
- css/style.css
- index.html
- sw.js
- js/study.js
- js/sync.js
- js/teacher.js
- js/ui-study.js
- tests/sync.test.js
- tools/check-study.cjs

## 確認結果
npm test は全1163件成功。架空の記録でブラウザー表示と期間変更を確認しました。理科クエストの同期データを授業ログで集計し、年をまたぐ62日間の全1953通りで元の履歴と照合しました。実際の生徒データは使っていません。

## 指示との差異
ありません。過去の解答の再集計には生徒の新版での同期が必要です。保存されていない過去の学習時間は復元できません。
