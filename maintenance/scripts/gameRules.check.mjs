#!/usr/bin/env node
// 小游戏规则自检：npm run game:check
//   1. 前端 miniprogram/utils/gameRules.js 和云函数 functionsCloud/unionOp/gameRules.js 必须逐字一致
//   2. 回放校验：正常的一局能通过，篡改过的操作序列会被拒
//   3. 标定参考：用模拟玩家跑几百局，打印各模式的操作数分布，标定三星目标时看这个

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const FRONT = path.join(ROOT, 'miniprogram/utils/gameRules.js')
const CLOUD = path.join(ROOT, 'functionsCloud/unionOp/gameRules.js')

let failed = 0
const check = (cond, msg) => {
  if (cond) return
  failed++
  console.error('✗ ' + msg)
}

check(fs.readFileSync(FRONT, 'utf8') === fs.readFileSync(CLOUD, 'utf8'),
  'gameRules.js 两份不一致：改完前端那份后复制到 functionsCloud/unionOp/')

const R = createRequire(import.meta.url)(FRONT)
const pct = (list, p) => list.slice().sort((a, b) => a - b)[Math.floor(list.length * p)]

// ---------- 拼图：按环交换就是最少步数 ----------
function solvePuzzle(perm) {
  const p = perm.slice()
  const swaps = []
  for (let i = 0; i < p.length; i++) {
    while (p[i] !== i) {
      // 把位置 i 上的块送回它的原位
      const to = p[i]
      swaps.push([i, to])
      R.puzzleSwap(p, i, to)
    }
  }
  return swaps
}
for (const [n, expected] of [[3, 6], [4, 12], [5, 20]]) {
  const mode = 'puzzle' + n
  const distribution = new Map()
  const layouts = new Set()
  for (let s = 1; s <= 1000; s++) {
    const seed = s * 7919
    const perm = R.dealPuzzle(seed, n)
    layouts.add(perm.join(','))
    const min = R.minSwaps(perm)
    distribution.set(min, (distribution.get(min) || 0) + 1)
    check(!R.solved(perm) && min === expected, mode + ' 初始排列不符合难度')
    const swaps = solvePuzzle(perm)
    const res = R.replayPuzzle(seed, n, swaps)
    check(res.ok && res.moves === expected, mode + ' 最优解回放失败，种子 ' + seed)
    check(!('least' in res || 'extraMoves' in res), mode + ' 返回了旧成绩字段')
  }
  check(layouts.size > 1, mode + ' 不同种子未打乱布局')
  console.log(mode + ' 打乱步数分布：' + [...distribution].map(([steps, count]) => steps + ' 步 ' + count + ' 局').join('，'))
  const fast = { moves: expected + 2, ms: 5000 }
  const slow = { moves: expected, ms: 20000 }
  const gap = R.resultGap(mode, slow, fast)
  check(R.sortKeys(mode, fast).sort1 === fast.moves && gap?.better && gap.field === 'moves' && gap.value === 2, mode + ' 总步数优先')
  const seed = 42
  const swaps = solvePuzzle(R.dealPuzzle(seed, n))
  check(!R.replayPuzzle(seed, n, swaps.slice(0, -1)).ok, `拼图 ${n} 少一步也通过了`)
  check(!R.replayPuzzle(seed + 1, n, swaps).ok, `拼图 ${n} 换了种子也通过了`)
}

// ---------- 翻牌：模拟「记性完美」的玩家 ----------
function playMemory(seed, pairs) {
  const layout = R.dealMemory(seed, pairs)
  const rand = R.rng(seed ^ 0xabcdef)
  const known = new Map() // pair -> 见过的位置
  const got = new Set()
  const flips = []
  const unseen = () => layout.map((_, i) => i).filter((i) => !got.has(i) && ![...known.values()].flat().includes(i))
  while (got.size < layout.length) {
    // 已知一整对，直接翻
    const pair = [...known.entries()].find(([, pos]) => pos.length === 2)
    if (pair) {
      flips.push(pair[1]); pair[1].forEach((i) => got.add(i)); known.delete(pair[0]); continue
    }
    const pool = unseen()
    const a = pool[Math.floor(rand() * pool.length)]
    const seenA = known.get(layout[a])
    let b
    if (seenA) b = seenA[0]
    else {
      const rest = pool.filter((i) => i !== a)
      b = rest[Math.floor(rand() * rest.length)]
    }
    flips.push([a, b])
    if (layout[a] === layout[b]) { got.add(a); got.add(b); known.delete(layout[a]); continue }
    for (const i of [a, b]) {
      const list = known.get(layout[i]) || []
      if (!list.includes(i)) list.push(i)
      known.set(layout[i], list)
    }
  }
  return flips
}
for (const mode of ['memory6', 'memory8', 'memory12']) {
  const pairs = R.MODES[mode].pairs
  const ratios = []
  for (let s = 1; s <= 400; s++) {
    const flips = playMemory(s * 104729, pairs)
    const res = R.replayMemory(s * 104729, pairs, flips)
    check(res.ok, `翻牌 ${mode} 种子 ${s} 回放失败 ${JSON.stringify(res)}`)
    ratios.push(flips.length / pairs)
  }
  console.log(`${mode} 记性完美的玩家 翻牌次数/对数：中位 ${pct(ratios, 0.5).toFixed(2)}，前 10% ${pct(ratios, 0.1).toFixed(2)}，后 10% ${pct(ratios, 0.9).toFixed(2)}`)
}
{
  const flips = playMemory(5, 6)
  check(!R.replayMemory(5, 6, flips.slice(0, -1)).ok, '翻牌少一步也通过了')
  check(!R.replayMemory(5, 6, flips.concat([[0, 1]])).ok, '翻牌完成后多一步也通过了')
}

// ---------- 合成咪：无路可走才结算，撤销和重做不重复加分 ----------
for (let seed = 1; seed <= 100; seed++) {
  let state = R.mergeNew(seed)
  let log = ''
  let score = 0
  while (R.mergeCanMove(state)) {
    for (const dir of 'DLRU') {
      const step = R.mergeAction(state, seed, dir)
      if (!step) continue
      log += dir
      for (const m of step.move.merged) score += 2 ** m.tile.lv
      break
    }
  }
  const end = R.replayMerge(seed, log)
  check(end.ok && end.score === score && end.moves === log.length, '合成计分回放')
  check(!R.replayMerge(seed, log.slice(0, -1)).ok && !R.replayMerge(seed, log + 'Z').ok, '合成提前交卷或结束后撤销')
  const first = log.slice(0, 10)
  const early = R.replayMerge(seed, first, true)
  check(early.ok && early.moves === 10 && early.score === R.restoreMerge(seed, first).state.score, '合成主动结算')
  check(!R.replayMerge(seed, '', true).ok && !R.replayMerge(seed, 'Y', true).ok, '合成拒绝空局和非法重做')
  const rewind = R.restoreMerge(seed, first + 'ZZZ')
  const original = R.restoreMerge(seed, first.slice(0, -3))
  check(JSON.stringify(rewind.state.grid) === JSON.stringify(original.state.grid) && rewind.state.score === original.state.score, '撤销还原')
  check(!R.restoreMerge(seed, first + 'ZZZZ').ok && !R.restoreMerge(seed, 'Y').ok, '撤销和重做限制')
  const redone = R.replayMerge(seed, first + 'ZZZYYY' + log.slice(10))
  check(redone.ok && redone.score === score && redone.moves === log.length, '重做恢复随机序列')
  check(!R.restoreMerge(seed, first + 'Z' + first.slice(-1) + 'Y').ok, '重新操作后清空重做')
}
check(R.resultGap('merge', {score: 100, top: 4}, {score: 90, top: 5}).better, '先比合成分数')
check(R.resultGap('merge', {score: 100, top: 5}, {score: 100, top: 4}).better, '同分比最高等级')

// ---------- 消消乐：形状、组合、连锁、存档和云端回放 ----------
{
  const board = () => {
    const s = R.matchNew(7)
    s.grid.forEach((t, i) => { t.cat = (i % 6 + 2 * Math.floor(i / 6)) % 5 })
    return s
  }
  for (const [cells, fx] of [
    [[12, 13, 14], ''], [[12, 13, 14, 15], 'row'], [[3, 9, 15, 21], 'col'],
    [[12, 13, 14, 15, 16], 'all'], [[12, 13, 14, 20, 26], 'bomb'], [[12, 13, 14, 19, 25], 'bomb'],
  ]) {
    const s = board()
    cells.forEach(i => { s.grid[i].cat = 8 })
    const groups = R.matchGroups(s.grid)
    check(groups.length === 1 && groups[0].fx === fx && groups[0].cells.length === cells.length, '连线判定 ' + cells)
  }
  for (const [a, b, total] of [
    ['row', 'col', 12], ['row', 'bomb', 30], ['bomb', 'bomb', 25],
    ['all', 'row', 0], ['all', 'bomb', 0], ['all', 'all', 42], ['all', '', 0],
  ]) {
    const s = board(), frames = []
    s.grid[19].fx = a
    s.grid[20].fx = b
    check(R.matchStep(s, 19, 20, frames), '特殊交换')
    const f = frames[0]
    const targets = f.grid.filter(t => t.cat === f.grid[19].cat)
    if (total) check(f.gone.length === total, '组合清除范围 ' + a + b)
    else if (b) check(f.effects.length === targets.length + 1, '全消转换 ' + b)
    else check(f.gone.length === targets.length + 1, '全消交换普通猫')
    check(f.points === f.gone.length * 10 && new Set(f.gone).size === f.gone.length, '重叠不重复计分')
  }
  const invalid = board()
  const unchanged = JSON.stringify(invalid)
  check(!R.matchStep(invalid, 0, 1) && JSON.stringify(invalid) === unchanged, '无效交换不扣步、不改变棋盘')
  const target = board(), special = []
  for (const i of [12, 13, 15, 20]) target.grid[i].cat = 4
  target.grid[14].cat = 1
  target.grid[16].cat = 2
  check(R.matchStep(target, 20, 14, special) && special[0].grid[14].fx === 'row' &&
    !special[0].gone.includes(14), '特殊猫保留在滑动目标格')
  const splash = board(), triggered = []
  splash.grid[19].fx = 'all'
  splash.grid[16].fx = 'bomb'
  check(R.matchStep(splash, 19, 20, triggered) && triggered[0].effects.some(e => e.fx === 'bomb'), '全消波及特殊猫')
  const steps = [], scores = []
  let finale = 0, shuffles = 0, created = 0
  for (let seed = 1; seed <= 300; seed++) {
    const s = R.matchNew(seed), swaps = []
    check(s.grid.length === 42 && s.left === 20 && !R.matchGroups(s.grid).length, '开局无三连')
    const before = JSON.stringify(s)
    check(!R.matchStep(s, 5, 6) && !R.matchStep(s, -1, 0) && JSON.stringify(s) === before, '越界和跨行交换')
    while (s.left) {
      const pair = R.matchHint(s.grid)
      if (!pair) throw Error('死局 ' + seed)
      const frames = [], prev = s.score
      swaps.push(pair)
      check(R.matchStep(s, ...pair, frames), '有效交换')
      let sum = 0
      for (const f of frames) {
        sum += f.gone.length * (f.chain >= 6 ? 40 : (5 + f.chain * 5))
        if (f.shuffle) shuffles++
        created += f.created.length
        if (f.closing) {
          finale++
          check(!f.created.length && !f.extra && !s.left, '收尾不造特殊猫、不加步')
        }
      }
      check(s.score === prev + sum && !R.matchGroups(s.grid).length, '连锁倍率与落稳')
      check(s.left === 20 + s.bonus - s.moves && s.bonus <= 5, '奖励步数上限')
      if (s.moves === 5) {
        const restored = R.restoreMatch(seed, swaps)
        check(restored.ok && JSON.stringify(restored.state) === JSON.stringify(s), '续玩状态一致')
        check(!R.replayMatch(seed, swaps).ok && R.replayMatch(seed, swaps, true).score === s.score, '主动结算')
      }
    }
    const replay = R.replayMatch(seed, swaps)
    check(replay.ok && replay.score === s.score && replay.maxCombo === s.maxCombo &&
      replay.removed === s.counts.reduce((a, b) => a + b) && !s.grid.some(t => t.fx), '完整收尾回放')
    check(!R.replayMatch(seed, [[0, 8]], true).ok && !R.replayMatch(seed, swaps.concat([swaps[0]]), true).ok, '非法交换与结束后操作')
    steps.push(s.moves)
    scores.push(s.score)
  }
  check(finale && created && shuffles, '覆盖特殊猫生成、洗牌与收尾')
  const row = { score: 900, maxCombo: 4, removed: 75 }
  for (const field of Object.keys(row)) {
    const diff = R.resultGap('match3', row, { ...row, [field]: row[field] - 1 })
    check(diff.better && diff.field === field, '消消乐排行 ' + field)
  }
  check(!R.resultGap('match3', row, { ...row, ms: 1 }), '用时不影响排名')
  console.log('消消乐 300 局：步数中位 ' + pct(steps, .5) + '，最高 ' + Math.max(...steps) +
    '，得分中位 ' + pct(scores, .5) + '，前 10% ' + pct(scores, .9) + '，自动洗牌 ' + shuffles + ' 次')
}

// 三种消消乐共用棋盘，道具与交换按操作顺序回放。
{
  const classic = R.matchNew(1, 'matchFree'), moves = [['shuffle'], ['hammer', 0], ['swap', 0, 41]]
  for (const op of moves) check(R.matchAction(classic, op), '经典使用道具')
  let peak = classic.bestStep, shuffled = false, refills = 0
  for (let i = 1; i <= 600; i++) {
    const pair = R.matchHint(classic.grid), before = classic.score, grid = classic.grid
    const removed = classic.removed
    if (!pair || !R.matchAction(classic, pair)) throw Error('经典有效交换失败')
    moves.push(pair)
    if (grid !== classic.grid) shuffled = true
    peak = Math.max(peak, classic.score - before)
    if (i === 20) check(classic.kinds === 6, '经典引入第六只猫')
    if (i === 40) check(classic.kinds === 7, '经典引入第七只猫')
    if (Math.floor(removed / 100) < Math.floor(classic.removed / 100)) {
      check(Object.values(classic.tools).every(n => n === 1), '补满道具且不叠加')
      check(R.matchAction(classic, ['shuffle']), '道具补满可用')
      moves.push(['shuffle'])
      refills++
    } else check(!classic.tools.shuffle, '消除不足不补充')
  }
  check(shuffled && refills > 1 && !classic.over && classic.bestStep === peak, '经典死局自动洗牌和单步最高分')
  check(JSON.stringify(R.restoreMatch(1, moves, 'matchFree').state) === JSON.stringify(classic), '经典长局续玩还原')
  check(R.replayMatch(1, moves, true, 'matchFree').score === classic.score, '经典主动结算')

  for (const mode of ['match3', 'matchFree', 'matchTimed']) {
    const s = R.matchNew(17, mode), log = []
    let at = 0
    const action = a => mode === 'matchTimed' ? [at += 500, ...a] : a
    for (const op of [['swap', 0, 41], ['shuffle'], ['hammer', 15]]) {
      const a = action(op)
      check(R.matchAction(s, a), mode + ' 道具 ' + op[0])
      log.push(a)
      const snap = JSON.stringify(s)
      check(!R.matchAction(s, action(op)) && JSON.stringify(s) === snap, mode + ' 道具不能重复使用')
    }
    check(!s.moves && (mode !== 'match3' || s.left === 20 + s.bonus), mode + ' 道具不扣步')
    const restored = R.restoreMatch(17, log, mode)
    check(restored.ok && JSON.stringify(restored.state) === JSON.stringify(s), mode + ' 道具续玩')
    for (const bad of [['swap',0,0], ['swap',0,42], ['hammer', -1], ['hammer', '1'], ['shuffle', 1], ['extra']]) {
      check(!R.restoreMatch(17, [action(bad)], mode).ok, mode + ' 非法道具 ' + bad)
    }
    const hit = action(R.matchHint(s.grid))
    R.matchAction(s, hit)
    log.push(hit)
    const early = R.replayMatch(17, log, true, mode, at + 500)
    check(early.ok && early.score === s.score && early.bestStep === s.bestStep, mode + ' 道具主动交卷')
  }

  check(R.resultGap('matchFree', { score: 9000, maxCombo: 2, removed: 1 }, { score: 400, maxCombo: 9, removed: 99 }).better, '经典比总分')
  check(R.resultGap('matchFree', { score: 400, maxCombo: 9, removed: 1 }, { score: 400, maxCombo: 2, removed: 1 }).better, '经典同分比连消')
  const timed = R.matchNew(1, 'matchTimed'), last = [59999, ...R.matchHint(timed.grid)]
  check(R.replayMatch(1, [last], false, 'matchTimed', 60000).ok, '限时最后一刻允许连锁')
  check(!R.replayMatch(1, [last], false, 'matchTimed', 59999).ok, '未到时不可自然交卷')
  check(!R.replayMatch(1, [last], true, 'matchTimed', 3000).ok, '拒绝未来操作')
  check(!R.matchAction(timed, [60000, 'hammer', 1]) && R.matchAction(timed, [1000, 'hammer', 1]) &&
    !R.matchAction(timed, [999, 'shuffle']) && !R.matchAction(timed, [1100, 'shuffle']), '限时拒绝超时、倒序与过快操作')
}

// ---------- 星级和竞技成绩 ----------
for (const [mode, conf] of Object.entries(R.MODES)) {
  check(R.versionFor(mode) === (mode === 'matchFree' ? 5 : ['challenge', 'merge'].includes(mode) || conf.game === 'match3' ? 4 : conf.game === 'puzzle' ? 3 : 2), mode + ' 成绩版本')
  if (!conf.thresholds) {
    check(R.stars(mode, {}) === 0, mode + ' 不评星')
    continue
  }
  const key = conf.game === 'guess' ? 'correct' : 'moves'
  const [a, b, c] = conf.thresholds
  const values = c ? [[a-1,0],[a,1],[b,2],[c,3]] : [[a,3],[a+1,2],[b,2],[b+1,1]]
  for (const [v, stars] of values) check(R.stars(mode, { [key]: v, top: conf.target }) === stars, mode + ' 星级边界')
  const row = { [key]: a, maxStreak: 2, ms: 1254 }
  check(!R.resultGap(mode, row, { ...row, ms: 1251 }), mode + ' 百分秒并列')
  const gap = R.resultGap(mode, row, { ...row, ms: 1255 })
  check(gap.better && gap.value === 10 && gap.field === 'ms', mode + ' 时间差')
  check(R.resultGap(mode, row, { ...row, [key]: a + (c ? -1 : 1), ms: 10 }).better, mode + ' 主指标优先')
}
check(R.MODES.challenge.lives === 5 && R.challengeLives(5, 3) === 5, '闯关生命上限')
check(R.challengeLives(1, 0) === 0 && R.challengeLives(3, 2) === 3, '失误扣命和未达回复条件')
check(R.challengeLives(3, 3) === 4 && R.challengeLives(4, 6) === 5, '每连对三题回复')
const partial = R.replayMemory(1, 6, [], true)
check(partial.ok && partial.partial && !partial.got && !R.replayMemory(1, 6, [[0, 0]], true).ok, '提前结束翻牌仍校验操作')
const hit = { correct: true, ms: 500 }
check(R.guessResult('sprint', [hit], true).ms === 90500, '限时主动结束未答计满时限')
check(R.guessResult('challenge', [hit], true).ms === 500, '闯关主动结束保留实绩')
const run = R.guessResult('challenge', [...Array(30).fill(hit), { correct: false }, hit])
check(run.correct === 31 && run.maxStreak === 30 && run.ms === 20500, '闯关递进与错题罚时')
check(R.guessResult('sprint', [{ correct: false, ms: 1 }]).ms === 10000, '限时错题')
check(R.resultGap('challenge', run, { ...run, maxStreak: 29, ms: 100 }).better, '连对优先')
check(!R.timeOk('memory', 5000, 60000, 6), '低报耗时')
check(!R.timeOk('merge', 1000, 60000, 100), '100 步 1 秒应判为不合理')
check(!R.timeOk('puzzle', 70000, 60000, 10), '上报用时超过服务端时间差应判为不合理')

if (failed) {
  console.error(`\n${failed} 项不通过`)
  process.exit(1)
}
console.log('\n全部通过')
