const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const study = require('../js/study');
const record = require('../js/record');
const session = require('../js/session');
const sync = require('../js/sync');
const teacher = require('../js/teacher');
const config = require('../js/config');
const reg = require('../js/content-registry').createRegistry();
for (const file of fs.readdirSync(path.join(__dirname, '../content'))) {
  if (!file.endsWith('.js')) continue;
  const { unit } = require('../content/' + file);
  if (unit?.areas) reg.register(unit);
}
const range = study.scope(reg, 'light', 'reflect');
const now = new Date(2026, 0, 4, 17, 0);
const make = (id, correct, when = now) => ({
  phase: 'main', problemId: id, conceptId: 'reflect-law', correct, stageId: 'reflect-1', at: when.toISOString(),
});

test('家庭学習：全単元の全領域で１問・３問・発展を選べて、各本問には別の同概念の類題がある', () => {
  const rec = record.createRecord();
  assert.ok(reg.units().length >= 20);
  for (const unit of reg.units()) for (const area of unit.areas) {
    const r = study.scope(reg, unit.id, area.id);
    for (const mode of ['one', 'three', 'challenge']) {
      const chosen = study.select(reg, rec, r, mode);
      assert.equal(new Set(chosen.map(x => x.problemId)).size, mode === 'three' ? 3 : 1, area.id);
      for (const q of chosen) {
        assert.ok(area.stages.some(s => s.id === q.stageId && s.problems.some(p => p.id === q.problemId)));
        assert.ok(require('../js/recommend').isUnlocked(reg, rec, q.stageId));
      }
    }
    for (const stage of area.stages) for (const p of stage.problems) {
      const other = study.retry(reg, stage.id, p, [p.id]);
      assert.ok(other && other.concept === p.concept && other.id !== p.id, p.id);
    }
  }
  assert.equal(study.scope(reg, 'missing'), null);
  assert.equal(study.scope(reg, 'light', 'missing'), null);
  assert.deepEqual(study.select(reg, rec, range, 'revenge'), []);
});

test('家庭学習：範囲内の直近の誤答をリベンジ、解けたら外す', () => {
  const rec = record.createRecord();
  rec.history = [make('reflect-1-p3', false), make('straight-1-p1', false)];
  assert.equal(study.select(reg, rec, range, 'revenge')[0].problemId, 'reflect-1-p3');
  assert.notEqual(study.select(reg, rec, range, 'one')[0].problemId, 'reflect-1-p3');
  rec.history.push(make('reflect-1-p3', true));
  assert.deepEqual(study.select(reg, rec, range, 'revenge'), []);
});

test('家庭学習：見直しは任意。縦の鏡で正解、続きと星は変更せず重複加点もしない', () => {
  const rec = record.createRecord();
  const one = study.select(reg, rec, range, 'one');
  const s = session.startPractice(one, 'one', now);
  const a = session.answer(s, reg, 'r2', config);
  assert.equal(a.correct, false);
  assert.equal(session.next(a.session, reg, config).session.ended, 'completed');
  const apply = (r, response) => record.applyEvents(r, study.rewards(r, response.events, response.session, now),
    { now, stageId: response.session.stageId, sessionId: response.session.id }, config);
  const r = apply(rec, a);
  assert.equal(r.xp, 15);
  const retry = study.retry(reg, s.stageId, reg.problem(one[0].problemId), s.usedProblemIds);
  assert.equal(retry.id, 'reflect-1-turn');
  const b = session.next(a.session, reg, config, retry);
  const c = session.answer(b.session, reg, 'r3', config);
  assert.ok(c.correct);
  const after = apply(r, c);
  assert.equal(after.xp, 35);
  assert.equal(after.history[1].sourceId, 'reflect-1-p3');
  assert.deepEqual(after.stages, {});
  assert.equal(apply(apply(after, a), c).xp, 35);
  assert.deepEqual(session.next(c.session, reg, config).events, []);
  assert.deepEqual(session.summary(c.session, reg, config).improvedConcepts, ['reflect-law']);
});

test('家庭学習：３問でステージが変わっても本問と類題はそれぞれ正しいステージに記録する', () => {
  const list = study.select(reg, record.createRecord(), range, 'three');
  let s = session.startPractice(list, 'three', now);
  for (const { stageId, problemId } of list) {
    const p = reg.problem(problemId);
    const a = session.answer(s, reg, p.samples?.correct || p.answer, config);
    assert.equal(a.correct, true);
    assert.equal(a.events[0].stageId, stageId);
    s = session.next(a.session, reg, config).session;
  }
  assert.equal(s.ended, 'completed');
  assert.equal(session.summary(s, reg, config).firstTryCount, 3);
});

test('家庭学習：翌日の見直し加点は１概念につき１回、前日の予想は対象外', () => {
  const today = new Date(2026, 0, 5, 16);
  const rec = record.createRecord();
  const s = session.startPractice(study.select(reg, rec, range, 'one'), 'one', today);
  const a = session.answer(s, reg, 'r1', config);
  const bonus = () => study.rewards(rec, a.events, a.session, today).some(e => e.kind === 'nextDay');
  rec.history.push({ ...make('q', false), phase: 'warmup' });
  assert.equal(bonus(), false);
  rec.history.push(make('q', false));
  assert.equal(bonus(), true);
  rec.history.push(make('q2', true, today));
  assert.equal(bonus(), false);
});

test('家庭学習：週は月曜始まり。最初の本問のみ、類題や範囲外は数えない。時間は端末別最大値を合算', () => {
  const rec = record.createRecord();
  assert.equal(study.week(now), '2025-12-29');
  rec.history.push(make('a', true), make('a', false, new Date(2026,0,1)), make('b', true),
    { ...make('c', false), phase: 'retry' }, { ...make('d', true), stageId: 'straight-1' });
  study.addTime(rec, now, 'reflect-1', 'phone', 90000);
  const copy = JSON.parse(JSON.stringify(rec));
  study.addTime(copy, now, 'reflect-1', 'phone', 4000);
  study.addTime(copy, now, 'reflect-1', 'tablet', 6000);
  study.addTime(copy, now, 'straight-1', 'tablet', 10000);
  rec.studyTime = sync.mergeRecord(rec, copy, { levelFor: () => 1 }).studyTime;
  assert.deepEqual(study.report(rec, range, now), { total:2, correct:1, ms:70000, available:true });
  assert.deepEqual(study.report(rec, range, new Date(2026,0,5)), { total:0, correct:0, ms:0, available:true });
});

test('家庭学習：クラス用stateには解答履歴を含めず、先生用の３指標を復元できる', () => {
  const at = new Date();
  const rec = record.createRecord();
  rec.history = [make('reflect-1-p3', false, at), make('reflect-1-p3', true, at)];
  study.addTime(rec, at, 'reflect-1', 'phone', 2000);
  const { profile, record: remote } = sync.unpackState(sync.packState({ id:'test' }, rec));
  assert.equal(remote.history, undefined);
  assert.equal(remote.xpLog, undefined);
  assert.ok(!JSON.stringify(remote.studyCounts).includes('reflect-1-p3'));
  const entries = teacher.latestEntries([teacher.storeFromState(profile, remote, 'fake')]);
  assert.deepEqual(study.report(entries[0].rec, range, at, true), { total:1, correct:0, ms:2000, available:true });
  assert.equal(study.report({}, range, at, true).available, false);
});
