// ライブクイズの先生の画面（ブラウザ専用。ui-teacher.js の後に読み込む）。RikaQuest.ui.screens['live-host'] を足す。設計書 14 章。
// 準備（データベースの URL）→ 問題を選ぶ → 部屋を作る（ロビー）→ 出題 → 答え合わせ → … → 最終結果、を 1 画面で行う。
// ロビーには参加用の URL（<このページ>?live=<部屋コード>）の QR コードを大きく出す（js/qr.js。SVG は qr.svg が作った文字列だけを入れる）。
// 出題・答え合わせの画面には、途中から入る人のために小さく参加コードを出す。
// 部屋のデータの形・得点・状態遷移は js/live.js（RikaQuest.live）、通信は js/live-db.js（RikaQuest.liveDb）。
// データベースの URL は ctx.live.dbUrl()（この端末に保存した URL か、アプリに組みこみの config.live.dbUrl）/ setDbUrl(url|null)
// （js/app.js。この端末の localStorage。null で組みこみに戻す）。別の URL に変える入力は「くわしい設定」にしまっておく。
// 開けるのは先生画面を解錠しているときだけ（app.go が teacher に回す。teacher ↔ live-host の行き来では解錠は消えない）。
// 利用者の文字はすべて textContent で入れる（innerHTML は QR コードの SVG と、問題の図の figures.sceneSvg の SVG だけ）。先生の画面なので、ふりがなは付けない（section に data-no-ruby）。
// 部屋の受信（watch）は画面を離れたら止める（後片付けの関数を返す）。部屋と選んだ問題はページを読み込み直すまで残し、
// 戻ってきたら受信をつなぎ直す。非同期の処理は ui-teacher.js の renderSeq と同じ守りで、いまの画面のときだけ描く。
(function (root) {
  'use strict';

  const RQ = root.RikaQuest;
  const H = RQ.ui.helpers;
  const el = H.el;
  const button = H.button;
  const card = H.card;
  const cardTitle = H.cardTitle;

  // 読み込み順に頼らないよう、使うときに取る（確認では createDb を差しかえることもある）
  function L() { return RQ.live; }
  function LD() { return RQ.liveDb; }
  function figures() { return RQ.figures; }

  const SECONDS = [10, 20, 30, 60];
  // 選択肢のラベル（図から選ぶ問題は選ぶ場所が 8 つまで。色は OPT_CLASSES の 4 色を回す）
  const LABELS = ['ア', 'イ', 'ウ', 'エ', 'オ', 'カ', 'キ', 'ク'];
  const OPT_CLASSES = ['live-opt-a', 'live-opt-b', 'live-opt-c', 'live-opt-d'];
  const TOP = 5;                  // 答え合わせに出す上位の人数
  const TICK_MS = 250;            // 残り時間を描き直す間隔
  const RETRY_MS = 3000;          // 受信が止まったあと、つなぎ直すまでの時間
  const ROOM_TRIES = 5;           // 部屋コードがほかの部屋と重なったときに作り直す回数
  const SETUP_NOTE = 'docs/live/setup.md の手順で Firebase を準備してください（10 分ほど）。準備したデータベースの URL をここに貼ります。';
  const BAD_URL = 'Firebase のデータベースの URL（https://…firebaseio.com か https://…firebasedatabase.app）を入れてください。';
  const RECONNECTING = '接続が切れました。再接続しています';
  const GAVE_UP = '接続できません（通信を確かめてください）';
  const RECONNECTED = '再接続しました';
  const NOTICE_MS = 4000;         // 「再接続しました」を出しておく時間
  const UNSHAREABLE = 'いまの URL は生徒の端末では開けません。公開版のアプリで部屋を作るか、部屋コードを入れてもらってください';

  function list(x) { return Array.isArray(x) ? x : []; }
  // 文の **語句** 記法は外して、文だけを出す（スクリーンに映すため）
  function plain(text) { return String(text || '').split('**').join(''); }
  function pad2(n) { return String(n).padStart(2, '0'); }

  // 図を入れる箱（js/ui-problems.js の figureBox と同じ）。innerHTML に入れるのは figures().sceneSvg の SVG 文字列だけ
  function figureBox(scene, opts, cls) {
    const box = el('div', { class: 'figure-box live-figure ' + (cls || '') });
    box.innerHTML = figures().sceneSvg(scene, opts || {});
    return box;
  }

  // ---- 画面をまたいで持つ状態（ページを読み込み直すまで） ----

  let renderSeq = 0;
  let active = null;              // いまの描画 { isCurrent, paint }
  let urlError = '';              // 準備の card の失敗の文
  let advancedOpen = false;       // 準備の「くわしい設定」を開いている
  let setupError = '';            // 部屋を作るときの失敗の文
  let creating = false;           // 部屋を作っている途中
  // 選んだ問題など。questions は一覧順（live.questionFromProblem / customQuestion の形）
  const sel = { unitId: null, stages: [], questions: [], randomOrder: false, seconds: 20, title: '', customN: 0 };
  // 自作の問題の書きかけ。kind は出題の形（choice / multi / text / order）。
  //   options: 選択肢の文（order では上から正しい順）、answer: choice の正解の番号、answers: multi の正解の番号の配列、
  //   accept: text の正解と別解 2 つ
  const draft = { kind: 'choice', prompt: '', options: ['', '', '', ''], answer: 0, answers: [], accept: ['', '', ''] };
  const KIND_NAMES = [
    ['choice', '選択式（1 つ選ぶ）'],
    ['multi', '複数回答（あてはまるもの全部）'],
    ['text', '自由記述（語や数を打つ）'],
    ['order', '並びかえ（正しい順に）'],
  ];
  // 「足す」で作れなかったときの案内（形ごと）
  const CUSTOM_ERRORS = {
    choice: '問題文と、2 つ以上の選択肢を入れ、文のある選択肢を正解にしてください。',
    multi: '問題文と 2 つ以上の選択肢を入れ、正解を 1 つ以上チェックしてください',
    order: '問題文と、正しい順に 2 つ以上の選択肢を入れてください',
    text: '問題文と正解を入れてください',
  };
  // 出題中の問題文の上の印（choice は印なし）と、選んだ問題の一覧の印
  const KIND_MARKS = { multi: 'あてはまるものを全部', text: '（記述）', order: '正しい順に並べる' };
  const KIND_TAGS = { multi: '複数回答', text: '記述', order: '並びかえ' };
  // いまの部屋 { code, db, questions, offset, data（safeRoom）, gone, error, busy, autoIndex, stop, retryTimer, timerNode,
  //   conn（'ok' | 'reconnecting' | 'gave-up'）, connError（受信が止まった理由）, notice, noticeTimer,
  //   scoreFail（得点を書けなかった問題 { index, message } | null） }
  let room = null;
  let ticker = null;

  function repaint() {
    if (active && active.isCurrent()) active.paint();
  }

  function errorLine(text) {
    return el('p', { class: 'live-error', role: 'alert', text: text || '' });
  }

  function roomPath(r, sub) {
    return 'rooms/' + r.code + (sub ? '/' + sub : '');
  }

  // ---- 受信 ----

  function stopWatch(r) {
    if (!r) return;
    if (r.retryTimer) { clearTimeout(r.retryTimer); r.retryTimer = null; }
    if (typeof r.stop === 'function') { try { r.stop(); } catch (e) { /* 無視 */ } }
    r.stop = null;
  }

  // 切れていたのがつながったら「再接続しました」を少しのあいだ出す
  function connBack(r) {
    if (r.conn === 'ok') return;
    r.conn = 'ok';
    r.connError = '';
    r.notice = RECONNECTED;
    if (r.noticeTimer) clearTimeout(r.noticeTimer);
    r.noticeTimer = setTimeout(() => {
      r.noticeTimer = null;
      r.notice = '';
      if (room === r) repaint();
    }, NOTICE_MS);
  }

  function startWatch(r) {
    stopWatch(r);
    r.stop = r.db.watch(roomPath(r), (raw) => {
      if (room !== r) return;
      connBack(r);
      if (raw === null) {
        r.gone = true;
        stopWatch(r);
      } else {
        r.gone = false;
        r.data = L().safeRoom(raw);
      }
      repaint();
    }, (e) => {
      // 受信が止まった（live-db がつなぎ直しをあきらめた・規則で読めない）
      if (room !== r) return;
      r.conn = 'gave-up';
      r.connError = e && e.kind !== 'gave-up' && e.message ? e.message : GAVE_UP;
      r.notice = '';
      r.stop = null;
      repaint();
      // 少し待ってこちらでつなぎ直す（画面にいるあいだだけ）
      r.retryTimer = setTimeout(() => {
        r.retryTimer = null;
        if (room === r && active && active.isCurrent()) startWatch(r);
      }, RETRY_MS);
    }, (info) => {
      // 切れた（live-db がつなぎ直している）・つながった
      if (room !== r || !info) return;
      if (info.kind === 'reconnecting' && r.conn === 'ok') {
        r.conn = 'reconnecting';
        r.notice = '';
        repaint();
      } else if (info.kind === 'reconnected') {
        connBack(r);
        repaint();
      }
    });
  }

  // 受信の状態の 1 行（ふだんは何も出さない）
  function connLine(r) {
    if (r.conn === 'reconnecting') return errorLine(RECONNECTING);
    if (r.conn === 'gave-up') return errorLine(r.connError || GAVE_UP);
    if (r.notice) return el('p', { class: 'live-status', role: 'status', text: r.notice });
    return null;
  }

  // ---- 時間 ----

  function serverNow(r) {
    return Date.now() + (r.offset || 0);
  }

  // 残り秒（切り上げ）。開始時刻がわからなければ制限秒
  function remaining(r, s) {
    if (typeof s.startedAt !== 'number') return s.seconds;
    return Math.max(0, Math.ceil(s.seconds - (serverNow(r) - s.startedAt) / 1000));
  }

  // 先生の端末だけで鳴らす。受信で画面が何度描き直されても再生位置はサーバー時刻に合わせる。
  let musicOn = true;
  let audio = null;
  let track = null;
  const tune = [0, 7, 12, 7, 3, 10, 7, 5, 0, 7, 12, 15, 14, 10, 7, 5];
  const roots = [50, 46, 53, 48];

  function unlockMusic(forRank) {
    if (!musicOn && !forRank) return;
    try {
      const Audio = root.AudioContext || root.webkitAudioContext;
      if (!Audio) return;
      if (!audio || audio.state === 'closed') audio = new Audio();
      if (audio.state !== 'running') audio.resume().catch(() => {});
    } catch (e) { /* 音が使えなくても進行する */ }
  }

  function stopMusic() {
    if (!track) return;
    track.bus.disconnect();
    track = null;
  }

  function tone(bus, at, midi, length, level, type) {
    const osc = audio.createOscillator();
    const env = audio.createGain();
    osc.type = type;
    osc.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(env);
    env.connect(bus);
    osc.start(at);
    osc.stop(at + length);
  }

  function syncMusic(r) {
    const s = r && r.data && r.data.state;
    if (!musicOn || !audio || audio.state !== 'running' || !s || r.gone || s.phase !== 'show' ||
        r.closing || typeof s.startedAt !== 'number') return stopMusic();
    const elapsed = (serverNow(r) - s.startedAt) / 1000;
    if (elapsed >= s.seconds) return stopMusic();
    try {
      if (!track || track.room !== r || track.start !== s.startedAt || track.index !== s.index) {
        stopMusic();
        const bus = audio.createGain();
        bus.connect(audio.destination);
        track = { room: r, start: s.startedAt, index: s.index, bus, beat: 0, time: 0 };
      }
      // 10・20・30・60 秒の各制限に合わせ、最後の 5 秒は短い音で刻む。
      const normal = s.seconds <= 10 ? 0.2 : s.seconds <= 20 ? 0.25 : s.seconds <= 30 ? 0.3125 : 1 / 3;
      while (track.time < Math.min(s.seconds, elapsed + 0.55)) {
        const t = track.time;
        const fast = t >= s.seconds - 5 - 0.001;
        const step = fast ? 1 / 6 : normal;
        const i = track.beat++;
        track.time += step;
        if (t < elapsed - 0.06 || s.seconds - t < 0.05) continue;
        const at = audio.currentTime + Math.max(0, t - elapsed);
        const base = roots[Math.floor(i / 8) % roots.length];
        const len = Math.min(step * 1.45, s.seconds - Math.max(t, elapsed));
        if (len <= 0.01) continue;
        tone(track.bus, at, base + 12 + tune[i % tune.length], len, i % 2 ? 0.046 : 0.075, 'triangle');
        if (i % 2 === 0) tone(track.bus, at, base - 12, len, 0.105, 'sine');
        if (fast && i % 3 === 0) tone(track.bus, at, 88, Math.min(len, 0.09), 0.036, 'sine');
      }
    } catch (e) { stopMusic(); }
  }

  function musicButton(r) {
    return button('出題中の音楽 ' + (musicOn ? 'オン' : 'オフ'), () => {
      musicOn = !musicOn;
      if (musicOn) unlockMusic();
      syncMusic(r);
      repaint();
    }, 'live-music', { 'aria-pressed': String(musicOn) });
  }

  // 参加者ごとに、今の問題に有効な形式の回答があるかを数える。正誤は問わない。
  function answerCounts(data, q) {
    const players = Object.keys(data.players);
    const answers = q && data.answers[q.id];
    const answered = answers ? players.filter((pid) => {
      const a = answers[pid];
      return a && L().cleanAnswer(q, a.choice) !== null;
    }).length : 0;
    return { answered, total: players.length };
  }

  function tick() {
    const r = room;
    if (!r || !r.data || r.gone || !active || !active.isCurrent()) return;
    const s = r.data.state;
    syncMusic(r);
    if (s.phase === 'reveal' && r.ranksAt && r.clockLabel) {
      const label = countdown(r);
      if (r.clockLabel.textContent !== label) r.clockLabel.textContent = label;
    }
    if (s.phase === 'reveal' && r.ranksAt && r.rankedIndex === s.index && !r.busy && Date.now() >= r.ranksAt) {
      showRanks(r, true);
    }
    if (s.phase !== 'show') return;
    const left = remaining(r, s);
    if (r.timerNode) {
      r.timerNode.textContent = String(left);
      if (r.timeBar) r.timeBar.value = left;
      r.timerNode.classList.toggle('is-low', left <= 5);
    }
    // 全員の回答がそろうか時間切れになったら、同じ問題で二重に進めないようにする。
    if (r.autoIndex === s.index || r.busy) return;
    const { answered, total } = answerCounts(r.data, r.questions[s.index]);
    if (left <= 0 || (total > 0 && answered === total)) {
      r.autoIndex = s.index;
      act('reveal');
    }
  }

  // ---- 先生の操作 ----

  // 答え合わせの得点を players に書く。受信した写しは遅れることがあるので、この問題の回答と参加者をサーバーから取り直して採点する
  // （live.scoreUpdate）。足し終わった人（lastQ がこの問題）は飛ばす（何度呼んでも二重に足さない）。
  // 回答・参加者のどちらかを取り直せなければ（通信の失敗・本文を読めない。db.get が投げる）、採点せず得点も lastQ も書かずに投げる。
  // 正常な「データなし」（null）は、回答なら全員が未回答として採点する。
  // Realtime Database の PATCH は子をまるごと置きかえるので、マルチパス（'<pid>/score' など）で得点の項目だけを書く
  async function writeScores(r, q, s) {
    let answers;
    let players;
    try {
      [answers, players] = await Promise.all([r.db.get(roomPath(r, 'answers/' + q.id)), r.db.get(roomPath(r, 'players'))]);
    } catch (e) {
      throw new Error('得点を計算できませんでした。' + (e && e.message ? e.message : String(e)));
    }
    const update = L().scoreUpdate(players, q, answers, s.startedAt, s.seconds);
    if (Object.keys(update).length > 0) {
      try {
        await r.db.patch(roomPath(r, 'players'), update);
      } catch (e) {
        throw new Error('得点を書けませんでした。' + (e && e.message ? e.message : String(e)));
      }
    }
    if (r.scoreFail && r.scoreFail.index === s.index) r.scoreFail = null;
    // 書き込み直後に古い受信データで順位を出さない。
    const safe = L().safeRoom({ players, answers: { [q.id]: answers } });
    r.reviewData = { index: s.index, data: safe };
    const scored = L().applyScores(safe.players, q, safe.answers[q.id], s.startedAt, s.seconds);
    return L().leaderboard(scored).map(row => ({ ...row, gain: scored[row.pid].lastPoints || 0 }));
  }

  // 答え合わせの得点を書く。失敗したら答え合わせの画面に「もう一度」を出す（lastQ は書いていないので、やり直せる）
  async function scoreReveal(r, q, s) {
    try {
      const board = await writeScores(r, q, s);
      // 前問の全員分を残し、圏外からのランクインも比較する。
      const previous = r.rankedIndex === s.index - 1 ? r.rankMap : null;
      r.topRows = board.slice(0, TOP).map(row => ({
        ...row, change: previous && previous.has(row.pid) ? previous.get(row.pid) - row.rank : null,
      }));
      r.rankMap = new Map(board.map(row => [row.pid, row.rank]));
      r.rankedIndex = s.index;
      r.ranksVisible = false;
      r.ranksAt = Date.now() + 5000;
    } catch (e) {
      r.scoreFail = { index: s.index, message: e && e.message ? e.message : String(e) };
    }
  }

  // 「もう一度」: いまの答え合わせの得点を書き直す
  async function retryScores() {
    const r = room;
    if (!r || !r.data || r.busy) return;
    const s = r.data.state;
    const q = r.questions[s.index];
    if (s.phase !== 'reveal' || !q) return;
    r.busy = true;
    repaint();
    try {
      await scoreReveal(r, q, s);
    } finally {
      r.busy = false;
      repaint();
    }
  }

  // kind: 'start' | 'reveal' | 'next' | 'end'
  async function act(kind) {
    const r = room;
    if (!r || !r.data || r.busy) return;
    if (kind === 'start' || kind === 'next') unlockMusic();
    r.closing = kind === 'reveal' || kind === 'end';
    if (r.closing) stopMusic();
    r.busy = true;
    repaint();
    try {
      const cur = r.data.state;
      // 答え合わせのあとに進むときは、得点を書き終えているか確かめる（書けなかったときの書き直し）
      if ((kind === 'next' || kind === 'end') && cur.phase === 'reveal' && r.questions[cur.index]) {
        await writeScores(r, r.questions[cur.index], cur);
      }
      const s = L().nextState(cur, r.questions, kind, serverNow(r));
      await r.db.patch(roomPath(r, 'state'), s);
      if (room === r && r.data) r.data = Object.assign({}, r.data, { state: s });   // 受信を待たずに画面を進める
      if (kind === 'reveal' && s.phase === 'reveal' && r.questions[s.index]) {
        await scoreReveal(r, r.questions[s.index], s);
      }
      r.error = '';
    } catch (e) {
      r.error = e && e.message ? e.message : String(e);
    } finally {
      r.closing = false;
      r.busy = false;
      repaint();
    }
  }

  // 部屋ごとに一度だけ順番を決める。一覧の並びと各問題の選択肢は変えない。
  function roomQuestions() {
    const questions = sel.questions.slice();
    if (sel.randomOrder) {
      for (let i = questions.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [questions[i], questions[j]] = [questions[j], questions[i]];
      }
    }
    return questions;
  }

  async function createRoom() {
    if (creating) return;
    const url = LD().normalizeUrl(active.ctx.live.dbUrl());
    if (!url) { setupError = BAD_URL; repaint(); return; }
    if (sel.questions.length === 0) return;
    const questions = roomQuestions();
    creating = true;
    setupError = '';
    repaint();
    try {
      const db = LD().createDb({ baseUrl: url });
      const offset = await db.serverTime();
      let code = null;
      for (let i = 0; i < ROOM_TRIES && !code; i++) {
        const c = L().newRoomCode();
        const meta = await db.get('rooms/' + c + '/meta');
        if (!meta || L().isStale(meta, Date.now() + offset)) code = c;
      }
      if (!code) throw new Error('部屋コードを作れませんでした。もう一度押してください。');
      const data = L().newRoom({ questions, seconds: sel.seconds, title: sel.title.trim(), hostId: L().newPlayerId() }, Date.now() + offset);
      await db.put('rooms/' + code, data);
      const safe = L().safeRoom(data);
      room = {
        code, db, questions: safe.questions, offset, data: safe, gone: false, error: '', busy: false, autoIndex: -1, stop: null, retryTimer: null, timerNode: null,
        conn: 'ok', connError: '', notice: '', noticeTimer: null, scoreFail: null,
      };
      if (active && active.isCurrent()) startWatch(room);
    } catch (e) {
      setupError = e && e.message ? e.message : String(e);
    } finally {
      creating = false;
      repaint();
    }
  }

  async function removeRoom() {
    const r = room;
    if (!r || r.busy) return;
    const ok = await active.ctx.confirm('部屋を消して終わりますか？（生徒の画面も終わります）', '消す');
    if (!ok || room !== r) return;
    r.busy = true;
    repaint();
    try {
      await r.db.remove(roomPath(r));
      stopWatch(r);
      room = null;
    } catch (e) {
      r.error = e && e.message ? e.message : String(e);
    } finally {
      r.busy = false;
      repaint();
    }
  }

  // 部屋を忘れて準備に戻る（部屋が消えていたとき）
  function forgetRoom() {
    stopWatch(room);
    room = null;
    repaint();
  }

  // ---- 準備・問題を選ぶ ----

  function setupCard(ctx) {
    const url = LD().normalizeUrl(ctx.live.dbUrl());
    const builtin = LD().normalizeUrl(typeof ctx.live.builtinDbUrl === 'function' ? ctx.live.builtinDbUrl() : '');
    const saved = typeof ctx.live.savedDbUrl === 'function' ? ctx.live.savedDbUrl() : ctx.live.dbUrl();
    // この端末で別の URL にしている（保存した URL と組みこみの URL は、どちらも正規化した値で比べる）
    const custom = typeof ctx.live.isCustomDbUrl === 'function' ? ctx.live.isCustomDbUrl()
      : !!saved && (LD().normalizeUrl(saved) || saved.trim()) !== (builtin || '');
    const input = el('input', {
      class: 'text-input', id: 'live-db-url', type: 'url', autocomplete: 'off', spellcheck: 'false',
      placeholder: 'https://○○-default-rtdb.firebaseio.com', value: custom ? saved : '',
    });
    const saveUrl = () => {
      const u = LD().normalizeUrl(input.value);
      if (!u) { urlError = BAD_URL; repaint(); return; }
      if (!ctx.live.setDbUrl(u)) { urlError = 'URL を保存できませんでした（ブラウザの保存領域を確かめてください）。'; repaint(); return; }
      urlError = '';
      repaint();
      ctx.message('データベースの URL を保存しました。', 'ok');
    };
    const fields = [
      el('label', { class: 'field-label', for: 'live-db-url', text: builtin ? '別のデータベースの URL' : 'データベースの URL' }),
      input,
      el('div', { class: 'btn-row live-row' }, [
        button('保存', saveUrl, url ? '' : 'btn-primary'),
        custom ? button(builtin ? '消す（組みこみに戻す）' : '消す', () => { ctx.live.setDbUrl(null); urlError = ''; repaint(); }) : null,
      ]),
    ];
    // 組みこみの URL があれば、変える入力は「くわしい設定」にしまう（開いているかは描き直しても保つ）
    let more = null;
    if (builtin) {
      more = el('details', { class: 'live-advanced', open: advancedOpen || custom || !!urlError }, [
        el('summary', { text: 'くわしい設定（別のデータベースを使う）' }),
        el('p', { class: 'muted', text: '自分で準備した Firebase を使うときだけ入れます（docs/live/setup.md）。消すとアプリに組みこみの URL に戻ります。' }),
      ].concat(fields));
      more.addEventListener('toggle', () => { advancedOpen = more.open; });
    }
    return card([
      cardTitle('1. 準備'),
      url
        ? el('p', null, ['いまのデータベース: ', el('span', { class: 'live-url', text: url }), custom ? '（この端末で設定）' : '（アプリに組みこみ）'])
        : el('p', { class: 'caution', text: SETUP_NOTE }),
    ].concat(builtin ? [more] : fields, [errorLine(urlError)]));
  }

  // ステージの選択式の問題と、空欄 1 つの穴埋め（記述）（problems・retryPool の順。出せないものは入れない）
  function stageQuestions(unitId, stage) {
    const out = [];
    list(stage.problems).concat(list(stage.retryPool)).forEach((p) => {
      const q = L().questionFromProblem(p, { unitId, stageId: stage.id });
      if (q && !out.some((x) => x.id === q.id)) out.push(q);
    });
    return out;
  }

  function hasQuestion(id) {
    return sel.questions.some((q) => q.id === id);
  }

  function toggleStage(unitId, stage, on) {
    if (on) {
      if (sel.stages.indexOf(stage.id) === -1) sel.stages.push(stage.id);
      stageQuestions(unitId, stage).forEach((q) => { if (!hasQuestion(q.id)) sel.questions.push(q); });
    } else {
      sel.stages = sel.stages.filter((id) => id !== stage.id);
      sel.questions = sel.questions.filter((q) => !(q.source === 'content' && q.stageId === stage.id));
    }
    repaint();
  }

  function randomOrderField(id) {
    const box = el('input', { type: 'checkbox', id, class: 'live-random-order', checked: sel.randomOrder, disabled: creating });
    box.addEventListener('change', () => {
      sel.randomOrder = box.checked;
      // 画面を描き直さず、問題選択と部屋作成の両方に反映する。
      box.ownerDocument.querySelectorAll('#screen-live-host .live-random-order').forEach((input) => {
        input.checked = sel.randomOrder;
      });
    });
    return el('label', { class: 'author-check' }, [
      box, el('span', null, [
        el('strong', { text: 'ランダム出題' }),
        el('br'), el('span', { class: 'muted', text: '部屋を作るたびに、選んだ問題の順番をシャッフルします。' }),
      ]),
    ]);
  }

  function pickCard(ctx) {
    const units = RQ.units.list(ctx.reg, ctx.curriculum).filter((u) => u.ready);
    if (!sel.unitId || !units.some((u) => u.id === sel.unitId)) {
      const cur = ctx.unitId;
      sel.unitId = units.some((u) => u.id === cur) ? cur : units.length > 0 ? units[0].id : null;
    }
    const select = el('select', { class: 'text-input author-select', id: 'live-unit' },
      units.map((u) => el('option', { value: u.id, text: u.title, selected: u.id === sel.unitId })));
    select.addEventListener('change', () => { sel.unitId = select.value; repaint(); });

    const stages = sel.unitId ? ctx.reg.stagesInOrder(sel.unitId) : [];
    const rows = stages.map((stage) => {
      const qs = stageQuestions(sel.unitId, stage);
      const texts = qs.filter((q) => L().kindOf(q) === 'text').length;
      const box = el('input', { type: 'checkbox', checked: sel.stages.indexOf(stage.id) !== -1, disabled: qs.length === 0 });
      box.addEventListener('change', () => toggleStage(sel.unitId, stage, box.checked));
      return el('li', null, [el('label', { class: 'author-check' }, [
        box,
        el('span', { text: stage.title + '（選択式 ' + (qs.length - texts) + ' 問' + (texts > 0 ? '・記述 ' + texts + ' 問' : '') + '）' }),
      ])]);
    });

    return card([
      cardTitle('2. 問題を選ぶ'),
      randomOrderField('live-pick-order'),
      el('label', { class: 'field-label', for: 'live-unit', text: '単元' }),
      units.length > 0 ? select : el('p', { class: 'muted', text: '教材がありません。' }),
      el('p', { class: 'muted', text: 'ステージを選ぶと、その選択式の問題（図から選ぶ問題もふくむ）と、空欄が 1 つの穴埋めの問題（記述）が入ります（線を引く問題・動かす問題と、長い問題は入りません）。' }),
      el('ul', { class: 'live-stage-list' }, rows),
    ]);
  }

  function customCard() {
    const err = errorLine('');
    const kind = draft.kind;
    const kindSelect = el('select', { class: 'text-input author-select', id: 'live-custom-kind' },
      KIND_NAMES.map(([k, name]) => el('option', { value: k, text: name, selected: k === kind })));
    kindSelect.addEventListener('change', () => { draft.kind = kindSelect.value; repaint(); });
    const promptInput = el('textarea', { class: 'text-input author-textarea', id: 'live-custom-prompt', maxlength: L().MAX_PROMPT, rows: 2 });
    promptInput.value = draft.prompt;
    promptInput.addEventListener('input', () => { draft.prompt = promptInput.value; });
    // 選択肢の入力 4 つ（order では「1 番目」〜「4 番目」。上から正しい順）
    const optionInputs = LABELS.slice(0, L().MAX_OPTIONS).map((label, i) => {
      const input = el('input', { class: 'text-input', type: 'text', id: 'live-custom-opt-' + i, autocomplete: 'off', value: draft.options[i] });
      input.addEventListener('input', () => { draft.options[i] = input.value; });
      return el('label', { class: 'author-field live-custom-opt' }, [el('span', { class: 'field-label', text: kind === 'order' ? (i + 1) + ' 番目' : '選択肢 ' + label }), input]);
    });
    const parts = [];
    if (kind === 'multi') {
      // 正解のチェックボックス 4 つ（draft.answers は番号の配列）
      const boxes = LABELS.slice(0, L().MAX_OPTIONS).map((label, i) => {
        const box = el('input', { type: 'checkbox', id: 'live-custom-answers-' + i, checked: draft.answers.indexOf(i) !== -1 });
        box.addEventListener('change', () => {
          draft.answers = draft.answers.filter((x) => x !== i);
          if (box.checked) draft.answers.push(i);
          draft.answers.sort((a, b) => a - b);
        });
        return el('label', { class: 'author-check' }, [box, el('span', { text: label })]);
      });
      parts.push(
        el('div', { class: 'live-custom-opts' }, optionInputs),
        el('div', { class: 'author-field' }, [el('span', { class: 'field-label', text: '正解（あてはまるもの全部）' }), el('div', { class: 'btn-row' }, boxes)]),
      );
    } else if (kind === 'order') {
      parts.push(
        el('p', { class: 'field-label', text: '正しい順に 2〜4 つ' }),
        el('div', { class: 'live-custom-opts' }, optionInputs),
        el('p', { class: 'muted', text: '生徒には順をまぜて出します' }),
      );
    } else if (kind === 'text') {
      // 正解 1 つ＋別解 2 つ（draft.accept）
      draft.accept.forEach((v, i) => {
        const input = el('input', { class: 'text-input', type: 'text', id: 'live-custom-accept-' + i, autocomplete: 'off', maxlength: L().MAX_TEXT_ANSWER, value: v });
        input.addEventListener('input', () => { draft.accept[i] = input.value; });
        parts.push(el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: i === 0 ? '正解' : '別解（なくてもよい）' }), input]));
      });
      parts.push(el('p', { class: 'muted', text: '空白・全角半角・大文字小文字・末尾の「。」はちがっていても正解になります' }));
    } else {
      const answer = el('select', { class: 'text-input author-select', id: 'live-custom-answer' },
        LABELS.slice(0, L().MAX_OPTIONS).map((label, i) => el('option', { value: String(i), text: label, selected: i === draft.answer })));
      answer.addEventListener('change', () => { draft.answer = Number(answer.value); });
      parts.push(
        el('div', { class: 'live-custom-opts' }, optionInputs),
        el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: '正解' }), answer]),
      );
    }
    const add = () => {
      const q = L().customQuestion({
        kind, prompt: draft.prompt, options: draft.options.slice(), answer: draft.answer, answers: draft.answers.slice(), accept: draft.accept.slice(),
      }, sel.customN + 1);
      if (!q) {
        err.textContent = CUSTOM_ERRORS[kind] || CUSTOM_ERRORS.choice;
        return;
      }
      sel.customN++;
      sel.questions.push(q);
      // 形はそのまま、書いた中身だけ消す
      draft.prompt = '';
      draft.options = ['', '', '', ''];
      draft.answer = 0;
      draft.answers = [];
      draft.accept = ['', '', ''];
      repaint();
    };
    return card([
      cardTitle('自分で書く'),
      el('div', { class: 'author-form' }, [
        el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: '出題の形' }), kindSelect]),
        el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: '問題文' }), promptInput]),
      ].concat(parts, [
        button('足す', add, 'btn-block'),
        err,
      ])),
    ]);
  }

  function selectedCard() {
    const items = sel.questions.map((q, i) => el('li', { class: 'live-picked' }, [
      el('span', { class: 'live-picked-text' }, [
        (i + 1) + '. ' + plain(q.prompt) + (q.source === 'custom' ? '（自作）' : ''),
        KIND_TAGS[L().kindOf(q)] ? el('span', { class: 'live-kind', text: KIND_TAGS[L().kindOf(q)] }) : null,
        q.figure ? el('span', { class: 'live-kind', text: '図' }) : null,
      ]),
      button('消す', () => { sel.questions = sel.questions.filter((x) => x.id !== q.id); repaint(); }),
    ]));
    const seconds = el('select', { class: 'text-input author-select', id: 'live-seconds' },
      SECONDS.map((n) => el('option', { value: String(n), text: n + ' 秒', selected: n === sel.seconds })));
    seconds.addEventListener('change', () => { sel.seconds = Number(seconds.value); });
    const title = el('input', { class: 'text-input', type: 'text', id: 'live-title', autocomplete: 'off', maxlength: 40, placeholder: '例: 1 組 光の性質', value: sel.title });
    title.addEventListener('input', () => { sel.title = title.value; });
    return card([
      cardTitle('3. 選んだ問題（' + sel.questions.length + ' 問）'),
      randomOrderField('live-order'),
      items.length > 0 ? el('ol', { class: 'live-picked-list' }, items) : el('p', { class: 'muted', text: 'まだ選んでいません。' }),
      el('div', { class: 'author-form' }, [
        el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: '1 問の秒数' }), seconds]),
        el('label', { class: 'author-field' }, [el('span', { class: 'field-label', text: '題名（なくてもよい）' }), title]),
      ]),
      el('div', { class: 'live-start' }, [
        button(creating ? '部屋を作っています…' : '部屋を作る', createRoom, 'btn-primary btn-block', { disabled: creating || sel.questions.length === 0 }),
        errorLine(setupError),
      ]),
    ]);
  }

  // ---- 部屋 ----

  function codeBox(r) {
    return el('div', { class: 'live-code', 'data-no-ruby': true, 'aria-label': '部屋コード ' + r.code.split('').join(' '), text: r.code });
  }

  // 参加用の URL: このページ（クエリと # を除く）に ?live=<部屋コード>
  function joinUrl(code) {
    const href = String(root.location.href || '');
    return href.split('#')[0].split('?')[0] + '?live=' + code;
  }

  // いまのページの URL が生徒の端末でも開けるか（https: で、localhost でない。判定は js/qr.js の isShareableUrl）
  function shareable() {
    if (!RQ.qr || typeof RQ.qr.isShareableUrl !== 'function') return true;
    return RQ.qr.isShareableUrl(root.location);
  }

  // 参加用の URL の QR コード（入らない長さなら出さない）。SVG は qr.svg が作った文字列だけ
  function qrBox(r) {
    if (!RQ.qr || typeof RQ.qr.encode !== 'function') return null;
    const m = RQ.qr.encode(joinUrl(r.code), { ec: 'M' });
    if (!m) return null;
    const box = H.svgBox(RQ.qr.svg(m, { scale: 8, margin: 4 }), 'live-qr');
    return box;
  }

  // 出題・答え合わせの画面の右上に出す、小さな参加コード（途中から入る人のため）
  function smallCode(r) {
    return el('p', { class: 'live-code-small' }, ['参加コード ', el('span', { 'data-no-ruby': true, text: r.code })]);
  }

  function questionHead(r, s) {
    return el('p', { class: 'live-count', text: (s.index + 1) + ' / ' + r.questions.length + ' 問目' });
  }

  // 選択肢（表示順にア〜）。自由記述と、図の中をタップして答える問題（ラベルは図の中にある）は出さない
  function optionsBox(q) {
    if (L().kindOf(q) === 'text' || q.options.length === 0 || L().isFigurePick(q)) return null;
    return el('div', { class: 'live-options' }, q.options.map((o, i) => el('div', {
      class: 'live-opt ' + OPT_CLASSES[i % OPT_CLASSES.length],
    }, [el('span', { class: 'live-opt-label', text: ['●', '◆', '▲', '■'][i % 4] + ' ' + (LABELS[i] || '') }), el('span', { text: plain(o.text) })])));
  }

  // 問題文の上の小さな印（choice は印なし）
  function kindMark(q) {
    const text = KIND_MARKS[L().kindOf(q)];
    return text ? el('p', { class: 'live-kind', text }) : null;
  }

  // 選択肢 id のラベル（ア〜エ。options の並び＝表示順）
  function labelOf(q, id) {
    const i = q.options.findIndex((o) => o.id === id);
    // 図の中をタップして答える問題は、図に描かれた名前（選択肢の text）がラベル（並び順のア〜クとは限らない）
    if (L().isFigurePick(q)) return i >= 0 ? plain(q.options[i].text) : '?';
    return LABELS[i] || '?';
  }

  // 符号化した答えを表示用の文に（choice「ア」、multi「ア・ウ」、order「ウ → ア → イ」、text はそのまま）
  function answerText(q, value) {
    const v = typeof value === 'string' ? value : '';
    const kind = L().kindOf(q);
    if (kind === 'text') return v;
    const ids = v ? v.split(',') : [];
    return ids.map((id) => labelOf(q, id)).join(kind === 'order' ? ' → ' : '・');
  }

  // 正解の 1 行の文（人数の前まで）。choice は今までどおり「ア 文」（図の中をタップして答える問題はラベルだけ）、text は別解も
  function rightText(q) {
    const kind = L().kindOf(q);
    if (L().isFigurePick(q)) return labelOf(q, q.answer);
    if (kind === 'choice') {
      const ci = q.options.findIndex((o) => o.id === q.answer);
      return (LABELS[ci] || '') + ' ' + plain(ci >= 0 ? q.options[ci].text : '');
    }
    if (kind === 'text') {
      const others = list(q.accept).filter((a) => typeof a === 'string' && a.trim() && a !== q.answer);
      return q.answer + (others.length > 0 ? '（別解: ' + others.join('、') + '）' : '');
    }
    return answerText(q, L().cleanAnswer(q, q.answer) || q.answer);
  }

  function rankTable(rows, highlightPid) {
    return el('table', { class: 'live-rank' }, [
      el('thead', null, [el('tr', null, [el('th', { text: '順位' }), el('th', { text: 'ニックネーム' }), el('th', { class: 'num', text: '得点' })])]),
      el('tbody', null, rows.map((row) => el('tr', { class: row.pid === highlightPid ? 'is-me' : null }, [
        el('td', { text: row.rank + ' 位' }),
        el('td', { 'data-no-ruby': true, text: row.name }),
        el('td', { class: 'num', text: String(row.score) }),
      ]))),
    ]);
  }

  function lobbyCard(r) {
    const d = r.data;
    const names = Object.keys(d.players).map((pid) => d.players[pid])
      .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0))
      .map((p) => el('li', { text: p.name }));
    const qr = qrBox(r);
    return card([
      cardTitle('ロビー' + (d.meta.title ? '（' + d.meta.title + '）' : '')),
      el('div', { class: 'live-invite' }, [qr, el('div', null, [
        el('strong', { text: '参加コード' }), codeBox(r),
      ])]),
      qr ? el('p', { class: 'live-qr-note', text: 'タブレットのカメラでこの QR コードを読むと参加できます。' }) : null,
      qr && !shareable() ? el('p', { class: 'caution', text: UNSHAREABLE }) : null,
      el('p', { text: '生徒はホームの『ライブクイズに参加』でこのコードを入れるか、「QR コードを読む」で読みます。' }),
      el('p', { class: 'live-joined', text: '参加者 ' + names.length + ' 人（' + r.questions.length + ' 問・1 問 ' + d.state.seconds + ' 秒）' }),
      names.length > 0 ? el('ul', { class: 'live-players' }, names) : el('p', { class: 'muted', text: 'まだだれも参加していません。' }),
      errorLine(r.error),
      el('div', { class: 'btn-row' }, [
        button('問題を出す', () => act('start'), 'btn-primary', { disabled: r.busy || names.length === 0 }),
        button('部屋を消してやめる', removeRoom, '', { disabled: r.busy }),
      ]),
    ]);
  }

  function showCard(r) {
    const d = r.data;
    const s = d.state;
    const q = r.questions[s.index];
    if (!q) return errorCard(r, '問題が見つかりません。');
    const left = remaining(r, s);
    r.timerNode = el('span', { class: 'live-timer-num' + (left <= 5 ? ' is-low' : ''), text: String(left) });
    const { answered, total } = answerCounts(d, q);
    return card([
      smallCode(r),
      el('div', { class: 'live-head' }, [questionHead(r, s), el('p', { class: 'live-timer', 'aria-label': '残り時間（秒）' }, [r.timerNode, el('span', { class: 'live-timer-unit', text: '秒' })])]),
      r.timeBar = el('progress', { class: 'live-clock', max: s.seconds, value: left, 'aria-label': '残り時間（秒）' }),
      kindMark(q),
      el('p', { class: 'live-question', text: plain(q.prompt) }),
      q.figure ? figureBox(q.figure) : null,
      optionsBox(q),
      el('p', { class: 'live-joined', text: '答えた人 ' + answered + ' / ' + total + ' 人' }),
      errorLine(r.error),
      el('div', { class: 'btn-row' }, [
        button('答え合わせ', () => act('reveal'), 'btn-primary', { disabled: r.busy }),
        button('ここで終わる', () => act('end'), '', { disabled: r.busy }),
      ]),
    ]);
  }

  function showRanks(r, visible) {
    r.ranksVisible = visible;
    r.ranksAt = null;
    repaint();
    root.scrollTo(0, 0);
  }

  let rankSound = false;
  const rankAvatars = ['poyon', 'nyokki', 'mojari', 'purumo', 'mukuri'];

  function rankNote(i) {
    if (!rankSound || !audio || audio.state !== 'running') return;
    try {
      const start = audio.currentTime;
      const notes = i === 0 ? [83, 86, 91] : [[83], [79], [74], [71], [67]][i];
      notes.forEach((n, k) => tone(audio.destination, start + k * 0.13, n, 0.46, 0.16, 'triangle'));
    } catch (e) { /* 効果音が使えなくても発表を続ける */ }
  }

  function rankNews(rows) {
    const news = [];
    const rise = rows.filter(x => x.change > 0).sort((a, b) => b.change - a.change)[0];
    if (rise) news.push(rise.name + '、' + rise.change + 'つ順位を上げて' + rise.rank + '位に！');
    if (rows.length > 1) {
      const gap = rows[0].score - rows[1].score;
      news.push(gap ? '1位と2位の差は' + gap.toLocaleString('ja-JP') + '点' : '同点で首位！');
    }
    return news.join('　 ') || (rows.length ? '現在のトップは ' + rows[0].name + '！' : '参加者はいません。');
  }

  // 固定の背景と装飾のみ。名前や点数は el の text で挿入する。
  function rankArt(kind) {
    const node = el('span', { class: 'rk-' + kind, 'aria-hidden': 'true' });
    const art = {
      lab: `<svg width="1440" height="810" viewBox="0 0 1440 810">
<defs>
<pattern id="rkl-grid" width="36" height="36" patternUnits="userSpaceOnUse"><path d="M36 0H0V36" stroke="#6cdde4" opacity=".16" fill="none"/></pattern>
<linearGradient id="rkl-liquid" x2="0" y2="1"><stop stop-color="#3ff6cf"/><stop offset="1" stop-color="#138ab7"/></linearGradient>
<radialGradient id="rkl-orb" cx=".32" cy=".24" r=".8"><stop stop-color="#c3fffc"/><stop offset=".48" stop-color="#4bdaca"/><stop offset="1" stop-color="#10899f"/></radialGradient>
<g id="rkl-chem" stroke="#55cfdb" stroke-width="3" fill="none"><path d="M0 0l35-20 35 20v40L35 60 0 40ZM70 0l35-20 35 20v40l-35 20-35-20M35 60v40l-35 20-35-20V60L0 40M105-20v-40l35-20M140 40l35 20"/><g fill="#66e0d8"><circle r="6"/><circle cx="105" cy="-20" r="6"/><circle cx="35" cy="100" r="6"/><circle cx="140" cy="40" r="6"/></g></g>
</defs>
<rect width="1440" height="810" fill="url(#rkl-grid)"/>
<g opacity=".34"><use href="#rkl-chem" transform="translate(25 122) rotate(-14)"/><use href="#rkl-chem" transform="translate(1302 419) rotate(-15)"/><use href="#rkl-chem" transform="translate(77 465) scale(.65)"/><use href="#rkl-chem" transform="translate(1150 53)"/></g>
<g transform="translate(78 333) rotate(-14)" opacity=".85">
<g stroke="#7af1ea" stroke-width="3.4" fill="none"><ellipse rx="90" ry="32"/><ellipse rx="90" ry="32" transform="rotate(60)"/><ellipse rx="90" ry="32" transform="rotate(120)"/></g>
<circle r="19" fill="url(#rkl-orb)"/><g fill="#fff3a1"><circle cx="90" r="7"/><circle cx="-45" cy="-78" r="7"/><circle cx="-45" cy="78" r="7"/></g></g>
<g transform="translate(1351 245) rotate(15)" stroke-linejoin="round" stroke-linecap="round">
<path d="M-20-70V-22L-68 61Q-78 83-53 83H53Q78 83 68 61L20-22V-70Z" stroke="#a5f1ff" stroke-width="6" fill="#bbffff" fill-opacity=".12"/>
<path d="M-37 25Q-16 13 5 22T38 27L60 65Q65 74 51 74H-51Q-65 74-60 65Z" fill="url(#rkl-liquid)"/>
<path d="M-26-72H26" stroke="#c2faff" stroke-width="10"/><path d="M-9-53V-26M18 5h15M26 19h16M35 34h15" stroke="#a5f1ff" stroke-width="4"/>
<g fill="#8effe6"><circle cy="-106" cx="-10" r="9"/><circle cy="-130" cx="12" r="5"/><circle cx="4" cy="-26" r="5"/><circle cy="3" cx="-6" r="9"/><circle cy="49" cx="-28" r="7"/><circle cy="60" cx="-8" r="4"/></g></g>
<g transform="translate(88 617) rotate(32)" stroke-linecap="round">
<path d="M-44-108C-44-32 44-41 44 5S-44 42-44 114M44-108C44-32-44-41-44 5S44 42 44 114" fill="none" stroke="#70e8e0" opacity=".75" stroke-width="7"/>
<path d="M-40-94H40M-33-75H33M-23-55H23M-24-24H24M-39-5H39M-40 14H40M-26 33H26M-15 62H15M-33 82H33M-40 102H40" stroke="#7fbfff" opacity=".64" stroke-width="4"/></g>
<g transform="translate(1348 593) rotate(16)" opacity=".9"><path d="M-60 50L0 0 60 50" fill="none" stroke="#95d1ee" stroke-width="14"/><circle r="35" fill="url(#rkl-orb)"/><circle cx="-60" cy="50" r="21" fill="#a6ccf7"/><circle cx="60" cy="50" r="21" fill="#a6ccf7"/></g>
</svg>`,
      trophy: `<svg width="80" height="86" viewBox="0 0 90 94"><defs><linearGradient id="rkl-cup"><stop stop-color="#ffae19"/><stop offset=".43" stop-color="#fff296"/><stop offset="1" stop-color="#f69a12"/></linearGradient></defs><path d="M23 20H8Q9 44 30 45M67 20H82Q81 44 60 45" stroke="#ffbd36" fill="none" stroke-width="7"/><path d="M19 12H71Q70 53 50 58V68L64 74V80H26V74L40 68V58Q20 53 19 12" fill="url(#rkl-cup)"/><path d="M19 12H71M26 80H64" stroke="#ffe894" stroke-width="7" stroke-linecap="round"/><path fill="#c67708" d="M45 20l4 9 11 1-8 7 2 11-9-6-9 6 2-11-8-7 11-1Z"/></svg>`,
      crown: `<svg  width="67" viewBox="0 0 70 57"><path d="M5 14L23 25L35 6L47 25L65 14L57 45H13Z" fill="#ffca32" stroke="#fff2a0" stroke-width="3"/><path d="M15 51H55" stroke="#ffb31c" stroke-linecap="round" stroke-width="7"/><g fill="#fff1a2"><circle cx="5" cy="13" r="5"/><circle cx="35" cy="6" r="5"/><circle cx="65" cy="13" r="5"/></g><path d="M35 24l6 8-6 8-6-8Z" fill="#f05a4a"/></svg>`,
      flask: `<svg width="28" height="31" viewBox="0 0 24 26"><path d="M8 2h8m-6 0v8L3 21q-1 3 3 3h12q4 0 3-3L14 10V2" stroke="white" fill="none" stroke-width="2.2" stroke-linecap="round"/><path d="M9 14h6l4 8H5z" fill="#67ebc5"/></svg>`,
    };
    node.innerHTML = art[kind];
    return node;
  }

  function rankingCard(r) {
    const i = r.data.state.index;
    const rows = r.topRows;
    const last = i + 1 >= r.questions.length;
    const flash = el('div', { class: 'rk-flash', 'aria-live': 'polite' });
    const party = el('div', { class: 'rk-party', 'aria-hidden': 'true' });
    const slots = rows.map((x, pos) => {
      const shift = x.change == null || x.change === 0 ? '―' :
        (x.change > 0 ? '▲ ' : '▼ ') + Math.abs(x.change);
      return el('li', { class: 'rk-slot' }, [
        el('div', { class: 'rk-row' + (x.rank === 1 ? ' gold' : '') }, [
          x.rank === 1 ? rankArt('crown') : null,
          el('div', { class: 'rk-rank' }, [String(x.rank), el('small', { text: '位' })]),
          el('img', { src: 'assets/avatars/jump/' + rankAvatars[pos] + '.png', alt: '' }),
          el('span', { class: 'rk-name' + (Array.from(x.name).length > 8 ? ' long' : ''), text: x.name }),
          el('span', { class: 'rk-shift' + (x.change > 0 ? ' rise' : ''), text: shift }),
          el('span', { class: 'rk-gain', text: '+ ' + x.gain.toLocaleString('ja-JP') }),
          el('span', { class: 'rk-total' }, [x.score.toLocaleString('ja-JP'), el('small', { text: '点' })]),
        ]),
      ]);
    });
    const effects = button('', () => {
      rankSound = !rankSound;
      if (rankSound) {
        unlockMusic(true);
        rankNote(2);
      }
      updateSound();
    });
    function updateSound() {
      effects.textContent = '♪　効果音 ' + (rankSound ? 'オン' : 'オフ');
      effects.setAttribute('aria-pressed', String(rankSound));
    }
    updateSound();
    const reduced = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const replay = button('もう一度発表', () => playing ? finish() : announce());
    const back = button('答え合わせに戻る', () => showRanks(r, false), 'rk-back');
    const next = button(last ? '最終結果を見る' : '次の問題', () => { finish(); act('next'); }, 'rk-next');
    const error = errorLine('');
    const panel = el('div', { class: 'rk-stage' }, [
      rankArt('lab'), party,
      el('div', { class: 'rk-header' }, [
        el('div', null, [rankArt('flask'), '理科クエスト', el('small', { text: 'ライブクイズ' })]),
        el('div', { text: '第 ' + (i + 1) + ' 問終了　／　全 ' + r.questions.length + ' 問　　参加者 ' + r.rankMap.size + ' 人' }),
      ]),
      el('h2', null, [rankArt('trophy'), '総合ランキング', el('em', { text: 'TOP 5' })]),
      el('div', { class: 'rk-board' }, [
        el('div', { class: 'rk-labels' }, ['順位', '', 'ニックネーム', '順位の変化', '今回の得点', '合計得点'].map(t => el('span', { text: t }))),
        el('ol', null, slots), flash,
      ]),
      error,
      el('div', { class: 'rk-footer' }, [back, effects, replay, next]),
    ]);
    const timers = [];
    let playing = false;
    function stop() {
      timers.splice(0).forEach(clearTimeout);
      playing = false;
    }
    function finish() {
      stop();
      slots.forEach(slot => slot.classList.remove('waiting'));
      replay.textContent = 'もう一度発表';
      flash.textContent = rankNews(rows);
    }
    function announce() {
      stop();
      party.replaceChildren();
      if (!rows.length || reduced) { finish(); return; }
      playing = true;
      replay.textContent = '全員を表示';
      flash.textContent = rows[rows.length - 1].rank > 1 ? rows[rows.length - 1].rank + ' 位から順に発表します' : '第 1 位は…';
      slots.forEach(slot => slot.classList.add('waiting'));
      const ranks = [...new Set(rows.map(x => x.rank))].reverse();
      ranks.forEach((rank, k) => {
        timers.push(setTimeout(() => {
          rows.forEach((x, n) => { if (x.rank === rank) slots[n].classList.remove('waiting'); });
          rankNote(rank - 1);
          if (rank === 1) {
            finish();
            for (let n = 0; n < 78; n++) {
              const piece = el('i');
              piece.style.left = (n % 2 ? 100 - Math.random() * 12 : Math.random() * 12) + '%';
              piece.style.top = (12 + Math.random() * 73) + '%';
              piece.style.transform = 'rotate(' + Math.random() * 180 + 'deg)';
              party.append(piece);
            }
          } else if (k === ranks.length - 2) flash.textContent = '第 1 位は…';
        }, 350 + k * 650 + (rank === 1 && k ? 550 : 0)));
      });
    }
    function update() {
      back.disabled = next.disabled = replay.disabled = r.busy;
      error.textContent = r.error || (r.conn === 'gave-up' ? r.connError : r.conn === 'reconnecting' ? RECONNECTING : '');
    }
    update();
    announce();
    return { panel, stop, update, index: i, room: r };
  }

  function podium(rows) {
    return el('div', { class: 'live-podium' }, rows.slice(0, 3).map((p) =>
      el('div', { class: 'live-place place-' + p.rank }, [
        el('strong', { text: p.rank + ' 位' }),
        el('span', { 'data-no-ruby': true, text: p.name }),
        el('span', { text: p.score + ' 点' }),
      ])));
  }

  function countdown(r) {
    return 'あと ' + Math.max(1, Math.ceil((r.ranksAt - Date.now()) / 1000)) + ' 秒でランキングへ';
  }

  // 固定の水分子モデル。問題文や回答の文字列は SVG に埋め込まない。
  function waterModel() {
    const box = el('div', { class: 'ht-water' });
    box.innerHTML = `<svg width="340" height="177" viewBox="0 0 340 177" aria-label="水素原子2個と酸素原子1個の水分子モデル">
<defs><radialGradient id="ht-red" cx=".34" cy=".23" r=".8"><stop stop-color="#ffb3a3"/><stop offset=".47" stop-color="#fe6257"/><stop offset="1" stop-color="#b82c3c"/></radialGradient><radialGradient id="ht-white" cx=".33" cy=".2" r=".84"><stop stop-color="#fff"/><stop offset=".5" stop-color="#f0f8ff"/><stop offset="1" stop-color="#b2cbdc"/></radialGradient></defs>
<ellipse cx="170" cy="162" rx="112" ry="9" fill="#003c363d"/><path d="M87 123L170 59L253 123" stroke="#a9c4cf" fill="none" stroke-width="21"/><circle cx="170" cy="59" r="54" fill="url(#ht-red)"/><g fill="url(#ht-white)"><circle cx="87" cy="123" r="35"/><circle cx="253" cy="123" r="35"/></g><g font-family="Arial" font-weight="bold" text-anchor="middle"><text x="170" y="76" fill="white" font-size="48">O</text><g fill="#173952" font-size="30"><text x="87" y="134">H</text><text x="253" y="134">H</text></g></g></svg>`;
    return box;
  }

  function solutionPanel(q, ctx) {
    const figurePick = L().isFigurePick(q);
    const i = L().kindOf(q) === 'choice' && !figurePick ? q.options.findIndex(o => o.id === q.answer) : -1;
    const answer = i < 0 ? rightText(q) : plain(q.options[i].text);
    const source = q.source === 'content' && ctx.reg && ctx.reg.problem ? ctx.reg.problem(q.id) : null;
    const water = !q.figure && /^(H₂O|H2O)$/.test(answer.trim());
    const explanation = source && typeof source.explanation === 'string' ? plain(source.explanation)
      : water ? '水素原子 2 個と酸素原子 1 個' : '';
    return el('section', { class: 'ht-answer' }, [
      el('h3', { text: '○ 正解' }),
      el('div', { class: 'ht-key' + (answer.length > 8 ? ' long' : '') }, [
        i < 0 ? null : el('b', { class: OPT_CLASSES[i % 4], text: LABELS[i] }),
        el('span', { text: answer }),
      ]),
      q.figure ? figureBox(q.figure, figurePick ? { highlightRegion: q.answer } : {}) : water ? waterModel() : null,
      explanation ? el('p', { text: explanation }) : null,
    ]);
  }

  function distribution(q, d) {
    const players = Object.keys(d.players);
    const answers = d.answers[q.id] || {};
    const valid = Object.create(null);
    players.forEach(pid => { if (answers[pid]) valid[pid] = answers[pid]; });
    const t = L().tally(q, valid);
    const kind = L().kindOf(q);
    const pick = L().isFigurePick(q);
    const choices = kind === 'choice' || kind === 'multi';
    const right = (L().cleanAnswer(q, q.answer) || '').split(',');
    const rows = choices ? q.options.map((o, i) => ({
      name: plain(o.text), count: t.counts[o.id] || 0, correct: right.includes(o.id),
      badge: pick ? null : ['●','◆','▲','■'][i % 4] + ' ' + LABELS[i],
    })) : list(t.groups).slice(0, TOP).map(g => ({
      name: answerText(q, g.value), count: g.count, correct: g.correct,
    }));
    const bars = rows.map((row, i) => {
      const bar = el('div', { class: 'ht-fill' });
      bar.style.width = (t.total ? row.count / t.total * 100 : 0) + '%';
      return el('div', { class: 'ht-row' + (row.correct ? ' right' : '') + (row.badge ? '' : ' no-label') }, [
        row.badge ? el('b', { class: 'ht-tag ' + OPT_CLASSES[i % 4], text: row.badge }) : null,
        el('span', { text: row.name + (row.correct ? ' ○' : '') }),
        el('div', { class: 'ht-track', 'aria-hidden': 'true' }, [bar]),
        el('strong', null, [String(row.count), el('small', { text: ' 人' })]),
      ]);
    });
    return el('section', { class: 'ht-dist' }, [
      el('div', { class: 'ht-line' }, [
        el('h3', { text: choices ? 'みんなの回答' : 'みんなの回答（上位 5 件）' }),
        el('span', { text: players.length + ' 人中 ' + t.total + ' 人が回答' }),
      ]),
      kind === 'multi' ? el('small', { text: '複数選択・正解はすべての選択が一致した人' }) : null,
      kind === 'order' ? optionsBox(q) : null,
      el('div', { class: 'ht-bars' + (rows.some(row => row.name.length > 5) ? ' wide' : '') }, bars.length ? bars : ['回答はありません']),
      el('div', { class: 'ht-line ht-summary' }, [
        el('strong', null, ['正解率　', el('b', { text: t.total ? Math.round(100 * t.correctCount / t.total) + '%' : '―' })]),
        el('span', { text: '正解 ' + t.correctCount + ' 人 ／ 不正解 ' + (t.total - t.correctCount) + ' 人'
          + (players.length > t.total ? ' ／ 未回答 ' + (players.length - t.total) + ' 人' : '') }),
      ]),
    ]);
  }

  function revealCard(r, ctx) {
    const s = r.data.state;
    const q = r.questions[s.index];
    if (!q) return errorCard(r, '問題が見つかりません。');
    const ready = r.rankedIndex === s.index;
    const fail = r.scoreFail && r.scoreFail.index === s.index ? r.scoreFail : null;
    r.clockLabel = el('span', { class: 'ht-status', text: !ready ? (fail ? '集計できませんでした' : '集計中…')
      : r.ranksAt ? countdown(r) : '正解を表示中' });
    return el('div', { class: 'ht-review' + (q.figure || q.prompt.length > 45 ? ' compact' : '') }, [
      el('div', { class: 'ht-nav' }, [
        button('理科クエスト', () => ctx.go('teacher'), 'ht-home', { 'aria-label': '先生画面に戻る' }),
        el('span', { text: 'ライブクイズ　／　答え合わせ' }),
        el('strong', { text: '参加コード　' + r.code }),
      ]),
      connLine(r),
      el('div', { class: 'ht-heading' }, [
        el('span', { text: '第 ' + (s.index + 1) + ' 問 ／ 全 ' + r.questions.length + ' 問' }),
        el('h2', { text: plain(q.prompt) }),
      ]),
      el('div', { class: 'ht-columns' }, [solutionPanel(q, ctx), distribution(q, ready && r.reviewData && r.reviewData.index === s.index ? r.reviewData.data : r.data)]),
      fail ? errorLine(fail.message + '。「もう一度」を押してください。') : null,
      errorLine(r.error),
      el('div', { class: 'ht-footer' }, [
        r.clockLabel,
        ready ? button(r.ranksAt ? '正解を表示したままにする' : '5 秒後にランキングへ', () => {
          r.ranksAt = r.ranksAt ? null : Date.now() + 5000;
          repaint();
        }, '', { disabled: r.busy }) : null,
        fail || (!ready && !r.busy) ? button('もう一度', retryScores, 'btn-primary', { disabled: r.busy })
          : button('ランキングを見る', () => showRanks(r, true), 'btn-primary', { disabled: r.busy || !ready }),
      ]),
    ]);
  }

  function csvCell(value) {
    let s = value === null || value === undefined ? '' : String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(rows) {
    const lines = [['順位', 'ニックネーム', '得点']].concat(rows.map((x) => [x.rank, x.name, x.score]));
    return '﻿' + lines.map((cols) => cols.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }

  function endedCard(r, ctx) {
    const rows = L().leaderboard(r.data.players);
    const now = new Date();
    return card([
      cardTitle('最終結果' + (r.data.meta.title ? '（' + r.data.meta.title + '）' : '')),
      podium(rows),
      rows.length > 0 ? rankTable(rows) : el('p', { class: 'muted', text: '参加者はいませんでした。' }),
      errorLine(r.error),
      el('div', { class: 'btn-row' }, [
        button('CSV で書き出す', () => {
          const name = 'rika-quest-live-' + r.code + '-' + now.getFullYear() + pad2(now.getMonth() + 1) + pad2(now.getDate()) + '.csv';
          H.downloadText(name, toCsv(rows));
          ctx.message(name + ' を書き出しました。', 'ok');
        }, '', { disabled: rows.length === 0 }),
        button('終了して部屋を消す', removeRoom, 'btn-primary', { disabled: r.busy }),
      ]),
    ]);
  }

  function errorCard(r, text) {
    return card([cardTitle('ライブクイズ'), errorLine(text), errorLine(r.error), button('準備に戻る', forgetRoom, 'btn-block')]);
  }

  function roomView(r, ctx) {
    r.timerNode = null;
    if (r.gone) return [card([cardTitle('部屋がありません'), el('p', { text: '部屋が消されました（またはデータベースから見つかりません）。' }), button('準備に戻る', forgetRoom, 'btn-primary btn-block')])];
    const phase = r.data.state.phase;
    // 出題・答え合わせでは参加コードを card の右上に出すので、ここは参加者の人数だけ
    const players = '参加者 ' + Object.keys(r.data.players).length + ' 人';
    const head = phase === 'lobby' ? null
      : phase === 'show' || phase === 'reveal' ? el('p', { class: 'muted live-room-line', text: players })
        : el('p', { class: 'muted live-room-line' }, ['部屋コード ', el('span', { 'data-no-ruby': true, text: r.code }), '・' + players]);
    let body;
    if (phase === 'show') body = showCard(r);
    else if (phase === 'ended') body = endedCard(r, ctx);
    else body = lobbyCard(r);
    return [head, connLine(r), phase === 'ended' ? null : musicButton(r), body];
  }

  // ---- 画面 ----

  function renderLiveHost(section, ctx) {
    section.setAttribute('data-no-ruby', '');
    if (!ctx.state.teacherUnlocked) { ctx.go('teacher'); return; }
    const mine = ++renderSeq;
    const isCurrent = () => mine === renderSeq && ctx.state.screen === 'live-host' && !!ctx.state.teacherUnlocked;

    let previousPhase = null;
    let ranking = null;
    function paint() {
      if (!isCurrent()) return;
      syncMusic(room);
      // 回答数の更新では位置を保ち、次の画面では先頭から見せる。
      const phase = room && room.data ? room.data.state.phase : null;
      const y = phase && phase !== previousPhase ? 0 : root.scrollY;
      previousPhase = phase;
      const reviewing = phase === 'reveal' && !room.gone;
      // 配信のたびに発表を最初から再生しない。
      if (reviewing && room.ranksVisible && room.rankedIndex === room.data.state.index) {
        if (ranking && ranking.room === room && ranking.index === room.rankedIndex) {
          ranking.update();
          return;
        }
        if (ranking) ranking.stop();
        ranking = rankingCard(room);
        section.replaceChildren(ranking.panel);
        root.scrollTo(0, 0);
        return;
      }
      if (ranking) { ranking.stop(); ranking = null; }
      const children = reviewing ? [] : [H.topBar('ライブクイズ（先生）', '先生画面', () => ctx.go('teacher'))];
      if (reviewing) {
        children.push(revealCard(room, ctx));
      } else if (room) {
        children.push(...roomView(room, ctx));
      } else {
        children.push(setupCard(ctx));
        if (LD().normalizeUrl(ctx.live.dbUrl())) children.push(pickCard(ctx), customCard(), selectedCard());
      }
      section.replaceChildren(...children.filter(Boolean));
      root.scrollTo(0, y);
    }

    active = { ctx, isCurrent, paint };
    if (room && !room.gone) startWatch(room);
    if (ticker) clearInterval(ticker);
    ticker = setInterval(tick, TICK_MS);
    paint();

    // 画面を離れたら受信と時計を止める（部屋はそのまま。戻ってきたらつなぎ直す）
    return function cleanup() {
      if (ranking) ranking.stop();
      stopMusic();
      if (ticker) { clearInterval(ticker); ticker = null; }
      stopWatch(room);
      if (room) room.timerNode = null;
    };
  }

  RQ.ui.screens['live-host'] = renderLiveHost;
  RQ.ui.renderLiveHost = renderLiveHost;
  // 先生が画面を離れても部屋の操作に必要な情報はこのページだけにある。
  RQ.ui.hasLiveRoom = () => creating || !!(room && !room.gone);
})(typeof globalThis !== 'undefined' ? globalThis : this);
