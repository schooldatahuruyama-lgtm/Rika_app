// ひかりボード（別のアプリ）の盤を解説の場所に出すための計算（対応表は content/tutor-boards.js）
// 盤の URL、盤から届く postMessage の確かめ、枠の高さ、開けなかったあとの待ち時間を決める。
// 画面に描くのは ui-screens.js。ここは DOM にはさわらない。
(function (root) {
  'use strict';

  const BOARD_ID_RE = /^[a-z0-9-]{1,40}$/;
  const SOURCE = 'hikari-board';
  const TYPES = ['ready', 'size', 'error'];

  function isObject(x) { return typeof x === 'object' && x !== null && !Array.isArray(x); }
  function has(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  // そのステージに出す盤 → [{ id, title }]。対応がない・表が正しくないときは []
  function boardsFor(table, stageId) {
    if (!isObject(table) || !isObject(table.BOARDS) || !isObject(table.STAGES)) return [];
    if (typeof stageId !== 'string' || !has(table.STAGES, stageId)) return [];
    const ids = table.STAGES[stageId];
    if (!Array.isArray(ids)) return [];
    const out = [];
    ids.forEach((id) => {
      // BOARDS にない id・文字列でない id・重複した id は取りのぞく
      if (typeof id !== 'string' || !has(table.BOARDS, id)) return;
      if (out.some((b) => b.id === id)) return;
      out.push({ id, title: table.BOARDS[id] });
    });
    return out;
  }

  // 盤のあとに、解説カードも続けて出すステージか（盤が解説の一部だけに当たるもの。table.KEEP_CARDS）
  function keepsCards(table, stageId) {
    if (!isObject(table) || !Array.isArray(table.KEEP_CARDS) || typeof stageId !== 'string') return false;
    return table.KEEP_CARDS.indexOf(stageId) !== -1;
  }

  // http(s) の正しい URL だけを URL にする。ほかは null
  function parseBase(baseUrl) {
    if (typeof baseUrl !== 'string') return null;
    let url;
    try { url = new URL(baseUrl); } catch (e) { return null; }
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  }

  // 盤の URL（<baseUrl>?board=<盤の id>&embed=1）。元の URL のクエリとハッシュは捨てる
  function boardUrl(baseUrl, boardId) {
    const url = parseBase(baseUrl);
    if (!url || typeof boardId !== 'string' || !BOARD_ID_RE.test(boardId)) return null;
    url.search = '';
    url.hash = '';
    url.searchParams.set('board', boardId);
    url.searchParams.set('embed', '1');
    return url.href;
  }

  function originOf(baseUrl) {
    const url = parseBase(baseUrl);
    return url ? url.origin : null;
  }

  // 盤から届いた postMessage を確かめる → { type, board, height }。ひかりボードのものでなければ null
  function parseMessage(data, origin, expectedOrigin) {
    if (typeof expectedOrigin !== 'string' || origin !== expectedOrigin) return null;
    if (!isObject(data) || data.source !== SOURCE || TYPES.indexOf(data.type) === -1) return null;
    const h = data.height;
    return {
      type: data.type,
      board: typeof data.board === 'string' ? data.board : null,
      height: typeof h === 'number' && Number.isFinite(h) && h > 0 ? Math.ceil(h) : null,
    };
  }

  // 枠の高さ（px）。height が null・正しくないときは既定の高さ、ほかは min〜max に収める
  function frameHeight(height, limits) {
    if (typeof height !== 'number' || !Number.isFinite(height) || height <= 0) return limits.defaultHeightPx;
    return Math.min(limits.maxHeightPx, Math.max(limits.minHeightPx, height));
  }

  // 盤を試してよいか。開けなかった時刻（failedAt）から retryAfterMs たつまでは試さない
  function canTry(failedAt, now, retryAfterMs) {
    if (typeof failedAt !== 'number' || !Number.isFinite(failedAt)) return true;   // 一度も失敗していない
    if (now < failedAt) return true;   // 時計が戻った
    return now - failedAt >= retryAfterMs;
  }

  const api = { boardsFor, keepsCards, boardUrl, originOf, parseMessage, frameHeight, canTry };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RikaQuest = Object.assign(root.RikaQuest || {}, { tutor: api });
})(typeof globalThis !== 'undefined' ? globalThis : this);
