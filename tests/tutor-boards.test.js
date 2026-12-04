// tests/tutor-boards.test.js — ひかりボードの盤とステージの対応表（content/tutor-boards.js）
// 全単元を登録した registry で、対応表のステージ id と盤の id を確かめる。
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const path = require('node:path');
const cr = require('../js/content-registry.js');
const tutor = require('../js/tutor.js');
const config = require('../js/config.js');
const table = require('../content/tutor-boards.js');

const CONTENT_DIR = path.join(__dirname, '..', 'content');
// 単元でないファイル（tests/content-all.test.js と同じ）
const NOT_UNITS = ['curriculum.js', 'readings.js', 'tutor-boards.js'];
const files = fs.readdirSync(CONTENT_DIR).filter(f => f.endsWith('.js') && !NOT_UNITS.includes(f)).sort();
const reg = cr.createRegistry();
files.forEach(f => reg.register(require(path.join(CONTENT_DIR, f)).unit));

const BOARD_ID_RE = /^[a-z0-9-]{1,40}$/;
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const stageIds = Object.keys(table.STAGES);
const boardIds = Object.keys(table.BOARDS);

test('対応表は BOARDS と STAGES を持ち、どちらも 1 つ以上ある', () => {
  assert.ok(table.BOARDS && typeof table.BOARDS === 'object' && !Array.isArray(table.BOARDS));
  assert.ok(table.STAGES && typeof table.STAGES === 'object' && !Array.isArray(table.STAGES));
  assert.ok(boardIds.length >= 1);
  assert.ok(stageIds.length >= 1);
});

test('STAGES のすべてのステージ id が実在し、lessons が 1 枚以上ある', () => {
  stageIds.forEach((id) => {
    const stage = reg.stage(id);
    assert.ok(stage, 'ステージ ' + id + ' がない');
    assert.ok(Array.isArray(stage.lessons) && stage.lessons.length >= 1, 'ステージ ' + id + ' に lessons がない');
  });
});

test('STAGES の値は空でない配列で、すべての盤の id が BOARDS にあり、同じステージの中に重複がない', () => {
  stageIds.forEach((id) => {
    const list = table.STAGES[id];
    assert.ok(Array.isArray(list) && list.length >= 1, id + ' の値が空でない配列でない');
    list.forEach((b) => {
      assert.equal(typeof b, 'string', id + ' の盤の id が文字列でない');
      assert.ok(has(table.BOARDS, b), id + ' の盤 ' + b + ' が BOARDS にない');
    });
    assert.equal(new Set(list).size, list.length, id + ' の中に同じ盤がある');
    // 画面が使う形（boardsFor）でも、同じ並びで出る
    assert.deepEqual(tutor.boardsFor(table, id).map((b) => b.id), list);
  });
});

test('BOARDS の id は決まり（a-z・0-9・- の 1〜40 文字）に合い、名前は空でない文字列。盤の URL を作れる', () => {
  boardIds.forEach((id) => {
    assert.match(id, BOARD_ID_RE);
    assert.equal(typeof table.BOARDS[id], 'string');
    assert.ok(table.BOARDS[id].trim() !== '', id + ' の名前が空');
    assert.equal(tutor.boardUrl(config.tutor.url, id), config.tutor.url + '?board=' + id + '&embed=1');
  });
});

test('BOARDS のすべての盤が、少なくとも 1 つのステージで使われている', () => {
  const used = new Set(stageIds.flatMap((id) => table.STAGES[id]));
  boardIds.forEach((id) => assert.ok(used.has(id), '盤 ' + id + ' がどのステージにも使われていない'));
});

test('KEEP_CARDS は、STAGES にあるステージ id だけの、重複のない配列', () => {
  assert.ok(Array.isArray(table.KEEP_CARDS));
  assert.equal(new Set(table.KEEP_CARDS).size, table.KEEP_CARDS.length, '重複がある');
  table.KEEP_CARDS.forEach(id => assert.ok(has(table.STAGES, id), id + ' が STAGES にない'));
});
