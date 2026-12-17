const test = require('node:test');
const assert = require('node:assert/strict');
const period = require('../js/study-period.js');
const study = require('../js/study.js');
const sun = '2026-01-04', mon = '2026-01-05';
const show = (record, from, to) => period.metrics(period.periodData(record, from, to), new Set(['a']));

test('週またぎ、同日再解答、期間外、類題、別の領域を区別する', () => {
  const h = (day, hour, correct, problemId = 'p', phase = 'main', stageId = 'a') =>
    ({ at: day + 'T' + hour + ':00:00', correct, problemId, phase, stageId });
  const studyIndex = period.buildIndex([
    h(mon,12,true), h(sun,13,true), h(sun,10,false), h(mon,10,false,'q'),
    h(sun,11,true,'r','retry'), h(mon,14,true,'s','main','b'), h('2025-12-31',10,true),
  ]);
  assert.deepEqual(show({studyIndex}, sun, mon), {time:'—',questions:'2問',rate:'0%（0/2）'});
  assert.equal(show({studyIndex}, mon, mon).rate, '50%（1/2）');
  assert.equal(show({studyIndex}, sun, sun).questions, '1問');
  assert.equal(show({studyIndex}, '2025-12-31', mon).rate, '50%（1/2）');
  assert.deepEqual(studyIndex.a[1], [sun, '2025-12-31', 1, 0]);
});

test('週別の旧計測は週全体にだけ加え、日別計測と重複させない', () => {
  const rec = {studyTime: {monday:mon, rows:{'x:a':180000}}};
  assert.equal(show(rec, mon, mon).time, '—※');
  study.addTime(rec, new Date(2026,0,5), 'a','x',60000);
  study.addTime(rec, new Date(2026,0,6), 'a','x',60000);
  study.addTime(rec, new Date(2026,0,12), 'a','y',60000);
  assert.equal(show(rec, mon, mon).time, '1分※');
  assert.equal(show(rec, mon, '2026-01-11').time, '5分');
  assert.equal(show(rec, mon, '2026-01-12').time, '6分');
  assert.equal(show(rec, '2026-01-12', '2026-01-12').time, '1分');
});

test('日曜深夜に問題を開いたまま月曜に移ったとき、日と週を分けて保存する', () => {
  const app = { study, period, ui:{helpers:{}} };
  let elapsed = 0;
  const listeners = { addEventListener(){}, removeEventListener(){} };
  const record = {};
  const ctx = { state:{session:{stageId:'a',queue:[],index:0}}, store:{currentProfileId:'p'},
    now:() => new Date(new Date(2026,0,4,23,59,59).getTime()+elapsed), record, save(){} };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../js/ui-study.js'),'utf8'),
    { ...listeners, RikaQuest:app, performance:{now:()=>elapsed}, document:listeners, setInterval(){}, clearInterval(){} });
  const finish = app.uiStudy.track(ctx);
  elapsed = 3000;
  finish();
  assert.equal(Object.values(record.studyDays[sun])[0], 1000);
  assert.equal(Object.values(record.studyDays[mon])[0], 2000);
  assert.equal(period.periodData(record,sun,mon).times.get('a'),3000);
});
