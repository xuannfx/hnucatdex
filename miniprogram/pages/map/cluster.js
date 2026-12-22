// 地图标记的屏幕距离计算和聚合。只做纯计算，不碰 wx 接口。

const MAX_SCALE = 20;
// 两个标记中心至少隔开这么多像素，头像和名字才不会互相压住
const MARKER_GAP = 62;

// 经纬度 → 指定缩放级别下的像素坐标（墨卡托投影，256px 瓦片）
function project(point, scale) {
  const size = 256 * Math.pow(2, scale);
  const sin = Math.sin(point.latitude * Math.PI / 180);
  return {
    x: (point.longitude / 360 + 0.5) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

function centerOf(points) {
  const sum = points.reduce((s, p) => ({ lat: s.lat + p.latitude, lng: s.lng + p.longitude }), { lat: 0, lng: 0 });
  return { latitude: sum.lat / points.length, longitude: sum.lng / points.length };
}

/**
 * 把屏幕上挨得太近的点并成一组。并组后中心会移动，可能又和别的组挨上，所以一直并到没有重叠为止。
 * @param {Array<{latitude, longitude}>} points
 * @param {Number} scale 地图缩放级别
 * @return {Array<{members, latitude, longitude}>}
 */
function clusterPoints(points, scale, gap = MARKER_GAP) {
  const groups = points.map(p => ({ members: [p], ...project(p, scale) }));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i], b = groups[j];
        if (Math.hypot(a.x - b.x, a.y - b.y) >= gap) continue;
        const na = a.members.length, nb = b.members.length;
        a.x = (a.x * na + b.x * nb) / (na + nb);
        a.y = (a.y * na + b.y * nb) / (na + nb);
        a.members = a.members.concat(b.members);
        groups.splice(j, 1);
        j--;
        merged = true;
      }
    }
  }
  return groups.map(g => ({ members: g.members, ...centerOf(g.members) }));
}

// 从当前级别往上找，放大到几级这一组才会散开；放到最大也散不开（同一地点）返回 null
function splitScale(points, scale) {
  for (let s = Math.floor(scale) + 1; s <= MAX_SCALE; s++) {
    if (clusterPoints(points, s).length > 1) return s;
  }
  return null;
}

// 两点距离（米），校园范围内够用
function distance(a, b) {
  const rad = Math.PI / 180;
  const x = (a.longitude - b.longitude) * rad * Math.cos((a.latitude + b.latitude) / 2 * rad);
  const y = (a.latitude - b.latitude) * rad;
  return Math.hypot(x, y) * 6371000;
}

module.exports = { clusterPoints, splitScale, distance };
