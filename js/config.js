// 暫定の数値をすべてここに置く（他のファイルに直接書かない）
(function (root) {
  'use strict';

  const api = {
    // 経験値（1 回の出来事ごとに付く量）
    xp: { answer: 5, correct: 10, firstTry: 10, retryCorrect: 20, nextDay: 15, learnback: 20, lessonRead: 10, stageClear: 50, dailyPerStreakDay: 10, dailyMax: 50 },
    // クリア済みのステージをもう一度学ぶときの経験値の倍率
    repeatMultiplier: 0.5,
    levels: [0, 100, 250, 450, 700],   // Lv1..Lv5 の下限。以後 +300 ずつ（levelFor が計算）
    levelStep: 300,
    // 理解度の増減と、ラベルの境目（値がこの数未満ならこのラベル）
    mastery: { firstTry: 0.25, later: 0.15, wrong: -0.2, labels: [[0.4, 'まだ'], [0.8, 'もう少し'], [1.01, 'できた']] },
    // 学び直し: 何回続けて間違えたら勧めるか、確認問題の数、もう一度の確認の数
    learnback: { missToOffer: 2, checkCount: 2, recheckCount: 1 },
    // 復習: 出す問題の数、前回から空ける日数
    review: { problemCount: 3, minDaysSince: 1 },
    stars: [[0.5, 1], [0.8, 2], [1.01, 3]],   // 1回目正解率の上限と星
    // 判定の許容（角度は度、長さは SVG の px）
    tolerance: { reflectDeg: 5, lensPx: 12, parallelDeg: 5, dragPx: 16, snapPx: 24 },
    storageKey: 'rika-quest:v1',
    // 先生画面の初期パスコード（値は書かず、salt と hash だけ。tools/teacher-passcode.js で作る。配付時に先生に伝える）。
    // 端末で「パスコードを変える」と、その端末の上書き（rika-quest:teacher）が優先される
    teacher: { passcode: { algo: 'fnv', salt: '66e4d15ea9429bc657a546e680b833c0', hash: '0de5ce45d9ce3ad32aaf383980637d2b' } },
    // ライブクイズの Firebase Realtime Database の URL（アプリに組みこみ。設計書 14 章）。
    // 端末で別の URL を保存すると（localStorage の rika-quest:live-db）そちらが優先される。規則で rooms/ 以外は守られている
    live: { dbUrl: 'https://rika-quest-default-rtdb.firebaseio.com' },
    // 授業ログ（別のアプリ）とのつながり。apiKey は授業ログの Firebase の公開してよい値（鍵ではない）。
    // 授業ログのログイン（localStorage の jugyolog:auth）は読むだけで、書きかえない
    link: {
      authKey: 'jugyolog:auth',
      apiKey: 'AIzaSyCW_I68hG8F41aVs7cm673af9GnV2Hwkp0',
      tokenUrl: 'https://securetoken.googleapis.com/v1/token',
      jugyoUrl: 'https://schooldatahuruyama-lgtm.github.io/jugyo-log/',
      timeoutMs: 10000,
      recheckMs: 60000,
      dbUrl: 'https://jyugyolog-default-rtdb.firebaseio.com',
      acctKeyPrefix: 'rika-quest:acct:',
      syncKeyPrefix: 'rika-quest:sync:',
      pushDelayMs: 3000,
      pullMinMs: 60000,
      stateMaxChars: 500000,
      chunkMaxChars: 150000,
    },
    // ひかりボード（別のアプリ）の盤を、解説の場所に出す。対応表は content/tutor-boards.js
    tutor: {
      url: 'https://schooldatahuruyama-lgtm.github.io/katekyo/',
      readyTimeoutMs: 8000,     // この時間、盤から ready が来なければ解説カードに戻す
      retryAfterMs: 60000,      // 盤を開けなかったあと、この時間は盤を試さず解説カードを出す
      minHeightPx: 420, maxHeightPx: 2400, defaultHeightPx: 640,
    },
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RikaQuest = Object.assign(root.RikaQuest || {}, { config: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
