(function (root) {
  'use strict';
  // 授業ログと理科クエストで共通の期間集計。日付は端末の暦日。両端を含める。
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const pad = n => String(n).padStart(2, '0');
  function localDay(value) {
    const d = new Date(value);
    return [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
  }

  function shift(date, n) {
    const d = new Date(date + 'T12:00:00');
    d.setDate(d.getDate() + n);
    return localDay(d);
  }

  function validDate(date) {
    return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && shift(date, 0) === date;
  }

  function preset(name, now) {
    const today = localDay(now);
    const monday = shift(today, -((new Date(now).getDay() + 6) % 7));
    if (name === 'today') return { from: today, to: today };
    if (name === 'last') return { from: shift(monday, -7), to: shift(monday, -1) };
    if (name === 'month') return { from: today.slice(0, 8) + '01', to: today };
    return { from: monday, to: shift(monday, 6) };
  }

  function dateError(from, to) {
    if (!validDate(from) || !validDate(to)) return '開始日と終了日を入力してください。';
    if (from > to) return '終了日は開始日と同じ日か、それより後の日にしてください。';
    return '';
  }

  // 各本問の「直前に解いた日」が開始日より前なら、この期間で初めて解いた問題。
  // 同じ日・前回日・ステージの分はまとめ、問題ID、時刻、選択肢は渡さない。
  function buildIndex(history) {
    const first = new Map();
    const groups = new Map();
    const sorted = [];
    for (const h of history) {
      if (h?.phase !== 'main' || !h.problemId || !h.stageId || typeof h.correct !== 'boolean') continue;
      const at = Date.parse(h.at);
      if (Number.isFinite(at)) sorted.push({ h, at });
    }
    sorted.sort((a, b) => a.at - b.at);
    for (const { h, at } of sorted) {
      const day = localDay(at);
      const prev = first.get(h.problemId) || '';
      if (prev === day) continue;
      first.set(h.problemId, day);
      if (!groups.has(h.stageId)) groups.set(h.stageId, new Map());
      const group = groups.get(h.stageId);
      const key = day + prev;
      if (!group.has(key)) group.set(key, [day, prev, 0, 0]);
      const row = group.get(key);
      row[2]++;
      if (h.correct) row[3]++;
    }
    return Object.fromEntries([...groups].map(([id, rows]) => [id, [...rows.values()]]));
  }

  function periodData(rec, from, to) {
    if (dateError(from, to)) return { kind: 'broken' };
    const counts = new Map(), times = new Map(), partial = new Set();
    const malformed = { kind: 'broken' };
    let known = false;
    if (object(rec.studyIndex)) {
      known = true;
      for (const [id, rows] of Object.entries(rec.studyIndex)) {
        if (!Array.isArray(rows)) return malformed;
        const pair = [0, 0];
        for (const row of rows) {
          if (!Array.isArray(row)) return malformed;
          const [d, prev, n, correct] = row;
          if (!validDate(d) || (prev !== '' && (!validDate(prev) || prev >= d)) ||
              !Number.isSafeInteger(n) || !Number.isSafeInteger(correct) || correct < 0 || correct > n) return malformed;
          if (d >= from && d <= to && prev < from) {
            pair[0] += n; pair[1] += correct;
          }
        }
        if (pair[0]) counts.set(id, pair);
      }
    } else if (rec.studyCounts?.monday === from && shift(from, 6) === to) {
      if (!object(rec.studyCounts.rows)) return malformed;
      known = true;
      for (const [id, row] of Object.entries(rec.studyCounts.rows)) {
        if (!Array.isArray(row) || !Number.isSafeInteger(row[0]) || !Number.isSafeInteger(row[1]) ||
            row[1] < 0 || row[1] > row[0]) return malformed;
        counts.set(id, [row[0], row[1]]);
      }
    }

    // 日別の記録に含まれる分は、旧版の週計から差し引く。同じ端末・日・ステージを二重計上しない。
    const days = rec.studyDays || {};
    const weeks = { ...rec.studyWeeks };
    if (rec.studyTime?.monday) weeks[rec.studyTime.monday] = rec.studyTime.rows;
    const add = (id, ms) => times.set(id, (times.get(id) || 0) + ms);
    const stage = key => key.slice(key.indexOf(':') + 1);
    const validMs = ms => Number.isSafeInteger(ms) && ms >= 0;
    let timeKnown = false;
    for (const [date, rows] of Object.entries(days)) {
      if (date < from || date > to) continue;
      if (!validDate(date) || !object(rows)) return malformed;
      timeKnown = true;
      for (const [key, ms] of Object.entries(rows)) {
        if (!validMs(ms)) return malformed;
        add(stage(key), ms);
      }
    }
    for (const [monday, rows] of Object.entries(weeks)) {
      if (monday > to || shift(monday, 6) < from) continue;
      if (!validDate(monday) || !object(rows)) return malformed;
      const whole = from <= monday && to >= shift(monday, 6);
      const dates = Array.from({length: 7}, (_, i) => shift(monday, i));
      for (const [key, ms] of Object.entries(rows)) {
        if (!validMs(ms)) return malformed;
        const extra = ms - dates.reduce((sum, d) => sum + (Number(days[d]?.[key]) || 0), 0);
        if (extra <= 0) continue;
        if (whole) { add(stage(key), extra); timeKnown = true; }
        else partial.add(stage(key));
      }
      if (whole) timeKnown = true;
    }
    if (!known && !timeKnown && !partial.size) {
      if (!rec.studyCounts && !rec.studyTime) return { kind: 'unavailable' };
      return { kind: 'stale' };
    }
    return { kind: 'ok', counts: known ? counts : null, times, partial };
  }

  // 日付の入力中に古い集計を別の期間の値に見せない。入力欄自体は作り直さない。
  function dateControls(el, now, changed) {
    const choices = [['week','今週'], ['last','先週'], ['today','今日'], ['month','今月（今日まで）'], ['custom','期間指定']];
    const select = el('select', { 'aria-label': '集計期間' }, choices.map(([value, text]) => el('option', { value, text })));
    const from = el('input', { type: 'date', 'aria-label': '開始日', required: true });
    const to = el('input', { type: 'date', 'aria-label': '終了日', required: true });
    const error = el('p', { class: 'period-error', role: 'alert', hidden: true });
    const field = (label, control) => el('label', {}, [label, control]);
    const root = el('div', { class: 'period-picker' }, [
      field('集計期間', select), field('開始日', from), field('終了日', to), error,
    ]);
    function read() {
      const message = dateError(from.value, to.value);
      error.hidden = !message;
      error.textContent = message;
      return message ? null : { from: from.value, to: to.value };
    }
    function reset() {
      if (select.value !== 'custom') {
        const dates = preset(select.value, now());
        from.value = dates.from;
        to.value = dates.to;
      }
    }
    select.value = 'week';
    reset();
    select.addEventListener('change', () => { reset(); changed(); });
    for (const input of [from, to]) {
      input.addEventListener('input', () => { select.value = 'custom'; changed(); });
      input.addEventListener('change', () => { select.value = 'custom'; changed(); });
    }
    return { root, read, reset };
  }

  function metrics(data, stages) {
    let total = 0, right = 0, ms = 0, partial = false;
    for (const id of stages) {
      const row = data.counts?.get(id);
      if (row) { total += row[0]; right += row[1]; }
      ms += data.times.get(id) || 0;
      if (data.partial?.has(id)) partial = true;
    }
    const time = ms === 0 ? '—' : ms < 60000 ? '１分未満' : Math.round(ms / 60000) + '分';
    return {
      time: time + (partial ? '※' : ''),
      questions: data.counts ? total + '問' : '—',
      rate: total ? Math.round(100 * right / total) + '%（' + right + '/' + total + '）' : '—',
    };
  }
  const api = { localDay, shift, validDate, preset, dateError, buildIndex, periodData, dateControls, metrics };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RikaQuest.period = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
