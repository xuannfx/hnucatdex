// 各玩法只读取对应版本成绩。game_best 每人每档一条，按 sort1/2/3 升序。
// 建议索引 {rulesVersion:1,mode:1,sort1:1,sort2:1,sort3:1,at:1}、{openid:1,rulesVersion:1}。
const R = require('./gameRules.js')

const SESSION = 'game_session'
const RECORD = 'game_record'
const BEST = 'game_best'
const LIMIT = 50
const SESSION_TTL = 2 * 3600 * 1000
const SAVE_TTL = 7 * 24 * 3600 * 1000
const SUBMIT_GAP = 5000             // 同一人两次交卷至少间隔 5 秒
const DAILY_MAX = 200               // 同一人每天最多计 200 局
// 跨模式读取个人纪录和统计交卷频率时，共用同一组有效版本。
const currentModes = Object.keys(R.MODES).map(mode => ({ mode, rulesVersion: R.versionFor(mode) }))
const validMode = mode => typeof mode === 'string' && Object.prototype.hasOwnProperty.call(R.MODES, mode)
const changed = r => r && (r.modifiedCount || r.nModified || r.updated)

async function ensure(ctx, name) {
  try { await ctx.cloud.db.createCollection(name) } catch (e) { /* 已存在 */ }
}

function displayName(openid, info) {
  const nick = info && typeof info.nickName === 'string' ? info.nickName.trim() : ''
  return nick ? nick.slice(0, 20) : '猫友' + String(openid || '').slice(-4)
}

// 批量查昵称头像。同一 openid 可能有多条记录，取资料较完整的一条，规则同前端 getUserInfoMulti。
async function profilesOf(ctx, openids) {
  const ids = Array.from(new Set(openids))
  if (!ids.length) return new Map()
  // 不传 limit 只返回 100 条，重复记录多时会漏人
  const { result } = await ctx.cloud.db.collection('user').find(
    { openid: { $in: ids } }, { projection: { openid: 1, userInfo: 1 }, limit: 1000 }
  )
  const score = info => (info?.nickName ? 2 : 0) + (info?.avatarUrl ? 1 : 0)
  const infos = new Map()
  for (const { openid, userInfo } of result) {
    if (!infos.has(openid) || score(userInfo) > score(infos.get(openid))) infos.set(openid, userInfo)
  }
  return new Map(Array.from(infos, ([openid, info]) => [openid, {
    nickname: displayName(openid, info),
    avatarUrl: typeof info?.avatarUrl === 'string' ? info.avatarUrl : '',
  }]))
}

// 破纪录时随成绩存一份，读榜查不到用户时兜底。
async function profileOf(ctx, openid) {
  try {
    const profile = (await profilesOf(ctx, [openid])).get(openid)
    if (profile) return profile
  } catch (e) {
    console.warn('[gameOp] 用户资料没读到', e)
  }
  return { nickname: displayName(openid, null), avatarUrl: '' }
}

// 榜单用最新资料。查询失败或用户记录不存在时，保留成绩里存的那份。
async function refreshProfiles(ctx, rows) {
  try {
    const profiles = await profilesOf(ctx, rows.map(row => row.openid))
    rows.forEach(row => Object.assign(row, profiles.get(row.openid)))
  } catch (e) {
    console.warn('[gameOp] 榜单用户资料没读到', e)
  }
}

function catName(cat) {
  const name = cat && typeof cat.name === 'string' ? cat.name.trim() : ''
  if (name) return name
  const nick = cat && cat.nickname
  if (typeof nick === 'string') return nick.split(/[、,，]/)[0].trim()
  if (Array.isArray(nick) && nick.length) return String(nick[0]).trim()
  return ''
}

function pick(rand, list) {
  return list[Math.floor(rand() * list.length)]
}

// ---------- 猜猫出题 ----------
// 题库：有名字、有可用照片的猫（同名只留一只）。campus 为空表示全部校区。
async function guessPool(ctx, campus) {
  const db = ctx.cloud.db
  const query = { deleted: { $ne: 1 } }
  if (campus) query.campus = campus
  const cats = []
  for (let skip = 0; skip < 5000; skip += 1000) {
    const { result } = await db.collection('cat').find(query, {
      projection: { _id: 1, name: 1, nickname: 1, campus: 1, colour: 1, to_star: 1, missing: 1 },
      limit: 1000,
      skip,
    })
    cats.push(...(result || []))
    if (!result || result.length < 1000) break
  }
  const { result: withPhoto } = await db.collection('photo').aggregate([
    { $match: { verified: true } },
    { $group: { _id: '$cat_id', n: { $sum: 1 } } },
  ])
  const hasPhoto = new Set((withPhoto || []).map((row) => row._id))
  const byName = new Map()
  cats.forEach((cat) => {
    const name = catName(cat)
    if (name && hasPhoto.has(cat._id) && !byName.has(name)) {
      byName.set(name, { _id: cat._id, name, campus: cat.campus || '', colour: cat.colour || '', toStar: !!cat.to_star, missing: !!cat.missing })
    }
  })
  return Array.from(byName.values())
}

// 每题的照片：这只猫的可用照片里随机一张
async function randomPhotos(ctx, rand, catIds, previous) {
  const { result } = await ctx.cloud.db.collection('photo').find(
    { cat_id: { $in: catIds }, verified: true },
    { projection: { cat_id: 1, photo_compressed: 1, photo_id: 1 }, limit: 5000 }
  )
  const byCat = new Map()
  ;(result || []).forEach((p) => {
    const c = p.photo_compressed === 'deleted' ? '' : (p.photo_compressed || '')
    const o = p.photo_id === 'deleted' ? '' : (p.photo_id || '')
    const path = c || o
    if (!path) return
    if (!byCat.has(p.cat_id)) byCat.set(p.cat_id, [])
    byCat.get(p.cat_id).push(path)
  })
  const out = {}
  catIds.forEach((id) => {
    const list = byCat.get(id)
    if (!list || !list.length) return
    const fresh = list.filter(path => path !== previous.get(id))
    const photo = pick(rand, fresh.length ? fresh : list)
    previous.set(id, photo)
    out[id] = photo
  })
  return out
}

// 按轮洗牌，分批取图。仅发当前题的选项，下一张照片可预加载。
async function refill(ctx, session) {
  const pool = await guessPool(ctx, session.campus)
  if (pool.length < 4) return false
  const rand = R.rng(R.newSeed())
  const byId = new Map(pool.map(c => [c._id, c]))
  let remaining = (session.remaining || []).filter(id => byId.has(id))
  const previous = new Map(session.previous || [])
  const queue = []
  let last = session.lastCat
  // 小题库也能生成完整的十题，失效照片不进入队列。
  for (let pass = 0; queue.length < 10 && pass < 12; pass++) {
    if (!remaining.length) {
      remaining = R.shuffleWith(rand, Array.from(byId.keys()))
      if (remaining[0] === last) remaining.push(remaining.shift())
    }
    const ids = remaining.splice(0, 10 - queue.length)
    const photos = await randomPhotos(ctx, rand, ids, previous)
    for (const id of ids) {
      if (!photos[id]) continue
      const cat = byId.get(id)
      const others = R.shuffleWith(rand, pool.filter(c => c._id !== id))
      const same = others.filter(c => cat.colour && cat.colour === c.colour)
      const local = same.filter(c => c.campus === cat.campus)
      const option = c => ({ _id: c._id, name: c.name })
      queue.push({
        answer: id, name: cat.name, colour: cat.colour, photo: photos[id],
        note: cat.toStar ? 'star' : (cat.missing ? 'missing' : ''),
        choices: [others, same.slice(0, 1), same, local.concat(same)].map(group => {
          const picks = Array.from(new Set(group.concat(others))).slice(0, 3)
          return R.shuffleWith(rand, [cat].concat(picks)).map(option)
        }),
      })
      last = id
    }
  }
  Object.assign(session, { queue, remaining, previous: Array.from(previous), lastCat: last })
  return queue.length === 10
}

function question(session) {
  const q = session.queue[0]
  const { stage, limitMs } = R.guessStage(session.mode, session.correct)
  return { photo: q.photo, options: q.choices[stage], limitMs, nextPhoto: session.queue[1]?.photo || '' }
}

async function start(ctx) {
  const openid = ctx.openid
  if (!openid) return { ok: false, needLogin: true }
  const { mode, photoId, replace } = ctx.args
  if (!validMode(mode)) return { ok: false, errMsg: 'invalid mode' }
  await ensure(ctx, SESSION)
  const col = ctx.cloud.db.collection(SESSION)
  const game = R.MODES[mode].game
  const rulesVersion = R.versionFor(mode)
  const doc = { rulesVersion, openid, mode, seed: R.newSeed(), used: false, pausedAt: 0, revision: 0 }
  if (game === 'guess') {
    doc.campus = typeof ctx.args.campus === 'string' ? ctx.args.campus.slice(0, 20) : ''
    doc.practice = !!doc.campus
    if (mode === 'challenge') {
      doc.lives = R.MODES.challenge.lives
      doc.streak = 0
    }
    doc.answers = []
    doc.correct = 0
    doc.index = 0
    if (!await refill(ctx, doc)) return { ok: false, errMsg: 'not enough cats' }
  }
  if (game === 'puzzle') {
    if (typeof photoId !== 'string' || !photoId) return { ok: false, errMsg: 'bad photo' }
    const { result } = await ctx.cloud.db.collection('photo').findOne({
      verified: true, best: true, $or: [{ photo_compressed: photoId }, { photo_id: photoId }],
    }, { projection: { _id: 1 } })
    if (!result) return { ok: false, errMsg: 'bad photo' }
    doc.photoId = photoId
    if (replace) {
      const old = await col.updateOne({ _id: String(replace), rulesVersion, openid, mode, used: false }, { $set: { used: true } })
      if (!changed(old)) return { ok: false, errMsg: 'bad session' }
    }
  }
  doc.startedAt = Date.now()
  if (game === 'guess') doc.lastAt = doc.startedAt
  const { _id } = await col.insertOne(doc)
  const base = { ok: true, sessionId: _id, practice: !!doc.practice, ttl: ttl(mode), rulesVersion }
  return game === 'guess' ? { ...base, question: question(doc) } : { ...base, seed: doc.seed }
}

function guessOver(s) {
  return s.mode === 'challenge' ? s.lives === 0 : s.index >= R.MODES.sprint.questions
}

function ttl(mode) {
  if (mode === 'merge' || mode === 'matchFree') return 0
  return mode === 'sprint' || R.MODES[mode].game === 'puzzle' ? SESSION_TTL : SAVE_TTL
}

function expired(s, now) {
  const limit = ttl(s.mode)
  return limit && now - (s.pausedAt || s.resumedAt || s.startedAt) > limit
}

// 暂停、答题和交卷争用同一个会话。旧局没有 revision，第一次更新后也走版本检查。
function current(s) {
  const where = { _id: s._id, openid: s.openid, used: false }
  where.revision = s.revision == null ? { $exists: false } : s.revision
  if (s.index != null) where.index = s.index
  return where
}

async function pauseOrResume(ctx) {
  const { args, openid } = ctx
  if (!openid) return { ok: false, needLogin: true }
  const col = ctx.cloud.db.collection(SESSION)
  const { result: s } = await col.findOne({ _id: String(args.sessionId), openid, used: false })
  const now = Date.now()
  if (!s || !validMode(s.mode) || s.rulesVersion !== R.versionFor(s.mode) || expired(s, now)) {
    return { ok: false, errMsg: 'bad session' }
  }
  const pause = args.op === 'pause'
  const revision = s.revision || 0
  if (pause && args.revision !== revision && !s.pausedAt) return { ok: false, errMsg: 'conflict' }
  const activeMs = (s.pausedAt || now) - s.startedAt - (s.pausedMs || 0)
  const wasPaused = !!s.pausedAt
  // 恢复也递增版本，防止系统退出时延迟到达的暂停覆盖新对局状态。
  if (!pause || !wasPaused) {
    const patch = { pausedAt: pause ? now : 0, revision: revision + 1 }
    if (!pause) {
      const idle = wasPaused ? now - s.pausedAt : 0
      patch.pausedMs = (s.pausedMs || 0) + idle
      if (wasPaused) patch.resumedAt = now
      if (s.queue) patch.lastAt = s.lastAt + idle
    }
    if (!changed(await col.updateOne(current(s), { $set: patch }))) return { ok: false, errMsg: 'conflict' }
    Object.assign(s, patch)
  }
  const reply = { ok: true, revision: s.revision || 0, elapsed: activeMs, wasPaused, ttl: ttl(s.mode) }
  if (!s.queue) reply.seed = s.seed
  if (!pause && s.queue) {
    Object.assign(reply, R.guessResult(s.mode, s.answers), {
      index: s.index, streak: s.streak, lives: s.lives, practice: s.practice,
      question: guessOver(s) ? null : question(s),
    })
  }
  return reply
}

async function answer(ctx) {
  const { openid, args } = ctx
  if (!openid) return { ok: false, needLogin: true }
  const col = ctx.cloud.db.collection(SESSION)
  if (!Number.isInteger(args.index)) return { ok: false, errMsg: 'bad index' }
  const where = { _id: String(args.sessionId), openid, used: false, index: args.index }
  const { result: s } = await col.findOne(where)
  const now = Date.now()
  if (!s || !s.queue || s.rulesVersion !== R.versionFor(s.mode) || guessOver(s) || s.pausedAt || expired(s, now)) return { ok: false, errMsg: 'bad session' }
  const expected = current(s)
  const { options, limitMs } = question(s)
  const q = s.queue.shift()
  const ms = Math.round(args.ms)
  const elapsed = now - s.lastAt
  if (typeof args.ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > elapsed + 2000 ||
      (args.pick !== null && !options.some(o => o._id === args.pick))) return { ok: false, errMsg: 'bad answer' }
  // 给翻面、取图和网络留出原来的 12 秒余量，超出部分计入本题用时。
  const spent = Math.max(ms, elapsed - 12000)
  const correct = ms >= R.MIN_OP_MS.guess && spent < limitMs && args.pick === q.answer
  const record = { correct, ms: correct ? spent : limitMs }
  s.correct += correct ? 1 : 0
  s.index++
  const patch = { index: s.index, correct: s.correct }
  if (s.mode === 'challenge') {
    patch.streak = correct ? s.streak + 1 : 0
    patch.lives = R.challengeLives(s.lives, patch.streak)
    s.lives = patch.lives
  }
  const over = guessOver(s)
  if (!over && !s.queue.length) {
    if (!await refill(ctx, s)) return { ok: false, errMsg: 'not enough cats' }
    Object.assign(patch, { remaining: s.remaining, previous: s.previous, lastCat: s.lastCat })
  }
  patch.queue = s.queue
  patch.lastAt = Date.now()
  const done = await col.updateOne(expected, { $push: { answers: record }, $set: patch })
  if (!changed(done)) return { ok: false, errMsg: 'conflict' }
  return {
    ok: true, correct, answer: q.answer, name: q.name, colour: q.colour, note: q.note,
    over, timeout: spent >= limitMs, lives: patch.lives, ms: record.ms, next: over ? null : question(s), practice: !!s.practice,
  }
}

// ---------- 交卷 ----------
async function rateLimited(ctx, openid) {
  const col = ctx.cloud.db.collection(RECORD)
  const { result: last } = await col.findOne({ openid, $or: currentModes }, { sort: { createdAt: -1 }, projection: { createdAt: 1 } })
  const lastAt = last && last.createdAt ? new Date(last.createdAt).getTime() : 0
  if (Date.now() - lastAt < SUBMIT_GAP) return 'too fast'
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  const { result: today } = await col.count({ openid, $or: currentModes, createdAt: { $gte: day } })
  if (today >= DAILY_MAX) return 'daily limit'
  return ''
}

function judge(session, args, serverMs) {
  const conf = R.MODES[session.mode]
  // 合成和消消乐都不按速度排名，用服务端有效时长校验操作频率。
  const ms = conf.game === 'merge' || conf.game === 'match3' ? serverMs : Math.round(Number(args.ms) || 0)
  const early = args.early === true
  if (early && !session.pausedAt) return { ok: false, reason: 'not paused' }
  let res
  if (conf.game === 'puzzle') {
    if (args.photoId !== session.photoId) return { ok: false, reason: 'bad photo' }
    res = R.replayPuzzle(session.seed, conf.n, args.swaps)
  } else if (conf.game === 'memory') {
    res = R.replayMemory(session.seed, conf.pairs, args.flips, early)
    if (res.partial) return res
  } else if (conf.game === 'match3') {
    if (!Array.isArray(args.swaps) || args.swaps.length * R.MIN_OP_MS.match3 > serverMs + 1000) {
      return { ok: false, reason: 'bad actions' }
    }
    res = R.replayMatch(session.seed, args.swaps, early, session.mode, serverMs)
  } else if (conf.game === 'merge') {
    if (typeof args.dirs !== 'string' || args.dirs.length * R.MIN_OP_MS.merge > ms + 1000) return { ok: false, reason: 'bad actions' }
    res = R.replayMerge(session.seed, args.dirs, early)
  } else {
    if (!guessOver(session) && !(early && session.index)) return { ok: false, reason: 'not over' }
    return { ok: true, ...R.guessResult(session.mode, session.answers, early) }
  }
  if (!res.ok) return res
  if (!R.timeOk(conf.game, ms, serverMs, res.moves)) return { ok: false, reason: 'bad time' }
  res.ms = ms
  return res
}

// 与共享规则使用相同的字典序。达成时间只用于稳定列表顺序。
async function rankOf(ctx, mode, row) {
  const { sort1, sort2, sort3 } = row
  const higher = { rulesVersion: R.versionFor(mode), mode, $or: [
    { sort1: { $lt: sort1 } },
    { sort1, sort2: { $lt: sort2 } },
    { sort1, sort2, sort3: { $lt: sort3 } },
  ] }
  const col = ctx.cloud.db.collection(BEST)
  const { result: count } = await col.count(higher)
  if (!count) return { rank: 1, gap: null }
  const { result: next } = await col.findOne(higher, { sort: { sort1: -1, sort2: -1, sort3: -1 } })
  return { rank: count + 1, gap: next && R.resultGap(mode, row, next) }
}

// 首次用确定的 _id 插入。并发交卷时只替换刚才读到的成绩。
async function saveBest(ctx, mode, result) {
  const col = ctx.cloud.db.collection(BEST)
  const openid = ctx.openid
  const rulesVersion = R.versionFor(mode)
  const _id = 'v' + rulesVersion + '_' + mode + '_' + openid
  const keys = R.sortKeys(mode, result)
  let profile
  for (;;) {
    const { result: prev } = await col.findOne({ _id })
    const improvement = prev && R.resultGap(mode, result, prev)
    if (prev && !improvement?.better) return { best: prev, isNew: false, tied: !improvement }
    if (!profile) profile = await profileOf(ctx, openid)
    const data = { ...result, ...keys, ...profile, openid, mode, rulesVersion, at: new Date() }
    if (!prev) {
      try {
        await col.insertOne({ _id, ...data })
      } catch (e) {
        if (!(await col.findOne({ _id })).result) throw e
        continue
      }
    } else {
      const updated = await col.updateOne({ _id, ...R.sortKeys(mode, prev) }, { $set: data })
      if (!changed(updated)) continue
    }
    return { best: data, isNew: true, isFirst: !prev, improvement }
  }
}

async function submit(ctx) {
  const openid = ctx.openid
  if (!openid) return { ok: false, errMsg: 'not login', needLogin: true }
  const receivedAt = Date.now()
  const sessions = ctx.cloud.db.collection(SESSION)
  const { result: session } = await sessions.findOne({ _id: String(ctx.args.sessionId || '') })
  if (!session || !validMode(session.mode) || session.rulesVersion !== R.versionFor(session.mode) || session.openid !== openid || session.used) return { ok: false, errMsg: 'bad session' }
  const serverMs = (session.pausedAt || receivedAt) - session.startedAt - (session.pausedMs || 0)
  if (expired(session, receivedAt)) return { ok: false, errMsg: 'expired' }

  const res = judge(session, ctx.args, serverMs)
  if (!res.ok) return { ok: false, errMsg: 'rejected', reason: res.reason }

  // 先把会话标成已用，防止同一局交两次
  const claim = await sessions.updateOne(current(session), { $set: { used: true, submittedAt: Date.now() } })
  if (!changed(claim)) return { ok: false, errMsg: 'bad session' }

  if (res.partial) return { ok: true, partial: true }
  const mode = session.mode
  delete res.ok
  res.stars = R.stars(mode, res)
  const reply = { ok: true, result: res, practice: !!session.practice, isNew: false, rank: null }
  if (session.practice) return reply
  await Promise.all([ensure(ctx, RECORD), ensure(ctx, BEST)])
  const limited = await rateLimited(ctx, openid)
  if (limited) return { ...reply, limited }
  await ctx.cloud.db.collection(RECORD).insertOne({ openid, mode, rulesVersion: session.rulesVersion, ...res, createdAt: new Date() })
  const saved = await saveBest(ctx, mode, res)
  return { ...reply, ...saved, rank: await rankOf(ctx, mode, saved.best) }
}

async function ranks(ctx) {
  const mode = ctx.args.mode
  if (!validMode(mode)) return { ok: false, errMsg: 'invalid mode' }
  await ensure(ctx, BEST)
  const col = ctx.cloud.db.collection(BEST)
  const rulesVersion = R.versionFor(mode)
  const { result: best } = await col.find({ mode, rulesVersion }, {
    sort: { sort1: 1, sort2: 1, sort3: 1, at: 1, _id: 1 }, limit: LIMIT,
  })
  best.forEach((row, i) => {
    row.isMe = row.openid === ctx.openid
    row.rank = i && !R.resultGap(mode, row, best[i - 1]) ? best[i - 1].rank : i + 1
  })
  let mine = null
  if (ctx.openid) {
    const { result: row } = await col.findOne({ rulesVersion, mode, openid: ctx.openid })
    if (row) mine = { ...row, ...await rankOf(ctx, mode, row) }
  }
  await refreshProfiles(ctx, mine ? best.concat(mine) : best)
  return { ok: true, rulesVersion, mode, best, mine }
}

async function myBest(ctx) {
  const rulesVersion = R.VERSION
  if (!ctx.openid) return { ok: true, rulesVersion, modes: {} }
  await ensure(ctx, BEST)
  const { result } = await ctx.cloud.db.collection(BEST).find({ $or: currentModes, openid: ctx.openid }, { limit: 50 })
  const modes = {}
  for (const row of result) if (validMode(row.mode)) modes[row.mode] = row
  return { ok: true, rulesVersion, modes }
}

module.exports = async (ctx) => {
  const op = String(ctx.args.op || 'ranks')
  if (op === 'start') return start(ctx)
  if (op === 'pause' || op === 'resume') return pauseOrResume(ctx)
  if (op === 'answer') return answer(ctx)
  if (op === 'submit') return submit(ctx)
  if (op === 'ranks') return ranks(ctx)
  if (op === 'myBest') return myBest(ctx)
  return { ok: false, errMsg: 'unknown op' }
}
