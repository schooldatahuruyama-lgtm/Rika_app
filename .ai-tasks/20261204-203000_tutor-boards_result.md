# 実装報告: 解説を、ひかりボードの盤（先生の説明）に差し替える

指示書: `.ai-tasks/20261204-203000_tutor-boards.md`

## 変更したファイル

| ファイル | 内容 |
|---|---|
| `js/tutor.js`（新規） | `boardsFor`・`boardUrl`・`originOf`・`parseMessage`・`frameHeight`・`canTry`（DOM にさわらない） |
| `js/config.js` | `tutor`（URL、待ち時間、高さ）を `link` の後ろに追加 |
| `js/session.js` | `skipLessonBlock(session, reg, config)` を追加し `api` に入れた |
| `js/app.js` | `sessionSkipLesson` を追加し `app.skipLesson` として公開。先頭のコメントに追記 |
| `js/ui-screens.js` | `tutorBoardsFor`・`tutorFrame` を追加。`renderLesson`・`openLessonDialog`・`closeLessonDialog`・ステージ入口の小さい文を変更 |
| `css/style.css` | `.tutor-frame`・`.tutor-iframe`・`.tutor-tabs`・`.lesson-dialog.has-tutor`・`.tutor-card` |
| `index.html` | `js/tutor.js`（`js/richtext.js` の前）と `content/tutor-boards.js`（`content/nature.js` の後ろ）を追加 |
| `sw.js` | `PRECACHE` に 2 つ追加、`VERSION` を `2026-12-04-01` に |
| `README.md` | 「解説とひかりボード」の節を「はじめての流れ」の後ろに追加 |
| `tests/tutor.test.js`（新規） | `js/tutor.js` の各関数と端の場合 |
| `tests/tutor-boards.test.js`（新規） | 対応表のステージ id・盤の id の検査 |
| `tests/session.test.js` | `skipLessonBlock` のテスト 6 件 |
| `tests/config.test.js` | `tutor` の値の型のテスト 1 件 |
| `tests/content-all.test.js` | 単元でないファイルの一覧に `tutor-boards.js` を追加（下の「指示書と違う点」1） |
| `tools/add-unit.js`・`tools/ruby-missing.js` | 同上 |

`content/tutor-boards.js` と `content/*.js` の教材は変えていない。git の状態を変える操作はしていない。

## テスト結果

`npm test`: 1149 件すべて成功（失敗 0）。

- 作業の前は 914 件中 5 件が失敗していた（`content/tutor-boards.js` を単元として読もうとするため。下の 1）。
- 件数が大きく増えたのは、`content-all.test.js` が読みこみの失敗で途中で止まっていたのが直り、単元ごとのテストがすべて数えられるようになったため。

ブラウザでの確認（スクラッチパッドに置いた一時スクリプト。Chromium、幅 360px、同じ origin に仮の盤のページを置いた）:

- ステージ入口: 盤のあるステージで「先生の説明を見てから問題へ」。
- 解説から学ぶ（`light-mp1`・盤 2 つ）: 「1 / 2」、見出し、iframe（`?board=reflect&embed=1`）、ready で読みこみ中の文が消え高さが当たる。「次の説明へ」→ 最後の盤で「予想してみよう」→ warmup に進み `lessonRead` が true、経験値 +10、iframe は残らない。横にはみ出さない。
- 問題中の「解説を見る」: 切りかえのボタン（`aria-pressed`）、`has-tutor` が付く。「文の解説を読む」で解説カードに変わり `has-tutor` が外れる。
- ready が来ない場合: モーダルも学習画面も、知らせの文と解説カードになる。
- 学習画面の「文の解説を読む」: 次のカードでも解説カードのまま。
- コンソールのエラーなし。
- 本物のひかりボード（公開先）とつないだ確認はしていない。

## 指示書と違う点・自分で決めた点

1. **指示書にないファイルを 3 つ変えた**（`tests/content-all.test.js`・`tools/add-unit.js`・`tools/ruby-missing.js`）。どれも `content/*.js` を「`curriculum.js`・`readings.js` 以外は単元」として読むため、`content/tutor-boards.js` があるだけで `npm test` が 5 件失敗していた。それぞれの「単元でないファイル」の一覧に `tutor-boards` を足した（1 行ずつ）。完了の条件（`npm test` がすべて成功）を満たすために必要だった。
   - この結果、盤の名前（`BOARDS` の値）は、ふりがなの網羅率の検査の対象に入っていない。
   - `tools/add-unit.js` は「`content/` の最後の script の後ろ」に単元を足すので、これから足す単元は `index.html`・`sw.js` で `content/tutor-boards.js` の後ろに入る（動きに問題はない）。
2. **`CLAUDE.md` は変えていない**。指示書は「作業範囲」に例外（ひかりボードのフォルダを読み書きしてよい）を足すよう求めているが、これは作業範囲を広げる設定の変更で、実装担当のエージェントが指示書だけを根拠に行うべきではないと判断した。Claude Code 本体（またはユーザー）が足してください。
3. `tutorBoardsFor` の「文の解説を読む」の覚えは、セッションがあるときだけ見る（ステージ入口ではセッションがないことが多いため）。
4. 盤を開けなかったあと `retryAfterMs`（60 秒）のあいだは、ステージ入口の小さい文も「解説カードを読んでから問題へ」になる（`tutorBoardsFor` をそのまま使ったため）。
5. 学習画面で盤を開けなかったときの知らせの文は、その 1 枚だけに出る（「次へ」で次のカードに進むと消える）。60 秒たってから列の途中のカードを描くと、また盤が出る（主ボタンは `skipLesson` なので、`lessonRead` は 1 回だけ）。
6. `ready` は `board` が今の盤の id と同じときだけ使う。`size` と `error` は `board` を見ない（指示書のとおり）。`ready` の前に `size` が来ても高さは当てる。
7. `error` と時間切れの失敗は、`destroy` のあとには起きない（盤を切りかえた・画面を移ったあとに `onFail` が呼ばれない）。さらに呼び出し側でも「今出している枠か」を確かめている。
8. `parseMessage` は、期待する origin が文字列でない（設定の URL がおかしい）ときも `null` を返す。
9. `.tutor-tabs` の選ばれているボタンは、背景を `--blue-soft` にした。`.tutor-card` は内側の余白を 12px（幅 480px 以下は 8px）にした。
10. `sw.js` の fetch は、Service Worker が受け持つページ（`/Rika_app/` の中）からの要求だけを受ける。盤の iframe は `/katekyo/` のページなので、その読みこみと中の要求は理科クエストの Service Worker には来ない（ひかりボードの側が扱う）。fetch の処理は変えていない。
