import { fillUserInfo } from "../../../../utils/user";
import { loadBadgeDefMap, levelOrderMap } from "../../../../utils/badge";
import { formatDate } from "../../../../utils/utils";

// 每位喵友那一行最多直接摆几枚徽章，其余收成「+n」
const SHOWN_BADGES = 3;

Page({
  data: {
    navTitle: '',
    loaded: false,
    receivedGroups: [],   // 收到的徽章：按等级分组，组内按数量从多到少
    givers: [],     // 送徽章的喵友：按人聚合，最近送过的在前
    totalCount: 0,
    userOpenid: '',
    defaultAvatar: '/pages/public/images/system/user.png',
    modal: { show: false, title: '', name: '', img: '', desc: '', tip: '', level: '' },
  },

  async onShow() {
    const info = wx.getStorageSync('cat-badge-info') || {};
    const detailBadges = wx.getStorageSync('cat-badge-detail') || [];
    this.setData({ navTitle: `${info.catName}的徽章口袋`, userOpenid: info.userOpenid });

    const [badgeDefMap] = await Promise.all([
      loadBadgeDefMap(),
      fillUserInfo(detailBadges, "_openid", "userInfo"),
    ]);
    this.setData({
      receivedGroups: this.groupByBadge(detailBadges, badgeDefMap),
      givers: this.groupByGiver(detailBadges, badgeDefMap, info.userOpenid),
      totalCount: detailBadges.length,
      loaded: true,
    });
  },

  // 收到的徽章：和徽章口袋一样按等级分组（S → C），组内同一种合并计数、数量多的排前面
  groupByBadge(badges, badgeDefMap) {
    const map = {};
    for (const b of badges) {
      const def = badgeDefMap[b.badgeDef] || {};
      const g = map[b.badgeDef] || (map[b.badgeDef] = { _id: b.badgeDef, img: def.img, name: def.name, desc: def.desc || '', level: def.level || 'C', count: 0 });
      g.count++;
    }
    const rank = l => (l in levelOrderMap ? levelOrderMap[l] : 9);
    const items = Object.values(map).sort((a, b) => rank(a.level) - rank(b.level) || b.count - a.count);
    const groups = [];
    for (const it of items) {
      let g = groups[groups.length - 1];
      if (!g || g.level !== it.level) groups.push(g = { level: it.level, count: 0, items: [] });
      g.count += it.count;
      g.items.push(it);
    }
    return groups;
  },

  // 点一枚徽章：和猫详情页、徽章口袋一样弹出徽章详情
  showBadge(e) {
    const { group, index } = e.currentTarget.dataset;
    const b = this.data.receivedGroups[group].items[index];
    const catName = this.data.navTitle.replace('的徽章口袋', '');
    this.setData({
      modal: { show: true, title: '徽章详情', name: b.name || '', img: b.img || '', desc: b.desc || '', level: b.level || '', tip: `${catName}收到了 ${b.count} 枚` },
    });
  },

  hideBadge() {
    this.setData({ 'modal.show': false });
  },

  // 送徽章的喵友：按人合并，最近送过的排前面；自己标「我」
  groupByGiver(badges, badgeDefMap, myOpenid) {
    const map = {};
    for (const b of badges) {
      const g = map[b._openid] || (map[b._openid] = { openid: b._openid, userInfo: b.userInfo || {}, count: 0, lastTime: 0, badgeCount: {} });
      g.count++;
      g.lastTime = Math.max(g.lastTime, new Date(b.givenTime).getTime() || 0);
      g.badgeCount[b.badgeDef] = (g.badgeCount[b.badgeDef] || 0) + 1;
    }
    return Object.values(map)
      .sort((a, b) => b.lastTime - a.lastTime)
      .map(g => {
        const list = Object.keys(g.badgeCount)
          .map(id => ({ badgeDef: id, img: (badgeDefMap[id] || {}).img, count: g.badgeCount[id] }))
          .sort((a, b) => b.count - a.count);
        return {
          openid: g.openid,
          isMe: g.openid === myOpenid,
          name: g.userInfo.nickName || '匿名',
          avatar: g.userInfo.avatarUrl || '',
          count: g.count,
          lastDate: g.lastTime ? formatDate(new Date(g.lastTime), "yyyy-MM-dd") : '',
          shown: list.slice(0, SHOWN_BADGES),
          more: Math.max(0, list.length - SHOWN_BADGES),
        };
      });
  },
})
