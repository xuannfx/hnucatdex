// 猫友圈「推荐关注」。近期照片更新和公开便利贴优先，建档和历史人气只做补充。
import { getAvatar } from "./cat";
import { gte, toTime } from "./dateQuery";

const app = getApp();
const DAY = 86400000;
const POOL_KEY = "cat-recommend-pool-v4";
const POOL_TTL = 10 * 60 * 1000;
const SHOWN_KEY = "cat-recommend-shown";
const SHOWN_TTL = DAY;
const PROJECTION = {
  name: 1, campus: 1, area: 1, popularity: 1, mphoto: 1, create_time: 1,
  to_star: 1, adopt: 1, missing: 1, deleted: 1,
};

// 照片是更直接的活动信号。已有关注时给关系和校区共 24 分，两项可以叠加。
const WEIGHTS_COLD = { fresh: 50, notes: 30, newCat: 15, pop: 5, relation: 0, campus: 0 };
const WEIGHTS_WARM = { fresh: 40, notes: 22, newCat: 10, pop: 4, relation: 14, campus: 10 };

function normalizeIds(ids) {
  if (!ids) return [];
  return Array.isArray(ids) ? ids : [ids];
}

function daysSince(value) {
  const t = toTime(value);
  return t ? Math.max(0, (Date.now() - t) / DAY) : Infinity;
}

function isDormant(cat) {
  // adopt=2 是寻找领养中，仍在校园。便利贴只能证明有人留言，不能单独唤醒多年旧档。
  return [cat.deleted, cat.adopt, cat.missing, cat.to_star].some(v => Number(v) === 1) ||
    Math.min(daysSince(cat.mphoto), daysSince(cat.create_time)) > 365;
}

async function recentNotes() {
  const notes = new Map();
  try {
    // 与留言板口径一致，排除带图评论。每只猫仅保留最近一次，避免刷量。
    const { result } = await app.cloud.db.collection("comment").find({
      deleted: { $ne: true }, needVerify: { $ne: true }, create_date: gte(Date.now() - 30 * DAY),
    }, { sort: { _id: -1 }, projection: { cat_id: 1, photo_id: 1, create_date: 1 }, limit: 200 });
    for (const c of result) {
      if (!c.photo_id && c.cat_id) {
        notes.set(c.cat_id, Math.max(notes.get(c.cat_id) || 0, toTime(c.create_date)));
      }
    }
  } catch (err) {
    console.warn("[recommend] 近期便利贴查询失败:", err);
  }
  return notes;
}

const BASE = {
  deleted: { $ne: 1 }, adopt: { $ne: 1 }, missing: { $ne: true }, to_star: { $ne: true },
};

async function fetchPool() {
  const db = app.cloud.db.collection("cat");
  const [created, photographed, notes] = await Promise.all([
    db.find({ ...BASE, create_time: gte(Date.now() - 60 * DAY) }, {
      sort: { create_time: -1 }, projection: PROJECTION, limit: 24,
    }),
    db.find({ ...BASE, mphoto: gte(Date.now() - 365 * DAY) }, {
      sort: { mphoto: -1 }, projection: PROJECTION, limit: 60,
    }),
    recentNotes(),
  ]);
  const map = new Map();
  for (const cat of created.result.concat(photographed.result)) map.set(cat._id, cat);
  // 只有新便利贴、未进入照片榜的猫也有机会入池。
  const ids = Array.from(notes.keys()).filter(id => !map.has(id));
  for (let i = 0; i < ids.length; i += 100) {
    const { result } = await db.find({ ...BASE, _id: { $in: ids.slice(i, i + 100) } },
      { projection: PROJECTION, limit: 100 });
    for (const cat of result) map.set(cat._id, cat);
  }
  return Array.from(map.values()).map(cat => ({ ...cat, lastNote: notes.get(cat._id) || 0 }));
}

function scoreOf(cat, ctx) {
  const photoDays = daysSince(cat.mphoto);
  const age = Math.min(photoDays, daysSince(cat.create_time));
  // 照片每 30 天减半，便利贴每周减半。建档 60 天后不再加分，人气 800 封顶。
  const parts = {
    fresh: 2 ** (-photoDays / 30),
    notes: 2 ** (-daysSince(cat.lastNote) / 7),
    newCat: Math.max(0, 1 - daysSince(cat.create_time) / 60),
    pop: Math.min(1, Math.max(0, Number(cat.popularity) || 0) / 800),
    relation: ctx.relationIds.has(cat._id) ? 1 : 0,
    campus: ctx.campus && cat.campus === ctx.campus ? 1 : 0,
  };
  let score = 0;
  let best = "";
  for (const key of Object.keys(parts)) {
    parts[key] *= ctx.weights[key];
    score += parts[key];
    if (!best || parts[key] > parts[best]) best = key;
  }
  // 三个月后整体衰减，避免仅靠亲缘或留言把长期无照片的旧档推到前排。
  return { cat, best, photoDays, score: score * 2 ** (-Math.max(0, age - 90) / 90) };
}

function reasonOf(item) {
  switch (item.best) {
    case "fresh":
      // 照片图标 + 时间就是「这天有新照片」，卡片窄，不写成整句。图标同全站「照片」用 photo（camera 是拍照识猫）
      return { icon: "icon-photo", text: item.photoDays < 1 ? "今天" : `${Math.floor(item.photoDays)} 天前` };
    case "notes":
      return { icon: "icon-note", text: "近期留言" };
    case "newCat":
      return { icon: "icon-calendar-plus", text: "近期建档" };
    case "pop":
      return { icon: "icon-flame", text: `人气 ${Math.round(item.cat.popularity)}` };
    case "relation":
      // 同猫详情页「猫际关系」的图标
      return { icon: "icon-chart-dots-3", text: "关联猫咪" };
    default:
      return { icon: "icon-map-pin", text: item.cat.campus };
  }
}

// 同校区每多选一只，后续候选再乘 0.8。分数接近时穿插校区，不给低活跃猫硬留位置。
function pickWithDiversity(items, limit) {
  const picked = [];
  const counts = new Map();
  const adjusted = item => item.score * 0.8 ** (counts.get(item.cat.campus) || 0);
  while (items.length && picked.length < limit) {
    const best = items.reduce((a, b) => adjusted(a) >= adjusted(b) ? a : b);
    items.splice(items.indexOf(best), 1);
    picked.push(best);
    const campus = best.cat.campus;
    counts.set(campus, (counts.get(campus) || 0) + 1);
  }
  return picked;
}

function readShown() {
  const raw = wx.getStorageSync(SHOWN_KEY);
  if (!raw || !raw.t || Date.now() - raw.t > SHOWN_TTL) return new Set();
  return new Set(raw.ids || []);
}

function rememberShown(ids) {
  const shown = readShown();
  ids.forEach(id => shown.add(id));
  try {
    wx.setStorageSync(SHOWN_KEY, { t: Date.now(), ids: Array.from(shown) });
  } catch (err) {
    console.warn("[recommend] 记录曝光失败:", err);
  }
}

function clearShown() {
  wx.removeStorageSync(SHOWN_KEY);
}

async function loadPool(force) {
  if (!force) {
    const cached = wx.getStorageSync(POOL_KEY);
    if (cached && cached.t && Date.now() - cached.t < POOL_TTL && Array.isArray(cached.list)) {
      return cached.list;
    }
  }

  const pool = await fetchPool();
  try {
    wx.setStorageSync(POOL_KEY, { t: Date.now(), list: pool });
  } catch (err) {
    console.warn("[recommend] 缓存候选池失败:", err);
  }
  return pool;
}

/**
 * 取推荐关注的猫
 * @param {Object} options
 * @param {string[]} options.followedIds 已关注的猫，会被排除
 * @param {string} options.campus 用户主要活动校区（取自已关注猫）
 * @param {string[]} options.relationIds 已关注猫的关系猫 id
 * @param {number} options.limit 返回条数，默认 6
 * @param {boolean} options.rotate 「换一批」，排除近 24 小时展示过的
 * @param {boolean} options.force 忽略缓存重新拉取
 * @returns {Promise<Array>} [{_id,name,campus,area,to_star,avatar,reasonIcon,reasonText,followed}]
 */
async function getRecommendedCats(options = {}) {
  const limit = options.limit || 6;
  const followedIds = new Set(normalizeIds(options.followedIds));
  const relationIds = new Set(normalizeIds(options.relationIds));
  const ctx = {
    campus: options.campus || "",
    relationIds,
    weights: followedIds.size === 0 ? WEIGHTS_COLD : WEIGHTS_WARM,
  };

  const pool = await loadPool(!!options.force);
  // 关系猫按本次关注列表补查，不污染公共缓存。
  const known = new Set(pool.map(cat => cat._id));
  const missing = Array.from(relationIds).filter(id => !known.has(id) && !followedIds.has(id));
  let candidates = pool;
  if (missing.length) {
    const { result } = await app.cloud.db.collection("cat").find(
      { ...BASE, _id: { $in: missing } }, { projection: PROJECTION, limit: 100 });
    candidates = pool.concat(result);
  }
  let scored = candidates
    .filter(cat => cat._id && cat.name && !followedIds.has(cat._id) && !isDormant(cat))
    .map(cat => scoreOf(cat, ctx));

  let fallback = [];
  if (options.rotate) {
    const shown = readShown();
    if (shown.size) {
      const left = scored.filter(item => !shown.has(item.cat._id));
      // 本轮末尾先展示剩余的猫，再从上一轮补齐。
      if (left.length < limit) {
        fallback = scored.filter(item => shown.has(item.cat._id));
        clearShown();
      }
      scored = left;
    }
  }

  const picked = pickWithDiversity(scored, limit);

  picked.push(...pickWithDiversity(fallback, limit - picked.length));
  if (!picked.length) return [];

  const avatars = await getAvatar(picked.map(item => item.cat._id));
  const list = picked.map((item, index) => {
    const cat = item.cat;
    const reason = reasonOf(item);
    return {
      _id: cat._id,
      name: cat.name || "未知猫猫",
      campus: cat.campus || "",
      area: cat.area || "",
      to_star: false,
      avatar: avatars[index] || null,
      reasonIcon: reason.icon,
      reasonText: reason.text,
      followed: false,
    };
  });

  rememberShown(list.map(cat => cat._id));
  return list;
}

// 从已关注的猫里取主要校区（同校区出现次数最多的那个）
function getMajorCampus(followCatsList) {
  const count = {};
  (followCatsList || []).forEach(cat => {
    if (!cat || !cat.campus) return;
    count[cat.campus] = (count[cat.campus] || 0) + 1;
  });
  let major = "";
  let max = 0;
  Object.keys(count).forEach(campus => {
    if (count[campus] > max) {
      max = count[campus];
      major = campus;
    }
  });
  return major;
}

// 已关注猫的关系猫 id（relations: [{cat_id, type, alias}]）
function getRelationIds(followCatsList) {
  const ids = [];
  (followCatsList || []).forEach(cat => {
    if (!cat || !Array.isArray(cat.relations)) return;
    cat.relations.forEach(rel => {
      if (rel && rel.cat_id) ids.push(rel.cat_id);
    });
  });
  return Array.from(new Set(ids));
}

export {
  getRecommendedCats,
  getMajorCampus,
  getRelationIds,
};
