// tests/tutor.test.js — ひかりボードの盤を解説の場所に出すための計算（js/tutor.js）
const test = require('node:test'); const assert = require('node:assert/strict');
const T = require('../js/tutor.js');

const TABLE = {
  BOARDS: { 'reflect': '反射', 'mirror-image': '鏡の像', 'lens': '凸レンズ' },
  STAGES: {
    's-1': ['reflect'],
    's-2': ['reflect', 'mirror-image'],
    's-dup': ['lens', 'reflect', 'lens'],
    's-unknown': ['nothing', 'reflect', 'constructor', 'toString'],
    's-types': [1, null, 'lens', ['reflect'], { id: 'reflect' }],
    's-empty': [],
    's-string': 'reflect',
    's-object': { 0: 'reflect', length: 1 },
  },
};
const BASE = 'https://example.com/katekyo/';
const ORIGIN = 'https://example.com';
const LIMITS = { minHeightPx: 420, maxHeightPx: 2400, defaultHeightPx: 640 };

// ---- boardsFor ----

test('boardsFor: 対応表の順に { id, title } を返す', () => {
  assert.deepEqual(T.boardsFor(TABLE, 's-1'), [{ id: 'reflect', title: '反射' }]);
  assert.deepEqual(T.boardsFor(TABLE, 's-2'), [{ id: 'reflect', title: '反射' }, { id: 'mirror-image', title: '鏡の像' }]);
});

test('boardsFor: table・stageId が正しくない、対応がない → []', () => {
  [null, undefined, 'x', 1, [], {}, { BOARDS: {} }, { STAGES: {} }, { BOARDS: null, STAGES: {} }, { BOARDS: {}, STAGES: [] }]
    .forEach((table) => assert.deepEqual(T.boardsFor(table, 's-1'), [], JSON.stringify(table)));
  [null, undefined, 1, {}, ['s-1'], '', 's-none'].forEach((id) => assert.deepEqual(T.boardsFor(TABLE, id), [], String(id)));
});

test('boardsFor: constructor・__proto__ などのステージ id で誤って当たらない', () => {
  ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'].forEach((id) => {
    assert.deepEqual(T.boardsFor(TABLE, id), [], id);
  });
});

test('boardsFor: STAGES の値が配列でない → []。空の配列 → []', () => {
  assert.deepEqual(T.boardsFor(TABLE, 's-string'), []);
  assert.deepEqual(T.boardsFor(TABLE, 's-object'), []);
  assert.deepEqual(T.boardsFor(TABLE, 's-empty'), []);
});

test('boardsFor: BOARDS にない id・文字列でない id・重複した id は取りのぞく', () => {
  assert.deepEqual(T.boardsFor(TABLE, 's-unknown'), [{ id: 'reflect', title: '反射' }]);
  assert.deepEqual(T.boardsFor(TABLE, 's-types'), [{ id: 'lens', title: '凸レンズ' }]);
  assert.deepEqual(T.boardsFor(TABLE, 's-dup'), [{ id: 'lens', title: '凸レンズ' }, { id: 'reflect', title: '反射' }]);
});

// ---- boardUrl / originOf ----

test('boardUrl: board と embed=1 を付ける。元の URL のクエリとハッシュは捨てる', () => {
  assert.equal(T.boardUrl(BASE, 'reflect'), 'https://example.com/katekyo/?board=reflect&embed=1');
  assert.equal(T.boardUrl('https://example.com/katekyo/?x=1&board=zzz#top', 'mirror-image'), 'https://example.com/katekyo/?board=mirror-image&embed=1');
  assert.equal(T.boardUrl('http://127.0.0.1:8080/katekyo/index.html', 'a1'), 'http://127.0.0.1:8080/katekyo/index.html?board=a1&embed=1');
});

test('boardUrl: http(s) の正しい URL でない → null', () => {
  ['javascript:alert(1)', 'data:text/html,<p>x</p>', 'file:///C:/x/index.html', 'ftp://example.com/', 'katekyo/', '/katekyo/', '', '   ', 'https://', null, undefined, 1, {}]
    .forEach((base) => assert.equal(T.boardUrl(base, 'reflect'), null, String(base)));
});

test('boardUrl: 盤の id が決まりに合わない（/・空白・大文字・41 文字・空・文字列でない）→ null', () => {
  ['a/b', '../x', 'a b', ' reflect', 'reflect ', 'Reflect', 'a_b', 'a?b', 'a&embed=0', 'はんしゃ', '', 'a'.repeat(41), 'reflect\n', null, undefined, 1, ['reflect']]
    .forEach((id) => assert.equal(T.boardUrl(BASE, id), null, String(id)));
  assert.equal(T.boardUrl(BASE, 'a'.repeat(40)), BASE + '?board=' + 'a'.repeat(40) + '&embed=1');
  assert.equal(T.boardUrl(BASE, '0'), BASE + '?board=0&embed=1');
});

test('originOf: origin を返す。http(s) の正しい URL でなければ null', () => {
  assert.equal(T.originOf(BASE), ORIGIN);
  assert.equal(T.originOf('https://example.com:8443/a/b?c#d'), 'https://example.com:8443');
  assert.equal(T.originOf('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  ['javascript:alert(1)', 'file:///x', 'katekyo/', '', null, undefined, 1].forEach((u) => assert.equal(T.originOf(u), null, String(u)));
});

// ---- parseMessage ----

const msg = (over) => Object.assign({ source: 'hikari-board', type: 'ready', board: 'reflect', height: 700 }, over);

test('parseMessage: ready・size・error を { type, board, height } にする', () => {
  assert.deepEqual(T.parseMessage(msg(), ORIGIN, ORIGIN), { type: 'ready', board: 'reflect', height: 700 });
  assert.deepEqual(T.parseMessage(msg({ type: 'size', height: 900 }), ORIGIN, ORIGIN), { type: 'size', board: 'reflect', height: 900 });
  assert.deepEqual(T.parseMessage(msg({ type: 'error', board: null, height: null }), ORIGIN, ORIGIN), { type: 'error', board: null, height: null });
  assert.deepEqual(T.parseMessage({ source: 'hikari-board', type: 'error' }, ORIGIN, ORIGIN), { type: 'error', board: null, height: null });
});

test('parseMessage: origin がちがう → null（期待する origin が null のときも）', () => {
  assert.equal(T.parseMessage(msg(), 'https://evil.example', ORIGIN), null);
  assert.equal(T.parseMessage(msg(), 'http://example.com', ORIGIN), null);
  assert.equal(T.parseMessage(msg(), 'https://example.com:8443', ORIGIN), null);
  assert.equal(T.parseMessage(msg(), 'null', ORIGIN), null);
  assert.equal(T.parseMessage(msg(), null, null), null);
  assert.equal(T.parseMessage(msg(), undefined, undefined), null);
});

test('parseMessage: data がオブジェクトでない・source がちがう・知らない type → null', () => {
  [null, undefined, 'ready', 1, true, [], [msg()]].forEach((data) => assert.equal(T.parseMessage(data, ORIGIN, ORIGIN), null, String(data)));
  [undefined, null, '', 'Hikari-Board', 'rika-quest', 1].forEach((source) => assert.equal(T.parseMessage(msg({ source }), ORIGIN, ORIGIN), null, String(source)));
  [undefined, null, '', 'Ready', 'close', 'offline-ready', 1, 'constructor'].forEach((type) => assert.equal(T.parseMessage(msg({ type }), ORIGIN, ORIGIN), null, String(type)));
});

test('parseMessage: board は文字列ならそのまま、ほかは null', () => {
  assert.equal(T.parseMessage(msg({ board: '' }), ORIGIN, ORIGIN).board, '');
  [null, undefined, 1, {}, ['reflect']].forEach((board) => assert.equal(T.parseMessage(msg({ board }), ORIGIN, ORIGIN).board, null));
});

test('parseMessage: height は有限の正の数なら整数に切り上げ、ほかは null', () => {
  const h = (height) => T.parseMessage(msg({ height }), ORIGIN, ORIGIN).height;
  assert.equal(h(700), 700);
  assert.equal(h(700.2), 701);
  assert.equal(h(0.1), 1);
  [NaN, -1, -0.5, 0, Infinity, -Infinity, '700', null, undefined, {}, [700], true].forEach((v) => assert.equal(h(v), null, String(v)));
});

// ---- frameHeight ----

test('frameHeight: null・正しくない値は既定の高さ、ほかは min〜max に収める', () => {
  [null, undefined, NaN, Infinity, -Infinity, -10, 0, '700', {}].forEach((v) => assert.equal(T.frameHeight(v, LIMITS), 640, String(v)));
  assert.equal(T.frameHeight(700, LIMITS), 700);
  assert.equal(T.frameHeight(1, LIMITS), 420);
  assert.equal(T.frameHeight(419, LIMITS), 420);
  assert.equal(T.frameHeight(420, LIMITS), 420);
  assert.equal(T.frameHeight(2400, LIMITS), 2400);
  assert.equal(T.frameHeight(2401, LIMITS), 2400);
  assert.equal(T.frameHeight(100000, LIMITS), 2400);
});

// ---- canTry ----

test('canTry: 一度も失敗していなければ true', () => {
  [null, undefined, NaN, '1000', {}].forEach((failedAt) => assert.equal(T.canTry(failedAt, 5000, 60000), true, String(failedAt)));
});

test('canTry: 失敗から retryAfterMs たつまでは false、ちょうどたったら true', () => {
  assert.equal(T.canTry(1000, 1000, 60000), false);
  assert.equal(T.canTry(1000, 1001, 60000), false);
  assert.equal(T.canTry(1000, 60999, 60000), false);
  assert.equal(T.canTry(1000, 61000, 60000), true);
  assert.equal(T.canTry(1000, 61001, 60000), true);
  assert.equal(T.canTry(0, 0, 60000), false);
});

test('canTry: 時計が戻った（now < failedAt）ら true', () => {
  assert.equal(T.canTry(1000, 999, 60000), true);
  assert.equal(T.canTry(1000, 0, 60000), true);
});

test('keepsCards: KEEP_CARDS にあるステージだけ true。表やステージ id が正しくなければ false', () => {
  const t = { KEEP_CARDS: ['s-1'] };
  assert.equal(T.keepsCards(t, 's-1'), true);
  assert.equal(T.keepsCards(t, 's-2'), false);
  assert.equal(T.keepsCards(t, 123), false);
  assert.equal(T.keepsCards({}, 's-1'), false);
  assert.equal(T.keepsCards({ KEEP_CARDS: 's-1' }, 's-1'), false);
  assert.equal(T.keepsCards(null, 's-1'), false);
});
