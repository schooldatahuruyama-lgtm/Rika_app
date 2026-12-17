// 家庭学習の入口、ヒント、やり直しと先生用の範囲別集計
(function (root) {
  'use strict';
  const RQ = root.RikaQuest;
  const study = RQ.study;
  const { el, button, card, cardTitle, svgBox, currentProfile } = RQ.ui.helpers;
  const note = (text) => el('p', { class: 'muted', text });

  function setRange(ctx, range) {
    const p = currentProfile(ctx.store);
    if (!p) return;
    if (range) {
      p.studyRange = { unitId: range.unitId, areaId: range.areaId };
      p.unitId = range.unitId;
    } else delete p.studyRange;
    ctx.save();
  }

  // 初めて開くときはプロフィール作成後に取り込む。未知の教材は無視する。
  function acceptLink(ctx) {
    const params = new URLSearchParams(root.location.hash.slice(1));
    if (!params.has('study')) return;
    const range = study.scope(ctx.reg, params.get('study'), params.get('area'));
    if (range) setRange(ctx, range);
    else ctx.message('範囲が見つかりません。先生のリンクを確認しよう。', 'warn');
    try { root.history.replaceState(root.history.state, '', root.location.href.split('#')[0]); } catch (_) {}
  }

  function rangeOf(ctx) {
    const saved = currentProfile(ctx.store)?.studyRange;
    return (saved && study.scope(ctx.reg, saved.unitId, saved.areaId)) ||
      study.scope(ctx.reg, ctx.classUnitId || ctx.unitId);
  }

  function start(ctx, mode, range = rangeOf(ctx)) {
    const practice = range && study.select(ctx.reg, ctx.record, range, mode);
    if (!practice?.length) {
      ctx.message(mode === 'revenge' ? 'この範囲に解き直す問題はないよ。' : '学習マップから問題を選ぼう。', 'ok');
      return;
    }
    ctx.go('problem', { practice, mode });
  }

  function home(ctx) {
    const range = rangeOf(ctx);
    if (!range) return button('学習マップへ', () => ctx.go('map'), 'btn-block');
    const profile = currentProfile(ctx.store);
    const assigned = profile.studyRange || ctx.classUnitId;
    const resume = range.stages.filter(s => ctx.record.stages[s.id]?.resume?.queue)
      .sort((a, b) => Date.parse(ctx.record.stages[b.id].resume.startedAt) - Date.parse(ctx.record.stages[a.id].resume.startedAt))[0];
    const missed = study.select(ctx.reg, ctx.record, range, 'revenge').length;
    const n = study.select(ctx.reg, ctx.record, range, 'three').length;
    const play = mode => () => start(ctx, mode, range);
    return card([
      el('span', { class: 'tag', text: assigned ? '先生の指定範囲' : '今日の練習' }),
      cardTitle(range.title),
      el('p', { text: '１問だけでも大丈夫だよ。' }),
      button('まずは１問', play('one'), 'btn-primary btn-block study-main'),
      n > 1 ? button((n === 3 ? '３' : n) + '問に挑戦', play('three'), 'btn-block') : null,
      resume ? button('前回の続き · ' + resume.title, () => ctx.go('problem', { stageId: resume.id, resume: true }), 'btn-block') : null,
      el('div', { class: 'study-pair' }, [
        button('リベンジ', play('revenge'), '', { disabled: !missed }),
        button('チャレンジ', play('challenge')),
      ]),
      note('リベンジは前に間違えた問題、チャレンジは発展問題に挑戦。'),
      button('学習マップへ', () => ctx.go('map'), 'btn-block btn-quiet'),
      profile.studyRange ? button('指定を外す', () => { setRange(ctx, null); ctx.go('home'); }, 'btn-quiet') : null,
    ], 'study-start');
  }

  const tips = {
    choice: '選択肢を２つ見比べよう。どの言葉が違うかな？',
    fill: '空らんの前後を読もう。言葉と数字、どちらが入りそう？',
    'figure-choice': '図の記号を１つずつ見て、何を指しているか考えよう。',
    'ray-draw': '光が来る向きと、光が当たる点を指でたどろう。',
    drag: '動かせるものを少し動かして、図の変化を見よう。',
  };
  const angles = {
    'reflect-1-p3': ['入射光と法線の間', '入射光と鏡の面の間', '反射光と法線の間'],
    'reflect-1-turn': ['入射光と鏡の面の間', '反射光と法線の間', '入射光と法線の間'],
  };

  function hints(body, p, ctx) {
    const angle = angles[p.id];
    const normal = p.figure?.items?.some(i => i.type === 'normal');
    const concept = ctx.reg.concept(p.concept)?.title;
    const focus = p.type === 'fill' && p.blanks.some(b => b.kind === 'number')
      ? '数字の単位をそろえて、使える式を探そう。'
      : p.figure ? '問題文と図で、同じものを指す言葉や記号を探そう。'
        : '問題文の最後を読んで、聞かれていることを自分の言葉で言ってみよう。';
    const steps = [
      angle ? '鏡に向かって進む光はどれかな？ 矢印をたどろう。' : tips[p.type],
      normal ? '色のついた点線が法線。光が当たるところで面に垂直に引いた線だよ。'
        : focus,
      p.hint || '「' + (concept || 'この問題') + '」の解説を開いて例を見てみよう。',
    ];
    let idx = 0;
    const msg = el('p', { role: 'status' });
    const more = button('どこを見る？', () => {
      msg.textContent = 'ヒント ' + (idx + 1) + ' / 3　' + steps[idx].replaceAll('**', '');
      idx++;
      if (normal && idx === 2) body.classList.add('has-guide');
      if (idx === 3) more.hidden = true;
      else more.textContent = normal && idx === 1 ? '図に法線を示す' : idx === 1 ? '次のヒント' : 'もう少し教えて';
    }, 'btn-quiet btn-block');
    body.querySelector('.prompt').after(el('div', { class: 'study-help' }, [msg, more]));
  }

  function comparison(p, value) {
    if (p.type === 'choice' || p.type === 'figure-choice') {
      const label = id => p.options?.find(o => o.id === id)?.text || p.figure?.items?.find(i => i.id === id)?.label || id;
      const selected = label(value);
      const correct = label(p.answer);
      const reason = angles[p.id]?.[Number(String(value).slice(1)) - 1];
      if (reason) return selected + ' は' + reason + '。' + (reason.includes('鏡') ? '角度を測る基準は点線だよ。' : '矢印が鏡に向かう光を探そう。') + ' 正解は ' + correct + '。';
      return (selected ? '選んだ答え「' + selected + '」と比べよう。' : '') + '正解は「' + correct + '」。';
    }
    if (p.type === 'fill' && value) {
      return p.blanks.map((b, i) => {
        const v = value[b.id];
        if (b.kind === 'number' ? Math.abs(Number(v) - b.answer) <= (b.tolerance || 0) + 1e-9 : String(v).trim() === String(b.answer)) return '';
        return (i + 1) + 'つ目の空らん　' + v + (b.unit || '') + ' → ' + b.answer + (b.unit || '');
      }).filter(Boolean).join(' ／ ');
    }
    if (p.type === 'drag' && value) {
      const dx = p.target.x - value.x, dy = p.target.y - value.y;
      const horizontal = p.draggable.axis === 'x' || (p.draggable.axis !== 'y' && Math.abs(dx) >= Math.abs(dy));
      return '今の位置から' + (horizontal ? dx > 0 ? '右' : '左' : dy > 0 ? '下' : '上') + 'に動かしてみよう。';
    }
    if (p.type === 'ray-draw' && p.samples?.correct?.out && value?.out) {
      const angle = pt => Math.atan2(pt.y - p.hit.y, pt.x - p.hit.x);
      const d = angle(p.samples.correct.out) - angle(value.out);
      return '引いた線と正解例の向きを比べよう。光が当たった点を中心に、' + (Math.sin(d) > 0 ? '時計回り' : '反時計回り') + 'に回すと正解例に近づくよ。';
    }
    return 'ここを見直そう';
  }

  function feedback(ctx, body, f, p, correct, phase, value) {
    const s = ctx.state.session;
    body.querySelector('.study-help')?.remove();
    const selected = value ?? s.pending.selection;
    if (!correct) {
      f.panel.querySelector('.feedback-sub').textContent = comparison(p, selected);
      if (!angles[p.id] && p.hint && !['ray-draw', 'drag'].includes(p.type)) {
        f.panel.querySelector('.feedback-hint')?.classList.replace('feedback-hint', 'study-clue');
      }
    }
    if (correct && phase === 'retry') f.panel.querySelector('.feedback-head').textContent =
      p.pairFor ? '別の図で正解！' : '見直して正解！';
    // 採点後に問題ウィジェット側で図を描き直す。
    queueMicrotask(() => {
      body.querySelectorAll('[data-item-type="region"]').forEach(g => {
        const id = g.dataset.itemId;
        if (id === p.answer) g.classList.add('study-right');
        else if (id === selected) g.classList.add('study-miss');
      });
      body.querySelectorAll('.choice-btn').forEach((b, i) => {
        if (p.options[i].id === p.answer) b.classList.add('study-right');
      });
    });
    if (!correct && f.panel.querySelector('.feedback-text')) {
      const more = el('details', { class: 'study-details' }, [el('summary', { text: 'くわしい解説' })]);
      more.append(...f.panel.querySelectorAll('.feedback-text, .feedback-hint'));
      f.nextBtn.before(more);
    }
    if (s.kind !== 'practice') {
      if (s.queue[s.index + 1]?.problemId === 'reflect-1-turn') f.nextBtn.textContent = '別の図で１問試す';
      return;
    }
    f.nextBtn.textContent = s.index + 1 === s.queue.length ? '結果を見る' : '次の問題へ';
    if (correct || phase !== 'main') return;
    const retry = study.retry(ctx.reg, s.stageId, p, s.usedProblemIds);
    if (retry) {
      f.nextBtn.classList.remove('btn-primary');
      const btn = button(retry.pairFor === p.id ? '別の図で１問試す' : '似た問題で１問試す',
        () => ctx.app.next(retry), 'btn-primary btn-block');
      f.nextBtn.before(btn);
    }
  }

  function growth(ctx, s, sum) {
    const fixed = s.results.retry.filter(r => r.correct);
    const changed = fixed.some(r => ctx.reg.problem(r.problemId)?.id === 'reflect-1-turn');
    const action = [
      cardTitle('今日のふり返り'),
      el('div', { class: 'study-stats' }, [['取り組んだ', sum.mainCount], ['初回で正解', sum.firstTryCount], ['見直して正解', fixed.length]]
        .map(([title, n]) => el('div', null, [title, el('strong', { text: n + ' 問' })]))),
      el('p', { text: fixed.length ? (changed ? '鏡の向きが変わっても入射角を見つけられたね！' : 'もう一度考えて、できるようになったね！')
        : sum.firstTryCount === sum.mainCount ? '最初の挑戦で全部解けたね！' : '自分から取り組めたね。次はリベンジで確かめよう。' }),
    ];
    if (s.kind === 'practice') action.push(button('もう１問', () => start(ctx, 'one'), 'btn-primary btn-block'),
      button('今日はここまで', () => ctx.go('home'), 'btn-block'));
    return card(action, 'study-growth');
  }

  // 問題・解説の表示中だけ計測する。非表示・最後の操作から60秒を超えた区間は加えない。
  const devices = new Map();
  function track(ctx) {
    const s = ctx.state.session;
    const stageId = s.queue[s.index]?.lessonStageId || s.stageId || ctx.reg.concept(s.conceptId)?.lessonStageId;
    const owner = ctx.store.currentProfileId;
    const account = ctx.account?.uid;
    const store = ctx.store;
    if (!stageId || !owner) return () => {};
    let device = devices.get(owner);
    if (!device) {
      const key = 'rika-quest:study-device:' + owner;
      device = Math.random().toString(36).slice(2);
      try {
        const saved = localStorage.getItem(key);
        if (/^[a-z0-9]{5,18}$/.test(saved || '')) device = saved;
        else localStorage.setItem(key, device);
      } catch (_) {}
      devices.set(owner, device);
    }
    let last = performance.now(), lastAction = last, visible = !document.hidden;
    const buffers = new Map();
    function tick(save) {
      const now = performance.now();
      const duration = Math.max(0, Math.min(now, lastAction + 60000) - last);
      if (visible && duration > 0) {
        // 遅れて動いたタイマーの放置分を除き、日付をまたいだ区間は午前０時で分ける。
        const start = Number(ctx.now()) - (now - last);
        const midnight = new Date(start);
        midnight.setHours(24, 0, 0, 0);
        const first = Math.min(duration, midnight.getTime() - start);
        const add = (at, ms) => {
          const day = RQ.period.localDay(at);
          buffers.set(day, (buffers.get(day) || 0) + ms);
        };
        add(start, first);
        if (duration > first) add(midnight, duration - first);
      }
      last = now;
      if (save && buffers.size && (store === ctx.store || (account && account === ctx.account?.uid)) && ctx.store.currentProfileId === owner && ctx.record) {
        for (const [day, ms] of buffers) study.addTime(ctx.record, new Date(day + 'T12:00:00'), stageId, device, ms);
        buffers.clear();
        ctx.save();
      }
    }
    function action() { tick(performance.now() - lastAction >= 60000); lastAction = last; }
    function visibility() { tick(true); visible = !document.hidden; lastAction = last; }
    const flush = () => tick(true);
    const timer = setInterval(flush, 15000);
    const events = ['keydown', 'pointerdown', 'input', 'scroll'];
    events.forEach(name => root.addEventListener(name, action, true));
    document.addEventListener('visibilitychange', visibility);
    root.addEventListener('pagehide', flush);
    return () => {
      clearInterval(timer);
      events.forEach(name => root.removeEventListener(name, action, true));
      document.removeEventListener('visibilitychange', visibility);
      root.removeEventListener('pagehide', flush);
      flush();
    };
  }

  function teacherCard(ctx, entries, loaded) {
    const units = RQ.units.list(ctx.reg, ctx.curriculum).filter(u => u.ready);
    if (!units.length) return note('指定できる単元がありません。');
    const p = currentProfile(ctx.store);
    const saved = p?.studyRange;
    const unit = el('select', { 'aria-label': '家庭学習の単元' }, units.map(u => el('option', { value: u.id, text: u.title })));
    const area = el('select', { 'aria-label': '家庭学習の領域' });
    const container = el('div', { class: 'study-report' });
    unit.value = [loaded?.classUnit, saved?.unitId, ctx.unitId, units[0].id].find(id => units.some(u => u.id === id));
    const output = el('div', { class: 'period-results' });
    const picker = RQ.period.dateControls(el, ctx.now, showResults);
    const studentData = entries.map(({ profile, rec }) => {
      const member = loaded?.rows.find(r => 'acct-' + r.uid === profile.id);
      return {
        name: (member ? member.number + '　' : '') + RQ.teacher.nicknameOf(profile),
        data: loaded ? rec : { ...rec, studyIndex: RQ.period.buildIndex(rec.history || []) },
      };
    });
    function showResults() {
      const dates = picker.read();
      if (!dates) { output.replaceChildren(); return; }
      const range = study.scope(ctx.reg, unit.value, area.value);
      const stages = new Set(range.stages.map(s => s.id));
      let partial = false, missing = false;
      const rows = studentData.map(({ name, data }) => {
        const result = RQ.period.periodData(data, dates.from, dates.to);
        const who = el('th', { scope: 'row', text: name, 'data-no-ruby': true });
        if (result.kind !== 'ok') {
          missing = true;
          return el('tr', null, [who, el('td', { colspan: 3, text: result.kind === 'broken' ? '集計エラー' : '期間データなし' })]);
        }
        const { time, questions, rate } = RQ.period.metrics(result, stages);
        if (!result.counts) missing = true;
        if (time.endsWith('※')) partial = true;
        return el('tr', null, [who, el('td', { text: time }), el('td', { text: questions }), el('td', { text: rate })]);
      });
      output.replaceChildren(
        el('p', { text: range.title }),
        rows.length ? el('table', { class: 'study-table' }, [
          el('thead', null, el('tr', null, ['生徒', '目安時間', '問題数', '初回正答率'].map(text => el('th', { scope: 'col', text })))),
          el('tbody', null, rows),
        ]) : note('記録を読み込むとここに表示されます。'),
        note('開始日・終了日を含み、同じ本問は期間内の最初の１回だけ数えます。予想・類題・確認・復習は問題数と正答率に含みません。時間は問題・解説の表示中に計測し、非表示と最後の操作から１分を過ぎた時間を除きます。「—」は未計測または集計できない項目です。'),
      );
      if (partial) output.append(note('※ 旧版の週合計は日割りできないため、日別に記録できた時間だけを表示しています。'));
      if (missing) output.append(note('期間データがない場合は、生徒が新版の理科クエストをオンラインで開いて同期した後に、クラスを読み込み直してください。'));
    }
    function setAreas(initial) {
      const areas = ctx.reg.unit(unit.value).areas;
      area.replaceChildren(el('option', { value: '', text: '単元全体' }),
        ...areas.map(a => el('option', { value: a.id, text: a.title })));
      if (initial && saved?.unitId === unit.value && areas.some(a => a.id === saved.areaId)) area.value = saved.areaId;
      render();
    }
    function render() {
      const range = study.scope(ctx.reg, unit.value, area.value);
      const addr = new URL(root.location.href);
      addr.search = '';
      const params = new URLSearchParams({ study: range.unitId });
      if (range.areaId) params.set('area', range.areaId);
      addr.hash = params.toString();
      const input = el('input', { readonly: true, value: addr.href, 'aria-label': '配布用リンク', 'data-no-ruby': true });
      const qr = RQ.qr?.encode(addr.href, { ec: 'M' });
      const copy = button('リンクをコピー', async () => {
        try { await navigator.clipboard.writeText(addr.href); copy.textContent = 'コピーしました'; }
        catch (_) { input.focus(); input.select(); ctx.message('選択したリンクをコピーしてください。', 'warn'); }
      }, 'btn-primary btn-block');
      showResults();
      container.replaceChildren(
        note('生徒がリンクを開くと、ホームの練習範囲が切り替わります。次のリンクを開くか指定を外すまで有効です。'),
        input, copy,
        el('details', null, [el('summary', { text: '配布用QRコード' }),
          qr ? svgBox(RQ.qr.svg(qr, { scale: 8, margin: 4 }), 'live-qr') : note('リンクをコピーして配布してください。')]),
        el('h3', { text: '学習記録' }), picker.root, output,
      );
      if (p && !loaded) container.append(button('このプロフィールにも指定する', () => {
        setRange(ctx, range);
        ctx.message('練習範囲を設定しました。', 'ok');
      }, 'btn-block'));
    }
    unit.addEventListener('change', () => setAreas(false));
    area.addEventListener('change', render);
    setAreas(true);
    return card([cardTitle('家庭学習の範囲'), unit, area, container], 'study-teacher');
  }

  RQ.uiStudy = { acceptLink, rangeOf, home, hints, feedback, growth, track, teacherCard };
})(typeof globalThis !== 'undefined' ? globalThis : this);
