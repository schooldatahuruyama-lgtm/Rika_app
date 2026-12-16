# 家庭学習の改善　実装報告

基準は master 65e2bc8、配布用は pages 66ee0c4。ユーザーから公開まで依頼されたため、検証後に GitHub Pages に反映する。

- js/study.js、js/session.js、js/app.js で１問・３問、リベンジと発展、任意の類題、通常ステージの再開位置保護、週集計を実装。
- js/ui-study.js、js/ui-screens.js、css/style.css、content/light.js に３段階のヒント、５形式の見直し、縦の鏡の類題、先生の声かけ、成長のふり返りを追加。既存の図の属性を利用できたため js/ui-problems.js は変更不要。
- js/config.js、js/record.js、js/sync.js、js/teacher.js、js/ui-teacher.js で加点、範囲の配布、週ごとの３指標を追加。授業ログのクラス指定やアクセス権は変えず、単元・領域をリンクとQRコードで配布する。時間は学習画面の表示から推定し、校内利用も含む。
- index.html と sw.js に２ファイルを登録、版を 2026-12-16-02 に更新。README.md に使い方・集計条件を記載。
- tests/{study,record,xp}.test.js と tools/check-study.cjs で確認を追加。パッケージの追加なし。

## 公開前の検証

- npm test は1,158件成功、失敗・スキップなし。全20単元42領域での選択、1,953本問の類題、加点・週境界・同期を確認。
- Chromium で tools/check-map.cjs と tools/check-study.cjs が成功。光の反射の誤答と類題、リベンジ、３問、チャレンジ、再開、時間の放置と再開、リンク、QR表示、先生画面の入口、架空の同期データによる学級集計、オフラインを確認。
- 旧版から同じオリジンで Service Worker を更新。オフラインで中断したステージの再開IDを維持し、短い練習を始められた。
- 実在の生徒・学級のデータ、端末でのQR読み取り、実機のSafariは未検証。
