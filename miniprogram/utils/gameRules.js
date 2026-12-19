// 猫乐园小游戏的规则：发牌、回放校验、计分。
//
// 这个文件有两份，内容必须完全一致：
//   miniprogram/utils/gameRules.js        前端用它发牌、走棋、算分
//   functionsCloud/unionOp/gameRules.js   云函数用它回放整局、重新算分
// 改一份就同步另一份，`npm run game:check` 会校验两份一致并跑一遍回放自测。
//
// 防作弊的思路：开局时云函数给一个随机种子，盘面（拼图的打乱、翻牌的摆放、合成咪的出子）
// 全由种子决定；交卷时上报操作序列，云函数用同一套规则从头回放，回放不通过或用时不合理就拒收，
// 分数也由云函数按回放结果重算，不采信前端的分数。猜猫的答案只在云端，由云端判对错。
//
// 只用 ES5 语法 + module.exports，小程序和云函数都能直接 require。

var VERSION = 4;
var MODES = {
  sprint: { game: 'guess', questions: 10, limitMs: 10000, thresholds: [5, 8, 10] },
  challenge: { game: 'guess', lives: 5, recoverEvery: 3, thresholds: [5, 10, 20] },
  memory6: { game: 'memory', pairs: 6, cols: 3, thresholds: [9, 12] },
  memory8: { game: 'memory', pairs: 8, cols: 4, thresholds: [12, 16] },
  memory12: { game: 'memory', pairs: 12, cols: 4, thresholds: [19, 24] },
  puzzle3: { game: 'puzzle', n: 3, min: 6, thresholds: [6, 8] },
  puzzle4: { game: 'puzzle', n: 4, min: 12, thresholds: [12, 15] },
  puzzle5: { game: 'puzzle', n: 5, min: 20, thresholds: [20, 25] },
  merge: { game: 'merge', undos: 3 }
};
var MIN_OP_MS = { memory: 300, puzzle: 250, merge: 70, guess: 300 };

// 规则有变的玩法单独换榜，保留其余成绩。
function versionFor(mode) {
  if (mode === 'challenge' || mode === 'merge') return VERSION;
  return MODES[mode].game === 'puzzle' ? 3 : 2;
}

function stars(mode, result) {
  var conf = MODES[mode];
  var t = conf.thresholds;
  if (conf.game === 'guess') {
    return result.correct >= t[2] ? 3 : result.correct >= t[1] ? 2 : result.correct >= t[0] ? 1 : 0;
  }
  if (!t) return 0;
  var count = result.moves;
  return count <= t[0] ? 3 : count <= t[1] ? 2 : 1;
}

function guessStage(mode, correct) {
  var stage = mode === 'sprint' ? 0 : Math.min(3, Math.floor(correct / 10));
  return { stage: stage, limitMs: [10000, 8000, 6000, 5000][stage] };
}

function challengeLives(lives, streak) {
  var conf = MODES.challenge;
  if (!streak) return lives - 1;
  return Math.min(conf.lives, lives + (streak % conf.recoverEvery === 0 ? 1 : 0));
}

function guessResult(mode, answers) {
  var out = { correct: 0, maxStreak: 0, ms: 0 };
  var streak = 0;
  for (var i = 0; i < answers.length; i++) {
    var a = answers[i];
    if (a.correct) {
      out.correct++;
      out.maxStreak = Math.max(out.maxStreak, ++streak);
      out.ms += a.ms;
    } else {
      streak = 0;
      out.ms += guessStage(mode, out.correct).limitMs;
    }
  }
  return out;
}

// 排序键全部升序。展示与排名都按百分秒取整。
function fields(mode) {
  if (mode === 'challenge') return ['correct', 'maxStreak', 'ms'];
  if (mode === 'sprint') return ['correct', 'ms'];
  if (mode === 'merge') return ['score', 'top'];
  return ['moves', 'ms'];
}

function sortKeys(mode, row) {
  var keys = { sort1: 0, sort2: 0, sort3: 0 };
  fields(mode).forEach(function (key, i) {
    var v = row[key];
    keys['sort' + (i + 1)] = key === 'ms' ? Math.round(v / 10) :
      (key === 'moves' ? v : -v);
  });
  return keys;
}

function resultGap(mode, a, b) {
  var left = sortKeys(mode, a);
  var right = sortKeys(mode, b);
  var names = fields(mode);
  for (var i = 0; i < names.length; i++) {
    var key = 'sort' + (i + 1);
    var diff = left[key] - right[key];
    if (diff) return { field: names[i], value: Math.abs(diff) * (names[i] === 'ms' ? 10 : 1), better: diff < 0 };
  }
  return null;
}

// ---------- 随机数：mulberry32，种子是 32 位无符号整数 ----------
function rng(seed) {
  var a = (Number(seed) >>> 0) || 1;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    var t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function newSeed() {
  return (Math.floor(Math.random() * 4294967295) + 1) >>> 0;
}

function shuffleWith(rand, list) {
  var a = list.slice();
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(rand() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// ---------- 拼图 ----------
// perm[pos] = 这个位置上放的是原图的第几块；perm[i] === i 表示放对了
function dealPuzzle(seed, n) {
  var rand = rng(seed);
  var size = n * n;
  var ids = [];
  for (var i = 0; i < size; i++) ids.push(i);
  // 先洗牌，再从相邻位置间选出切点。每段首尾相连成为一个环。
  // 环数固定为 size - min，因此任意种子都恰好需要 min 次交换。
  var order = shuffleWith(rand, ids);
  var cycles = size - MODES['puzzle' + n].min;
  var cuts = shuffleWith(rand, ids.slice(1)).slice(0, cycles - 1);
  var perm = [];
  var start = 0;
  for (var j = 0; j < size; j++) {
    var end = j === size - 1 || cuts.indexOf(j + 1) !== -1;
    perm[order[j]] = order[end ? start : j + 1];
    if (end) start = j + 1;
  }
  return perm;
}

function misplaced(perm) {
  var c = 0;
  for (var i = 0; i < perm.length; i++) if (perm[i] !== i) c++;
  return c;
}

// 交换任意两块时，最少交换次数 = 块数 − 置换的环数
function minSwaps(perm) {
  var seen = [];
  var cycles = 0;
  for (var i = 0; i < perm.length; i++) {
    if (seen[i]) continue;
    cycles++;
    var j = i;
    while (!seen[j]) { seen[j] = true; j = perm[j]; }
  }
  return perm.length - cycles;
}

function solved(perm) {
  return misplaced(perm) === 0;
}

// 交换两个位置上的块。放对的块已锁住，不允许再动
function puzzleSwap(perm, a, b) {
  if (typeof a !== 'number' || typeof b !== 'number' || a % 1 !== 0 || b % 1 !== 0 || a === b || a < 0 || b < 0 || a >= perm.length || b >= perm.length) return false;
  if (perm[a] === a || perm[b] === b) return false;
  var t = perm[a]; perm[a] = perm[b]; perm[b] = t;
  return true;
}

// swaps：[[a, b], ...]，位置下标
function replayPuzzle(seed, n, swaps) {
  var perm = dealPuzzle(seed, n);
  if (minSwaps(perm) !== MODES['puzzle' + n].min) return { ok: false, reason: 'bad layout' };
  if (!Array.isArray(swaps)) return { ok: false, reason: 'bad swaps' };
  for (var i = 0; i < swaps.length; i++) {
    var s = swaps[i];
    if (!Array.isArray(s) || s.length !== 2 || !puzzleSwap(perm, s[0], s[1])) return { ok: false, reason: 'illegal swap ' + i };
    if (solved(perm) && i !== swaps.length - 1) return { ok: false, reason: 'moves after solved' };
  }
  if (!solved(perm)) return { ok: false, reason: 'not solved' };
  return { ok: true, moves: swaps.length };
}

// ---------- 记忆翻牌 ----------
// 返回每个位置是第几对（0 ~ pairs-1），每对出现两次；同一对的两张牌用同一只猫的两张不同照片，
// 用哪只猫、哪两张照片由前端决定，和校验无关
function dealMemory(seed, pairs) {
  var cards = [];
  for (var p = 0; p < pairs; p++) cards.push(p, p);
  return shuffleWith(rng(seed), cards);
}

// flips：[[i, j], ...]，每次翻开的两个位置
function replayMemory(seed, pairs, flips) {
  var layout = dealMemory(seed, pairs);
  var got = [];
  var left = pairs;
  var combo = 0;
  var maxCombo = 0;
  if (!Array.isArray(flips)) return { ok: false, reason: 'bad flips' };
  for (var k = 0; k < flips.length; k++) {
    var f = flips[k];
    if (!Array.isArray(f) || f.length !== 2) return { ok: false, reason: 'bad flip ' + k };
    var a = f[0];
    var b = f[1];
    if (typeof a !== 'number' || typeof b !== 'number' || a % 1 !== 0 || b % 1 !== 0 || a === b || !(a >= 0 && a < layout.length) || !(b >= 0 && b < layout.length)) return { ok: false, reason: 'bad flip ' + k };
    if (got[a] || got[b]) return { ok: false, reason: 'flipped matched ' + k };
    if (layout[a] === layout[b]) {
      got[a] = got[b] = true;
      maxCombo = Math.max(maxCombo, ++combo);
      left--;
      if (left === 0 && k !== flips.length - 1) return { ok: false, reason: 'moves after done' };
    } else combo = 0;
  }
  if (left !== 0) return { ok: false, reason: 'not done' };
  return { ok: true, moves: flips.length, maxCombo: maxCombo };
}

// ---------- 合成咪（4×4，2048 规则） ----------
// 棋子 { id, lv }；开局两只 1 级，此后每十只里九只 1 级、一只 2 级，位置和等级都由种子决定
var MERGE_SIZE = 4;

function mergeNew(seed) {
  var state = { rand: rng(seed), grid: [], bag: [], score: 0, dirs: '', redo: '', undos: 0, nextId: 1, top: 0 };
  for (var i = 0; i < MERGE_SIZE * MERGE_SIZE; i++) state.grid.push(null);
  mergeSpawn(state);
  mergeSpawn(state);
  return state;
}

function mergeSpawn(state) {
  var empty = [];
  for (var i = 0; i < state.grid.length; i++) if (!state.grid[i]) empty.push(i);
  if (!empty.length) return null;
  var at = empty[Math.floor(state.rand() * empty.length)];
  var lv = 1;
  if (state.nextId > 2) {
    if (!state.bag.length) state.bag = shuffleWith(state.rand, [1,1,1,1,1,1,1,1,1,2]);
    lv = state.bag.pop();
  }
  var tile = { id: state.nextId++, lv: lv };
  state.grid[at] = tile;
  if (lv > state.top) state.top = lv;
  return { at: at, tile: tile };
}

// 按方向取出 4 条线，每条线从「靠墙的一端」开始
function mergeLine(dir, k) {
  var idx = [];
  for (var j = 0; j < MERGE_SIZE; j++) {
    if (dir === 'L') idx.push(k * MERGE_SIZE + j);
    else if (dir === 'R') idx.push(k * MERGE_SIZE + (MERGE_SIZE - 1 - j));
    else if (dir === 'U') idx.push(j * MERGE_SIZE + k);
    else idx.push((MERGE_SIZE - 1 - j) * MERGE_SIZE + k);
  }
  return idx;
}

// 走一步。返回 null 表示这个方向走不动（不算一步、不出新子）
// 返回的 moves 供前端做动画：每颗旧子滑到哪里，merged 是合出来的新子和它吃掉的两颗
function mergeMove(state, dir) {
  if ('LRUD'.indexOf(dir) < 0 || dir.length !== 1) return null;
  var changed = false;
  var slides = [];
  var merged = [];
  for (var k = 0; k < MERGE_SIZE; k++) {
    var idx = mergeLine(dir, k);
    var row = [];
    for (var j = 0; j < idx.length; j++) if (state.grid[idx[j]]) row.push({ tile: state.grid[idx[j]], from: idx[j] });
    var out = [];
    for (var r = 0; r < row.length; r++) {
      var to = idx[out.length];
      if (row[r + 1] && row[r + 1].tile.lv === row[r].tile.lv) {
        var nt = { id: state.nextId++, lv: row[r].tile.lv + 1 };
        slides.push({ id: row[r].tile.id, from: row[r].from, to: to, gone: true });
        slides.push({ id: row[r + 1].tile.id, from: row[r + 1].from, to: to, gone: true });
        merged.push({ at: to, tile: nt, from: [row[r].tile.id, row[r + 1].tile.id] });
        state.score += Math.pow(2, nt.lv);
        if (nt.lv > state.top) state.top = nt.lv;
        out.push(nt);
        r++;
      } else {
        slides.push({ id: row[r].tile.id, from: row[r].from, to: to });
        out.push(row[r].tile);
      }
    }
    for (var m = 0; m < idx.length; m++) {
      var next = out[m] || null;
      var prev = state.grid[idx[m]];
      if ((prev && prev.id) !== (next && next.id)) changed = true;
      state.grid[idx[m]] = next;
    }
  }
  if (!changed) return null;
  var spawned = mergeSpawn(state);
  return { slides: slides, merged: merged, spawned: spawned, top: state.top };
}

function mergeCanMove(state) {
  var g = state.grid;
  for (var i = 0; i < g.length; i++) {
    if (!g[i]) return true;
    if (i % MERGE_SIZE < MERGE_SIZE - 1 && g[i + 1] && g[i + 1].lv === g[i].lv) return true;
    if (i + MERGE_SIZE < g.length && g[i + MERGE_SIZE] && g[i + MERGE_SIZE].lv === g[i].lv) return true;
  }
  return false;
}

// 操作串保留撤销 Z、重做 Y。撤销时按原种子重放保留的步，恢复随机序列和分数。
function mergeAction(state, seed, action) {
  if (action === 'Z') {
    if (!state.dirs || state.undos >= MODES.merge.undos || !mergeCanMove(state)) return null;
    var prev = mergeNew(seed);
    prev.dirs = state.dirs.slice(0, -1);
    prev.redo = state.dirs.slice(-1) + state.redo;
    prev.undos = state.undos + 1;
    for (var i = 0; i < prev.dirs.length; i++) mergeMove(prev, prev.dirs.charAt(i));
    return { state: prev };
  }
  var dir = action === 'Y' ? state.redo.charAt(0) : action;
  if (!dir) return null;
  var move = mergeMove(state, dir);
  if (!move) return null;
  state.dirs += dir;
  state.redo = action === 'Y' ? state.redo.slice(1) : '';
  return { state: state, move: move };
}

function restoreMerge(seed, actions) {
  if (typeof actions !== 'string' || !/^[LRUDZY]*$/.test(actions)) return { ok: false, reason: 'bad actions' };
  var state = mergeNew(seed);
  for (var i = 0; i < actions.length; i++) {
    var step = mergeAction(state, seed, actions.charAt(i));
    if (!step) return { ok: false, reason: 'illegal action ' + i };
    state = step.state;
  }
  return { ok: true, state: state };
}

function replayMerge(seed, actions) {
  var restored = restoreMerge(seed, actions);
  if (!restored.ok) return restored;
  var state = restored.state;
  if (mergeCanMove(state)) return { ok: false, reason: 'not over' };
  return { ok: true, moves: state.dirs.length, top: state.top, score: state.score };
}

// ---------- 用时合理性 ----------
// ms：前端上报的用时；serverMs：云端从开局到交卷的时间差；ops：操作次数
function timeOk(game, ms, serverMs, ops) {
  ms = Number(ms) || 0;
  if (!(ms > 0) || !isFinite(ms)) return false;
  if (Math.abs(ms - serverMs) > 5000) return false;
  return ms >= ops * (MIN_OP_MS[game] || 0);
}

module.exports = {
  VERSION: VERSION,
  versionFor: versionFor,
  guessStage: guessStage,
  challengeLives: challengeLives,
  guessResult: guessResult,
  sortKeys: sortKeys,
  resultGap: resultGap,
  MODES: MODES,
  MIN_OP_MS: MIN_OP_MS,
  stars: stars,
  rng: rng,
  newSeed: newSeed,
  shuffleWith: shuffleWith,
  dealPuzzle: dealPuzzle,
  minSwaps: minSwaps,
  puzzleSwap: puzzleSwap,
  solved: solved,
  replayPuzzle: replayPuzzle,
  dealMemory: dealMemory,
  replayMemory: replayMemory,
  MERGE_SIZE: MERGE_SIZE,
  mergeNew: mergeNew,
  mergeMove: mergeMove,
  mergeAction: mergeAction,
  mergeCanMove: mergeCanMove,
  restoreMerge: restoreMerge,
  replayMerge: replayMerge,
  timeOk: timeOk,
};
