import { getUser } from "../../../../../../utils/user";
import { formatDate } from "../../../../../../utils/utils";
import { loadBadgeDefMap, levelOrderMap } from "../../../../../../utils/badge";
import { getCatItemMulti, getAvatar } from "../../../../../../utils/cat";
const app = getApp();

// 每只猫的那一行最多直接摆几枚徽章，其余收成「+n」
const SHOWN_BADGES = 3;
const PAGE_SIZE = 100;

function levelRank(level) {
  return level in levelOrderMap ? levelOrderMap[level] : 9;
}

Page({
  data: {
    loaded: false,
    groups: [],        // 按猫聚合后的赠予记录
    totalCount: 0,
    badgeDefMap: {},
    catInfoMap: {},
    avatarMap: {},
    defaultAvatar: '/pages/public/images/info/default_avatar.png',
  },

  async onLoad() {
    const user = await getUser({ nocache: true });
    const [given, badgeDefMap] = await Promise.all([
      this.loadAllGiven(user.openid),
      loadBadgeDefMap(),
    ]);
    const groups = this.groupByCat(given, badgeDefMap);
    this.setData({ badgeDefMap, groups, totalCount: given.length, loaded: true });
    await this.loadCats(groups.map(g => g.catId));
  },

  // 按猫聚合需要全部记录，分批读完
  async loadAllGiven(openid) {
    const where = { _openid: openid, catId: { $ne: null } };
    const { result: total } = await app.cloud.db.collection('badge').count(where);
    let all = [];
    while (all.length < total) {
      const { result } = await app.cloud.db.collection('badge').find(where, { skip: all.length, limit: PAGE_SIZE });
      if (!result.length) break;
      all = all.concat(result);
    }
    return all;
  },

  // 每只猫一组：送了几枚、最近一次什么时候、各送了哪些徽章。最近送过的猫排在最前
  groupByCat(given, badgeDefMap) {
    const map = {};
    for (const b of given) {
      const g = map[b.catId] || (map[b.catId] = { catId: b.catId, count: 0, lastTime: 0, badgeCount: {} });
      g.count++;
      g.lastTime = Math.max(g.lastTime, new Date(b.givenTime).getTime() || 0);
      g.badgeCount[b.badgeDef] = (g.badgeCount[b.badgeDef] || 0) + 1;
    }
    return Object.values(map)
      .sort((a, b) => b.lastTime - a.lastTime)
      .map(g => {
        const badges = Object.keys(g.badgeCount)
          .map(id => ({ badgeDef: id, count: g.badgeCount[id], level: (badgeDefMap[id] || {}).level }))
          .sort((a, b) => levelRank(a.level) - levelRank(b.level) || b.count - a.count);
        return {
          catId: g.catId,
          count: g.count,
          lastDate: g.lastTime ? formatDate(new Date(g.lastTime), "yyyy-MM-dd") : '',
          shown: badges.slice(0, SHOWN_BADGES),
          more: Math.max(0, badges.length - SHOWN_BADGES),
        };
      });
  },

  async loadCats(catIds) {
    if (!catIds.length) return;
    const catInfo = await getCatItemMulti(catIds);
    const catInfoMap = {};
    for (const ci of catInfo) catInfoMap[ci._id] = ci;
    this.setData({ catInfoMap });

    const ids = catInfo.map(ci => ci._id);
    const avatars = await getAvatar(ids);
    const patch = {};
    ids.forEach((id, i) => {
      const a = avatars[i];
      if (a && (a.photo_compressed || a.photo_id)) patch[`avatarMap.${id}`] = a.photo_compressed || a.photo_id;
    });
    if (Object.keys(patch).length) this.setData(patch);
  },

  toCat(e) {
    const { id } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/genealogy/detailCat/detailCat?cat_id=${id}` });
  },

  onShareAppMessage() {},
})
