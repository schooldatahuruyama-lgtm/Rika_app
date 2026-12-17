// 手元の Chromium と架空プロフィールで確認。公開先では生徒側のみを新しいブラウザーで試す。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.STUDY_URL || 'http://127.0.0.1:8765/';
const local = !process.env.STUDY_URL;

async function check(page) {
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error' && !msg.text().startsWith('Failed to load resource')) console.warn(msg.text().slice(0,200)); });
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const take = async name => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
    if (process.env.STUDY_SHOTS) await page.screenshot({ path: process.env.STUDY_SHOTS + '/' + name + '.png' });
  };
  const pick = async id => {
    await page.locator('#screen-problem .problem-widget [data-item-id="' + id + '"] .region-hit').click();
    await click('答える');
  };
  await page.goto(base + '#study=light&area=reflect', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('#nickname-input', 'そら');
  await click('プロフィールを作る');
  await page.locator('.study-start').waitFor();
  assert.match(await page.locator('.study-start').innerText(), /光の反射/);
  assert.equal(new URL(page.url()).hash, '');
  await take('home');
  await click('まずは１問');
  await click('どこを見る？');
  await click('図に法線を示す');
  assert.equal(await page.locator('.has-guide [data-item-type="normal"]').count(), 1);
  await take('guide');
  await click('もう少し教えて');
  await pick('r2');
  assert.match(await page.locator('.feedback-sub').innerText(), /鏡の面/);
  assert.equal(await page.locator('.study-right .region-hit').count(), 1);
  assert.equal(await page.locator('.study-miss .region-hit').count(), 1);
  await take('wrong');
  await click('別の図で１問試す');
  await take('turn');
  await pick('r3');
  assert.match(await page.locator('.feedback-head').innerText(), /別の図で正解/);
  await click('結果を見る');
  await take('result');
  assert.match(await page.locator('.study-stats').textContent(), /見直して正解1 問/);
  const record = () => page.evaluate(() => {
    const store = RikaQuest.app.state.store;
    const rec = store.records[store.currentProfileId];
    return { xp: rec.xp, n: rec.history.length, time: Object.values(rec.studyTime.rows).reduce((a,b) => a+b,0), stages: rec.stages };
  });
  const first = await record();
  assert.equal(first.xp, 35);
  assert.equal(first.n, 2);
  assert.ok(first.time > 0);
  assert.deepEqual(first.stages, {});
  await click('今日はここまで');
  await click('リベンジ');
  await pick('r1');
  await click('結果を見る');
  assert.equal((await record()).xp, first.xp);
  await click('今日はここまで');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.study-start').waitFor();
  assert.match(await page.locator('.study-start').innerText(), /光の反射/);
  if (local) {
    await page.evaluate(() => RikaQuest.app.go('teacher'));
    assert.equal(await page.locator('.study-teacher').count(), 0);
    // テスト用にメモリ上の解錠済み画面を描画する。実際のパスコードや学級情報は使わない。
    await page.evaluate(() => { const app = RikaQuest.app; app.state.teacherUnlocked = true; app.go('teacher'); });
    await page.locator('.study-table').waitFor();
    assert.match(await page.locator('.study-table tbody').innerText(), /1問\s+0%（0\/1）/);
    assert.equal(await page.getByLabel('配布用リンク').inputValue(), base + '#study=light&area=reflect');
    await page.locator('.study-teacher').scrollIntoViewIfNeeded();
    await take('teacher');
    await page.locator('.study-report summary').click();
    assert.equal(await page.locator('.study-report svg').count(), 1);
    await page.getByLabel('家庭学習の領域').selectOption('straight');
    assert.match(await page.locator('.study-table tbody').innerText(), /0問/);
    // 架空のクラスを読み込み、履歴を含めない同期データを実際の先生画面で集計する。
    await page.evaluate(() => {
      const { app, classProgress, sync } = RikaQuest;
      const st = app.state;
      const data = sync.unpackState(sync.packState({ id: 'local', nickname: 'テスト' }, st.store.records[st.store.currentProfileId]));
      const mock = {
        isTeacher: async () => ({ status: 'ok', teacher: true }),
        listClasses: async () => ({ status: 'ok', classes: [{ id:'sample', name:'練習クラス', year:2026 }] }),
        load: async () => ({ status:'ok', classUnit:'light', rows:[{ kind:'ok', uid:'test', number:7, ...data }] }),
      };
      const original = classProgress.createClassProgress;
      const link = st.link;
      classProgress.createClassProgress = () => mock;
      st.account = { uid: 'mock' };
      st.link = { savedUid: () => 'mock' };
      st.teacherClassWanted = 'sample';
      app.go('teacher');
      window.restoreStudy = () => {
        st.link = link;
        st.account = null;
        classProgress.createClassProgress = original;
        app.go('home');
      };
    });
    await page.locator('.study-table tbody').getByText(/テスト/).waitFor();
    await page.getByLabel('家庭学習の領域').selectOption('reflect');
    assert.match(await page.locator('.study-table tbody').innerText(), /1問\s+0%（0\/1）/);
    const preset = page.getByLabel('集計期間');
    await preset.selectOption('last');
    assert.match(await page.locator('.study-table tbody').innerText(), /0問/);
    await preset.selectOption('today');
    assert.match(await page.locator('.study-table tbody').innerText(), /1問\s+0%（0\/1）/);
    await page.getByLabel('開始日').fill('2099-12-31');
    assert.equal(await page.locator('.study-table').count(), 0);
    await preset.selectOption('week');
    assert.match(await page.locator('.study-table tbody').innerText(), /1問\s+0%（0\/1）/);
    await page.evaluate(() => window.restoreStudy());
    await click('３問に挑戦');
    await page.evaluate(() => {
      const { app, session } = RikaQuest;
      for (let i = 0; i < 3; i++) {
        const { problem: p } = session.current(app.state.session, app.state.reg);
        const v = p.blanks ? Object.fromEntries(p.blanks.map(b => [b.id,b.answer])) : p.samples?.correct || p.answer;
        if (!app.answer(v).correct) throw Error(p.id);
        app.next();
      }
    });
    assert.equal((await record()).n, 6);
    await page.evaluate(() => RikaQuest.app.go('home'));
    await click('チャレンジ');
    await click('今日はここまで');
    await page.setViewportSize({width:320,height:680});
    await take('small');
    await page.evaluate(() => RikaQuest.app.go('problem',{stageId:'reflect-1'}));
    await click('やめる');
    const before = await record();
    await click('まずは１問');
    await click('今日はここまで');
    assert.deepEqual((await record()).stages, before.stages);
    await page.getByRole('button', { name: /前回の続き/ }).click();
    await click('やめる');
    // 時間の計測は最後の操作から１分で止まり、次に触れると再開する。
    const elapsed = await page.evaluate(() => {
      const { app } = RikaQuest;
      const total = () => Object.values(app.state.store.records[app.state.store.currentProfileId].studyTime.rows).reduce((a,b) => a+b,0);
      const before = total();
      let clock = 0;
      Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
      app.go('problem', { stageId:'reflect-1' });
      clock = 90000;
      window.dispatchEvent(new Event('pointerdown'));
      clock = 93000;
      window.dispatchEvent(new Event('pagehide'));
      app.stopSession();
      delete performance.now;
      return total() - before;
    });
    assert.equal(elapsed, 63000);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.context().setOffline(true);
    await page.reload();
    await click('まずは１問');
    await click('どこを見る？');
  }
  assert.deepEqual(errors, []);
  console.log('家庭学習のブラウザー確認 OK', base);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium' });
  try {
    const page = await browser.newPage({viewport: {width:390,height:844}, hasTouch:true, isMobile:true, serviceWorkers: local ? 'allow' : 'block'});
    await check(page);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
