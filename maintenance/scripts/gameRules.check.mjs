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

// ---------- 星级和竞技成绩 ----------
for (const [mode, conf] of Object.entries(R.MODES)) {
  check(R.versionFor(mode) === (['challenge', 'merge'].includes(mode) ? 4 : conf.game === 'puzzle' ? 3 : 2), mode + ' 成绩版本')
  if (!conf.thresholds) continue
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
const hit = { correct: true, ms: 500 }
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
