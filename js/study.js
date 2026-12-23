// 家庭学習。通常ステージの進捗や再開位置とは別に、解答イベントは共通の記録へ送る。
(function (root) {
  'use strict';
  const xp = typeof require === 'function' ? require('./xp.js') : root.RikaQuest.xp;
  const recommend = typeof require === 'function' ? require('./recommend.js') : root.RikaQuest.recommend;
  const items = (xs) => Array.isArray(xs) ? xs.filter(Boolean) : [];
  const day = (date) => xp.localDate(date);

  function week(now) {
    const d = new Date(now);
    d.setDate(d.getDate() - (d.getDay() + 6) % 7);
    return day(d);
  }

  function scope(reg, unitId, areaId) {
    const unit = reg.unit(unitId);
    if (!unit) return null;
    const area = areaId ? items(unit.areas).find((a) => a.id === areaId) : null;
    if (areaId && !area) return null;
    const stages = area ? items(area.stages) : reg.stagesInOrder(unitId);
    return { unitId, areaId: areaId || '', stages, title: unit.title + (area ? ' ／ ' + area.title : '') };
  }

  // 同じ範囲で未出の本問を優先。発展は作図・操作・数値入力などの応用問題を優先する。
  function select(reg, rec, range, mode, limit = mode === 'three' ? 3 : 1) {
    const seen = new Map();
    for (const h of items(rec.history)) if (h.phase === 'main') seen.set(h.problemId, h);
    const candidates = [];
    for (const stage of range.stages) {
      if (!recommend.isUnlocked(reg, rec, stage.id)) continue;
      for (const p of items(stage.problems)) {
        const prev = seen.get(p.id);
        if (mode === 'revenge' && (!prev || prev.correct)) continue;
        const complex = ['ray-draw', 'drag'].includes(p.type) || items(p.blanks).some((b) => b.kind === 'number');
        if (mode === 'challenge' && p.term) continue;
        const priority = mode === 'challenge' ? (complex ? 0 : p.figure ? 1 : 2)
          : p.id === 'reflect-1-p3' && range.areaId === 'reflect' ? 0 : p.type === 'figure-choice' ? 1 : 2;
        candidates.push({ stageId: stage.id, problemId: p.id, priority, at: prev ? Date.parse(prev.at) || 1 : 0 });
      }
    }
    candidates.sort((a, b) => mode === 'revenge' ? b.at - a.at :
      mode === 'challenge' ? a.priority - b.priority || a.at - b.at : a.at - b.at || a.priority - b.priority);
    return candidates.slice(0, limit).map(({ stageId, problemId }) => ({ stageId, problemId }));
  }

  function retry(reg, stageId, problem, used) {
    const stage = reg.stage(stageId);
    const pool = items(stage && stage.retryPool).concat(items(reg.concept(problem.concept)?.checkPool))
      .filter((p) => p.concept === problem.concept && !used.includes(p.id) && (!p.pairFor || p.pairFor === problem.id));
    return pool.find((p) => p.pairFor === problem.id) ||
      pool.find((p) => p.type === problem.type && !!p.term === !!problem.term) ||
      pool.find((p) => !!p.term === !!problem.term) || pool[0] || null;
  }

  // 旧版の先生画面用に週別集計も残す。各問の答えや選択肢は入れない。
  function counts(history, monday) {
    const first = new Map();
    for (const h of items(history)) {
      if (h.phase !== 'main' || !h.stageId || !h.problemId || typeof h.correct !== 'boolean' ||
          !Number.isFinite(Date.parse(h.at)) || week(h.at) !== monday) continue;
      const old = first.get(h.problemId);
      if (!old || Date.parse(h.at) < Date.parse(old.at)) first.set(h.problemId, h);
    }
    const byStage = new Map();
    for (const h of first.values()) {
      const row = byStage.get(h.stageId) || [0, 0];
      row[0]++;
      if (h.correct) row[1]++;
      byStage.set(h.stageId, row);
    }
    return { monday, rows: Object.fromEntries(byStage) };
  }

  // 端末ごとの単調増加カウンター。同じスナップショットの再同期で時間を二重加算しない。
  function mergeTime(a, b) {
    if (!a || !b || a.monday !== b.monday) return !a || (b && b.monday > a.monday) ? b : a;
    const rows = new Map(Object.entries(a.rows || {}));
    for (const [k, ms] of Object.entries(b.rows || {})) {
      if (Number.isFinite(ms)) rows.set(k, Math.max(Number(rows.get(k)) || 0, ms));
    }
    return { monday: a.monday, rows: Object.fromEntries(rows) };
  }

  // 日・端末・ステージごとの累計は、同期のたびに足さず大きい方を残す。
  function mergeDates(a, b) {
    const dates = new Map(Object.entries(a || {}));
    for (const [date, rows] of Object.entries(b || {})) {
      dates.set(date, mergeTime({ rows: dates.get(date) }, { rows }).rows);
    }
    return Object.fromEntries(dates);
  }

  function savedWeeks(rec) {
    const t = rec?.studyTime;
    return t?.monday ? mergeDates(rec.studyWeeks, { [t.monday]: t.rows }) : rec?.studyWeeks || {};
  }

  function addTime(rec, now, stageId, device, ms) {
    const monday = week(now);
    const date = day(now);
    const key = device + ':' + stageId;
    const duration = Math.min(60000, Math.max(0, Math.round(ms)));
    if (!duration) return;
    if (!rec.studyDays || typeof rec.studyDays !== 'object' || Array.isArray(rec.studyDays)) rec.studyDays = {};
    if (!rec.studyDays[date] || typeof rec.studyDays[date] !== 'object') rec.studyDays[date] = {};
    const daily = rec.studyDays[date];
    daily[key] = (Number(daily[key]) || 0) + duration;
    if (rec.studyTime?.monday !== monday) {
      const weeks = savedWeeks(rec);
      rec.studyTime = { monday, rows: weeks[monday] || {} };
      delete weeks[monday];
      rec.studyWeeks = weeks;
    }
    if (!rec.studyTime.rows || typeof rec.studyTime.rows !== 'object' || Array.isArray(rec.studyTime.rows)) rec.studyTime.rows = {};
    const rows = rec.studyTime.rows;
    rows[key] = (Number(rows[key]) || 0) + duration;
  }

  function report(rec, range, now, remote) {
    const monday = week(now);
    const data = remote ? rec.studyCounts : counts(rec.history, monday);
    const ids = new Set(range.stages.map((s) => s.id));
    let total = 0, correct = 0, ms = 0;
    if (data?.monday === monday) for (const id of ids) {
      const row = data.rows?.[id];
      if (!Array.isArray(row) || !Number.isInteger(row[0]) || !Number.isInteger(row[1]) ||
          row[1] < 0 || row[1] > row[0]) continue;
      total += row[0]; correct += row[1];
    }
    if (rec.studyTime?.monday === monday) for (const [key, n] of Object.entries(rec.studyTime.rows || {})) {
      if (ids.has(key.slice(key.indexOf(':') + 1)) && Number.isFinite(n) && n > 0) ms += n;
    }
    return { total, correct, ms, available: !remote || !!data };
  }

  // １日１本問の基本点は最大25。誤答の５点＋類題成功の20点も同じ上限にする。
  function rewards(rec, events, session, now) {
    const today = day(now);
    const history = items(rec.history);
    const h = events.find((e) => e.kind === 'history');
    const earlier = (k) => items(rec.xpLog).some((e) => e.kind === k && e.stageId === session.stageId && day(e.at) === today);
    let out = events.filter((e) => !['stageClear', 'learnback'].includes(e.kind) || !earlier(e.kind));
    if (!h || h.phase === 'warmup') return out;
    const step = session.queue[session.index];
    const source = step.sourceId || (h.phase === 'retry' && session.queue[session.index - 1]?.problemId);
    const repeated = history.some((e) => e.problemId === h.problemId && day(e.at) === today);
    const alreadyRetried = source && history.some((e) => e.sourceId === source && day(e.at) === today);
    const alreadySolved = source && history.some((e) => e.problemId === source && e.correct && day(e.at) === today);
    if (source) out = out.map((e) => e === h ? Object.assign({}, h, { sourceId: source }) : e);
    out = out.filter((e) => {
      if (!['answer', 'correct', 'firstTry', 'retryCorrect'].includes(e.kind)) return true;
      if (repeated || alreadyRetried || alreadySolved) return false;
      return h.phase !== 'retry' || e.kind === 'retryCorrect';
    });
    const yesterday = history.some((e) => e.conceptId === h.conceptId && !e.correct && e.phase !== 'warmup' &&
      xp.daysBetween(day(e.at), today) === 1);
    if (h.correct && yesterday && !history.some((e) => e.conceptId === h.conceptId && e.correct &&
        e.phase !== 'warmup' && day(e.at) === today)) out.push({ kind: 'nextDay' });
    return out;
  }

  const api = { week, scope, select, retry, counts, mergeTime, mergeDates, savedWeeks, addTime, report, rewards };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RikaQuest.study = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
