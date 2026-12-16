// 確認用。ローカルサーバーを起動し、Playwright がある環境で node tools/check-map.cjs を実行。
// 新しいブラウザーの架空の記録だけを使う。CHROMIUM_PATH で実行ファイルを指定できる。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function check(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const stage = (id) => page.locator('.map-node[data-stage-id="' + id + '"]');
  const current = page.locator('.map-node[aria-current="step"]');
  const click = (name) => page.getByRole('button', { name, exact: true }).click();
  const openMap = () => click('学習マップへ');
  await page.goto('http://127.0.0.1:8765/');
  await page.fill('#nickname-input', 'そら');
  await click('プロフィールを作る');
  await page.evaluate(() => {
    const app = RikaQuest.app;
    app.state.store.profiles[0].unitId = 'light';
    app.save();
    app.go('home');
  });
  await openMap();
  assert.equal(await page.locator('.map-area').count(), 4);
  assert.equal(await page.locator('ol .map-node').count(), 8);
  assert.equal(await page.locator('.map-practice .map-node:enabled').count(), 7);
  assert.equal(await current.getAttribute('data-stage-id'), 'straight-1');
  assert.ok(await stage('straight-2').isDisabled());
  assert.ok(await stage('refract-1').isEnabled());

  // もくじで別の領域へ。未クリアでも自由練習へ進め、戻ると同じボタンが見える。
  await click('もくじ');
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await click('もくじ');
  await page.getByRole('dialog').getByText(/光の屈折/).click();
  assert.match(await page.evaluate(() => document.activeElement.textContent), /光の屈折/);
  await stage('light-kq1').click();
  await click('← マップ');
  await page.waitForFunction(() => document.activeElement.dataset.stageId === 'light-kq1');
  const box = await stage('light-kq1').boundingBox();
  assert.ok(box.y >= 64 && box.y + box.height <= page.viewportSize().height);

  // 中断・再開、1 ステージ全問正解からの解放と結果画面からの復帰。
  await stage('straight-1').click();
  await page.getByText('問題から挑戦', { exact: true }).click();
  await click('やめる');
  await openMap();
  assert.equal(await current.locator('.node-prompt').innerText(), '続きから');
  await current.focus();
  await page.keyboard.press('Enter');
  await page.locator('#screen-stage').getByText('続きから', { exact: true }).click();
  await page.evaluate(() => {
    const { app, session } = RikaQuest;
    for (let i = 0; i < 30 && app.state.session; i++) {
      const { problem } = session.current(app.state.session, app.state.reg);
      const answer = problem.blanks ? Object.fromEntries(problem.blanks.map((b) => [b.id, b.answer]))
        : problem.samples ? problem.samples.correct : problem.answer;
      if (!app.answer(answer).correct) throw new Error(problem.id);
      app.next();
    }
  });
  await click('マップへ');
  await page.waitForFunction(() => document.activeElement.dataset.stageId === 'straight-1');
  assert.equal(await stage('straight-1').locator('.star-on').count(), 3);
  assert.match(await page.locator('.map-count').first().textContent(), /1 \/ 2/);
  assert.equal(await current.getAttribute('data-stage-id'), 'straight-2');
  assert.ok(await stage('straight-2').isEnabled());

  // 追加課題がおすすめのときと全クリア後の復習。
  await page.evaluate(() => {
    const { app } = RikaQuest;
    for (const s of app.state.reg.stagesInOrder('light')) {
      if (s.id !== 'light-dr2') app.record.stages[s.id] = { status: 'cleared', stars: 2 };
    }
    app.go('map');
  });
  assert.equal(await current.getAttribute('data-stage-id'), 'light-dr2');
  await page.evaluate(() => {
    RikaQuest.app.record.stages['light-dr2'] = { status: 'cleared', stars: 1 };
    RikaQuest.app.go('map');
  });
  assert.equal(await current.count(), 0);
  await click('復習する');
  assert.equal(await page.evaluate(() => RikaQuest.app.state.session.kind), 'review');
  await click('やめる');

  // どの単元でも全ステージが一度ずつ表示され、ふりがなを付けても横にはみ出さない。
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 820 });
    const problems = await page.evaluate(async () => {
      const { app } = RikaQuest;
      const profile = app.state.store.profiles[0];
      const reg = app.state.reg;
      const issues = [];
      for (const ruby of ['off', 'on']) {
        profile.ruby = ruby;
        for (const [i, u] of reg.units().entries()) {
          profile.theme = ['blue', 'teal', 'green', 'purple', 'pink'][i % 5];
          profile.unitId = u.id;
          app.go('map');
          await Promise.resolve();
          const nodes = [...document.querySelectorAll('.map-node')];
          const ids = new Set(nodes.map((n) => n.dataset.stageId));
          const stages = reg.stagesInOrder(u.id);
          if (nodes.length !== stages.length || stages.some((s) => !ids.has(s.id))) issues.push(u.id);
          if (document.body.scrollWidth > innerWidth) issues.push('横幅 ' + u.id);
          for (const n of nodes) {
            if (n.scrollWidth > n.clientWidth + 1) issues.push(n.dataset.stageId);
            if (n.disabled === RikaQuest.recommend.isUnlocked(reg, app.record, n.dataset.stageId)) issues.push('解放 ' + n.dataset.stageId);
          }
        }
      }
      return issues;
    });
    assert.deepEqual(problems, []);
  }
  await page.waitForFunction(() => navigator.serviceWorker.controller && RikaQuest.app.offline.state === 'ready');
  await page.context().setOffline(true);
  await page.reload();
  await openMap();
  assert.ok(await page.locator('.map-node').count() > 0);
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 820 }, hasTouch: true });
    page.setDefaultTimeout(7000);
    await check(page);
    console.log('学習マップのブラウザー確認 OK');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
