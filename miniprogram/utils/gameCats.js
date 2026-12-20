// 小游戏取猫取图：翻牌、拼图、合成咪在前端挑猫（分数只和操作有关，挑哪只猫不影响计分）；
// 猜猫的题由云函数出，这里只负责给照片签名。
// 只读 cat / photo 两个集合；签名是本地 SDK 计算，没有网络往返。
import { shuffle } from "./utils";
import { signCosUrl } from "./common";
const R = require("./gameRules.js");

const CAT_PAGE = 1000;
const CAT_MAX = 5000;
const PHOTO_PAGE = 1000;
const PHOTO_MAX = 5000;
// 拼图：本机标为「不适合」的照片不再抽到
const PUZZLE_BAD_KEY = 'catPuzzleExcludedPhotos';

let catsCache = null;
let catsLoading = null;
let bestCache = null;

function catName(cat) {
  if (!cat) return '';
  const name = typeof cat.name === 'string' ? cat.name.trim() : '';
  if (name) return name;
  const nick = cat.nickname;
  if (typeof nick === 'string') return nick.split(/[、,，]/)[0].trim();
  if (Array.isArray(nick) && nick.length) return String(nick[0]).trim();
  return '';
}

function photoPath(p) {
  const c = p.photo_compressed === 'deleted' ? '' : (p.photo_compressed || '');
  const o = p.photo_id === 'deleted' ? '' : (p.photo_id || '');
  return c || o;
}

function db() {
  const app = getApp();
  if (!app || !app.cloud) throw new Error('云服务尚未初始化');
  return app.cloud.db;
}

// 全部有名字的猫（同名只留一只）；一次会话内缓存
async function loadCats() {
  const cats = [];
  for (let skip = 0; skip < CAT_MAX; skip += CAT_PAGE) {
    const { result } = await db().collection('cat').find(
      { deleted: { $ne: 1 } },
      {
        projection: { _id: 1, name: 1, nickname: 1, campus: 1, colour: 1, popularity: 1, to_star: 1, missing: 1 },
        limit: CAT_PAGE,
        skip,
      }
    );
    const page = result || [];
    cats.push(...page);
    if (page.length < CAT_PAGE) break;
  }
  const byName = new Map();
  cats.forEach((cat) => {
    const name = catName(cat);
    if (name && !byName.has(name)) {
      byName.set(name, {
        _id: cat._id,
        name,
        campus: cat.campus || '',
        colour: cat.colour || '',
        popularity: Number(cat.popularity) || 0,
        toStar: !!cat.to_star,
        missing: !!cat.missing,
      });
    }
  });
  return Array.from(byName.values());
}

function getCats() {
  if (catsCache) return Promise.resolve(catsCache);
  if (catsLoading) return catsLoading;
  catsLoading = loadCats()
    .then((list) => { catsCache = list; catsLoading = null; return list; })
    .catch((err) => { catsLoading = null; throw err; });
  return catsLoading;
}

// 每只猫的精选照（best），一只取最新一张：拼图、合成咪用
async function bestPhotos() {
  if (bestCache) return bestCache;
  const map = new Map();
  const head = [
    { $match: { verified: true, best: true } },
    { $sort: { _id: -1 } },
    { $group: { _id: '$cat_id', compressed: { $first: '$photo_compressed' }, photoId: { $first: '$photo_id' } } },
  ];
  for (let skip = 0; skip < PHOTO_MAX; skip += PHOTO_PAGE) {
    const { result } = await db().collection('photo').aggregate(head.concat([{ $skip: skip }, { $limit: PHOTO_PAGE }]));
    const rows = result || [];
    rows.forEach((row) => {
      const path = photoPath({ photo_compressed: row.compressed, photo_id: row.photoId });
      if (path) map.set(row._id, path);
    });
    if (rows.length < PHOTO_PAGE) break;
  }
  bestCache = map;
  return map;
}

// 指定几只猫的全部认证照片：catId → [path]
async function photosOf(catIds) {
  const out = {};
  if (!catIds.length) return out;
  const { result } = await db().collection('photo').find(
    { cat_id: { $in: catIds }, verified: true },
    { projection: { cat_id: 1, photo_compressed: 1, photo_id: 1 }, limit: PHOTO_PAGE }
  );
  (result || []).forEach((p) => {
    const path = photoPath(p);
    if (!path) return;
    (out[p.cat_id] = out[p.cat_id] || []).push(path);
  });
  return out;
}

// 共用签名缓存会检查过期时间，续玩时用原路径重新取地址。
async function sign(path) {
  return path ? signCosUrl(path) : '';
}

// ---------- 记忆翻牌 ----------
// 一对 = 同一只猫的两张不同照片。毛色按难度控制：
// 6 对尽量各不相同；8 对随意；12 对至少 4 只同毛色（取最多的那种毛色）。
function pickMemoryCats(pool, pairs) {
  const list = shuffle(pool);
  if (pairs <= 6) {
    const seen = new Set();
    const out = [];
    list.forEach((c) => {
      if (out.length < pairs && !seen.has(c.colour)) { seen.add(c.colour); out.push(c); }
    });
    list.forEach((c) => { if (out.length < pairs && out.indexOf(c) < 0) out.push(c); });
    return out;
  }
  if (pairs >= 12) {
    const count = {};
    list.forEach((c) => { if (c.colour) count[c.colour] = (count[c.colour] || 0) + 1; });
    const top = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const same = list.filter((c) => c.colour === top).slice(0, 4);
    return same.concat(list.filter((c) => same.indexOf(c) < 0)).slice(0, pairs);
  }
  return list.slice(0, pairs);
}

// 返回 [{ _id, name, missing, photos: [url, url] }]，长度 = pairs
// 先随机取一批候选拉照片，留下有两张以上的，再按难度挑
async function memoryCats(pairs) {
  const cats = shuffle((await getCats()).filter((c) => !c.toStar));
  const eligible = [];
  for (let start = 0; start < cats.length && eligible.length < pairs * 2.5; start += 30) {
    const batch = cats.slice(start, start + 30);
    const photos = await photosOf(batch.map((c) => c._id));
    batch.forEach((c) => {
      const list = Array.from(new Set(photos[c._id] || []));
      if (list.length >= 2) eligible.push(Object.assign({}, c, { paths: shuffle(list).slice(0, 2) }));
    });
  }
  const chosen = pickMemoryCats(eligible, pairs);
  if (chosen.length < pairs) throw new Error('not enough cats');
  return Promise.all(chosen.map(async (c) => ({
    _id: c._id,
    name: c.name,
    missing: c.missing,
    paths: c.paths,
    photos: await Promise.all(c.paths.map(sign)),
  })));
}

// ---------- 拼图 ----------
function excludedPuzzle() {
  try {
    const v = wx.getStorageSync(PUZZLE_BAD_KEY);
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}

function excludePuzzlePhoto(path) {
  if (!path) return;
  try {
    const list = excludedPuzzle();
    if (list.indexOf(path) < 0) {
      list.push(path);
      wx.setStorageSync(PUZZLE_BAD_KEY, list);
    }
  } catch (e) {
    console.warn('[gameCats] 保存拼图排除照片失败', e);
  }
}

// 随机一只有精选照的在册猫；avoid 为上一张的路径
async function puzzleCat(avoid) {
  const [cats, best] = await Promise.all([getCats(), bestPhotos()]);
  const bad = excludedPuzzle();
  const pool = cats.filter((c) => !c.toStar && best.has(c._id) && bad.indexOf(best.get(c._id)) < 0 && best.get(c._id) !== avoid);
  if (!pool.length) throw new Error('not enough cats');
  const cat = pool[Math.floor(Math.random() * pool.length)];
  const path = best.get(cat._id);
  return { _id: cat._id, name: cat.name, missing: cat.missing, path, photo: await sign(path) };
}

// 消消乐：同局一只猫固定一张精选照，尽量取不同毛色。
async function matchCats(count = 5) {
  const [cats, best] = await Promise.all([getCats(), bestPhotos()]);
  const paths = new Set();
  const pool = shuffle(cats).filter(c => {
    const path = best.get(c._id);
    if (c.toStar || c.missing || !path || paths.has(path)) return false;
    paths.add(path);
    return true;
  });
  if (pool.length < count) throw new Error("not enough cats");
  const colours = new Set();
  const first = pool.filter(c => {
    if (!c.colour || colours.has(c.colour)) return false;
    colours.add(c.colour);
    return true;
  });
  const chosen = Array.from(new Set(first.concat(pool))).slice(0, count);
  return Promise.all(chosen.map(async c => ({
    _id: c._id, name: c.name, path: best.get(c._id), photo: await sign(best.get(c._id)),
  })));
}

// ---------- 合成咪 ----------
// 本周猫猫：人气前 30（在册、有精选照）里按周抽 12 只，按人气从低到高排成 1–12 级。
// 同一周所有人抽到的一样（周一 0 点按北京时间换），猫脸熟了才好认等级。
const LADDER_SIZE = 12;
const LADDER_POOL = 30;
const WEEK_MS = 7 * 24 * 3600 * 1000;
let ladderCache = null;

function weekIndex(now) {
  // 1970-01-01 是周四，加 3 天对齐到周一；加 8 小时换成北京时间
  return Math.floor((now + 3 * 24 * 3600 * 1000 + 8 * 3600 * 1000) / WEEK_MS);
}

async function mergeLadder() {
  const week = weekIndex(Date.now());
  if (ladderCache && ladderCache.week === week) return ladderCache.list;
  const [cats, best] = await Promise.all([getCats(), bestPhotos()]);
  const ok = cats.filter((c) => !c.toStar && !c.missing && best.has(c._id));
  if (ok.length < LADDER_SIZE) throw new Error('not enough cats');
  const pool = ok.slice().sort((a, b) => b.popularity - a.popularity || (a._id < b._id ? -1 : 1)).slice(0, LADDER_POOL);
  const rand = R.rng(week);
  for (let i = pool.length - 1; i > 0; i--) {
    const k = Math.floor(rand() * (i + 1));
    [pool[i], pool[k]] = [pool[k], pool[i]];
  }
  const picked = pool.slice(0, LADDER_SIZE).sort((a, b) => a.popularity - b.popularity || (a._id < b._id ? -1 : 1));
  const list = await Promise.all(picked.map(async (c, i) => ({
    lv: i + 1,
    _id: c._id,
    name: c.name,
    campus: c.campus,
    path: best.get(c._id),
    photo: await sign(best.get(c._id)),
  })));
  ladderCache = { week, list };
  return list;
}

export { catName, getCats, sign, memoryCats, puzzleCat, excludePuzzlePhoto, matchCats, mergeLadder };
