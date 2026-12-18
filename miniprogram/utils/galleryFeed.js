// 喵影选图。每页创建一个实例，串行 await feed.next(40) 取原始照片，换一轮用 feed.reset()。
// 新照片的 24 位 _id 以秒级时间戳开头。历史迁入的 32 位 ID 有一部分按倒序排在新图前面，
// 因此以当前秒的最大 ID 为界。只统计界内总数，界外老图另行分页。
// 界内按 _id 倒序的前 4%、4%～12%、12%～19%、其余四段随机无放回取页。
// 比例来自本库抽样，约对应近一个月、半年、一年和更早；上传密度变化时不强求日期配额。
// 每 40 张优先取 22 张近期、10 张次新，余下 8 张按 3:1 在一年内和旧图中抽一页。
// 即四档都充足时平均约 55/25/15/5。旧图里约 1/8 从界外取，接近界外照片占旧图的比例。
// 每档耗尽后由其他档补齐。普通批次并行查三页，首批多一次 count，不按日期排序。
// 候选按猫分组，以组内平均权重抽猫，减少连拍优势。按真实上传时间给 4/2/1/0.5 倍
// 出场权重，让新图靠前、老图仍可穿插。点赞取平方根，25 赞封顶加 20%，不叠加精选。
// 跨批避开上一只猫。候选只剩同一只猫时再补页，保留没用完的照片供下一批使用。
import { toTime } from "./dateQuery";

const DAY = 86400000;

function draw(list, weight) {
  let r = Math.random() * list.reduce((sum, item) => sum + weight(item), 0);
  return list.find(item => (r -= weight(item)) < 0) || list[list.length - 1];
}

async function createBands(db) {
  const upper = Math.floor(Date.now() / 1000).toString(16) + "ffffffffffffffff";
  const query = { verified: true, _id: { $lte: upper } };
  const { result: total } = await db.count(query);
  const bands = [];
  let start = 0;
  for (const [fraction, size] of [[0.04, 22], [0.12, 10], [0.19, 8], [1, 8]]) {
    const end = Math.ceil(total * fraction);
    const pages = [];
    for (let skip = start; skip < end; skip += size) {
      pages.push({ skip, limit: Math.min(size, end - skip) });
    }
    bands.push({ query, pages });
    start = end;
  }
  // 界外不再单独 count，读满一页才继续。
  bands.push({ query: { verified: true, _id: { $gt: upper } }, pages: [{ skip: 0, limit: 8 }] });
  return bands;
}

function chooseBands(bands, needed) {
  const [recent, middle, year, old, legacy] = bands;
  const older = Math.random() < 0.125 ? legacy : old;
  const third = Math.random() < 0.75 ? year : older;
  const order = [recent, middle, third, year, older, old, legacy];
  const selected = [];
  for (const band of new Set(order)) {
    if (!band.pages.length) continue;
    selected.push({ band, remaining: needed });
    needed -= band.pages[0].limit;
    if (needed <= 0 || selected.length === 3) break;
  }
  return selected;
}

async function refill(db, s, needed) {
  const selected = chooseBands(s.bands, needed);
  // 同批全部成功再消耗页码，失败可直接重试。
  const batches = await Promise.all(selected.map(async ({ band, remaining }, i) => {
    // 尾页可能只有一两张，优先从完整页中抽，减少为凑满一批而补查。
    const pages = band.pages;
    const short = pages[pages.length - 1].limit < pages[0].limit;
    const index = Math.floor(Math.random() * (pages.length - Number(short)));
    const { skip } = pages[index];
    let limit = pages[index].limit;
    let count = 1;
    // 新图耗尽后，合并连续的旧图页，避免每次只读 8 张。
    if (!s.bands[0].pages.length && i === selected.length - 1) {
      const target = Math.min(40, remaining);
      if (band === s.bands[4]) limit = Math.max(limit, target);
      while (limit < target && pages[index + count] && pages[index + count].skip === skip + limit) {
        limit += pages[index + count].limit;
        count++;
      }
    }
    const { result } = await db.find(band.query, { sort: { _id: -1 }, skip, limit });
    return { band, index, count, skip, limit, result };
  }));
  for (const { band, index, count, skip, limit, result } of batches) {
    band.pages.splice(index, count);
    if (band === s.bands[4] && result.length === limit) {
      band.pages.push({ skip: skip + limit, limit: 8 });
    }
    addPhotos(s, result);
  }
}

function addPhotos(s, result) {
  for (const photo of result) {
    if (s.seen.has(photo._id)) continue;
    s.seen.add(photo._id);
    const days = (s.now - toTime(photo.create_date)) / DAY;
    const fresh = days < 30 ? 4 : days < 180 ? 2 : days < 365 ? 1 : 0.5;
    const likes = Math.min(25, Math.max(0, Number(photo.like_count) || 0));
    s.pool.push({ photo, weight: fresh * (1 + 0.04 * Math.sqrt(likes)) });
  }
}

// 极端连拍时限制同猫预读量。只查其他猫，若已找完就记住，单猫图库无需整库预读。
async function findOther(db, s) {
  if (!s.scan || s.scan.cat !== s.lastCat) s.scan = { cat: s.lastCat, skip: 0 };
  const scan = s.scan;
  while (!scan.done) {
    const { result } = await db.find({ verified: true, cat_id: { $ne: scan.cat } },
      { sort: { _id: -1 }, skip: scan.skip, limit: 20 });
    scan.skip += result.length;
    scan.done = result.length < 20;
    addPhotos(s, result);
    if (s.pool.some(item => item.photo.cat_id !== scan.cat)) return true;
  }
  return false;
}

function pickPhoto(s) {
  const groups = new Map();
  for (const item of s.pool) {
    const photo = item.photo;
    if (s.lastCat && photo.cat_id === s.lastCat) continue;
    const key = photo.cat_id || photo._id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  if (!groups.size) return null;
  const cats = Array.from(groups.values());
  // 连拍若占一半以上，先消化它，否则到批尾容易只剩同一只猫，被迫再查一页。
  const dominant = cats.find(group => group.length > 1 && group.length * 2 >= s.pool.length);
  const group = dominant || draw(cats, photos => photos.reduce((sum, p) => sum + p.weight, 0) / photos.length);
  return draw(group, item => item.weight);
}

export function createGalleryFeed() {
  const db = getApp().cloud.db.collection("photo");
  let state;
  function reset() {
    state = { bands: null, now: Date.now(), seen: new Set(), pool: [], lastCat: "", pending: [] };
  }
  reset();

  async function next(n = 40) {
    const s = state;
    if (!s.bands) s.bands = await createBands(db);
    while (s === state && s.pending.length < n) {
      const needed = n - s.pending.length;
      const more = s.bands.some(b => b.pages.length);
      if (!s.pool.length && !more) break;
      if (more && s.pool.length < needed) {
        await refill(db, s, needed - s.pool.length);
        continue;
      }
      let item = pickPhoto(s);
      if (!item && more) {
        const exhausted = s.scan && s.scan.done && s.scan.cat === s.lastCat;
        if (!exhausted && s.pool.length < 40) {
          await refill(db, s, 1);
          continue;
        }
        if (!exhausted && await findOther(db, s)) continue;
      }
      if (!item) item = s.pool[0];
      s.pool.splice(s.pool.indexOf(item), 1);
      s.lastCat = item.photo.cat_id;
      s.pending.push(item.photo);
    }
    return s === state ? s.pending.splice(0, n) : [];
  }

  return {
    next, reset,
    get isDone() {
      return !!state.bands && !state.pending.length && !state.pool.length &&
        state.bands.every(b => !b.pages.length);
    },
  };
}
