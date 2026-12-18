import {
  getUser,
  checkCanAds
} from "../../../../../utils/user";
import {
  deepcopy,
  sleep,
} from "../../../../../utils/utils";
import {
  loadUserBadge,
  loadBadgeDefMap,
  roundRate
} from "../../../../../utils/badge";
import {
  getGlobalSettings
} from "../../../../../utils/page";

import api from "../../../../../utils/cloudApi";
import { navTitleOnScroll } from "../../../../../utils/page";
const app = getApp();

// 透明窗里的扭蛋：从下往上一排排交错堆满，最上面留一点空。等级按概率大致配比（C 最多、S 最少）；
// 没有的等级换成相邻的等级（没有 S 就用 A），窗里不会出现抽不到的颜色
function buildWindowCaps(levels = ['S', 'A', 'B', 'C']) {
  const fallback = { S: 'A', A: 'B', B: 'C', C: 'B' };
  const pick = l => {
    let cur = l;
    for (let i = 0; i < 4 && !levels.includes(cur); i++) cur = fallback[cur];
    return cur;
  };
  const levels_ = 'CBCACBCCSBCACBCCBACCBCACB'.split('').map(pick);
  const rows = [
    { y: 288, xs: [0, 76, 152, 228, 304, 380] },
    { y: 222, xs: [38, 114, 190, 266, 342] },
    { y: 156, xs: [0, 76, 152, 228, 304, 380] },
    { y: 90, xs: [38, 114, 190, 266, 342] },
    { y: 28, xs: [76, 228, 342] },
  ];
  const tilt = [-18, 12, -6, 22, 30, -24, 8, -10, 36, 16, -30, -20, 14];
  const caps = [];
  // 晃动参数：底下几排被压着几乎不动，越往上幅度越大、还会轻轻弹起；每颗错开起跳、方向交替
  const shake = { 288: [2, 0], 222: [4, 2], 156: [7, 4], 90: [10, 8], 28: [12, 12] };
  rows.forEach(row => row.xs.forEach(x => {
    const i = caps.length;
    const [amp, hop] = shake[row.y];
    caps.push({
      level: levels_[i % levels_.length], x: x + (i % 3) * 4, y: row.y + (i % 2) * 6, r: tilt[i % tilt.length],
      amp, hop, delay: (i * 37) % 120, dir: i % 2 ? 1 : -1,
    });
  }));
  return caps;
}
Page({
  // 页面滚动后导航栏淡入材质
  onPageScroll(e) {
    navTitleOnScroll(this, e.scrollTop);
  },

  onNavMetrics(e) {
    this.setData({ navH: e.detail.navH });
  },

  // 口袋按等级分组；index 指回 userBadges，点开详情时用
  setUserBadges(userBadges, extra = {}) {
    const groups = [];
    let total = 0;
    (userBadges || []).forEach((b, index) => {
      total += b.count;
      let g = groups[groups.length - 1];
      if (!g || g.level !== b.level) {
        g = { level: b.level, count: 0, items: [] };
        groups.push(g);
      }
      g.count += b.count;
      g.items.push({ _id: b._id, img: b.img, name: b.name, count: b.count, index });
    });
    this.setData({ userBadges: userBadges || [], badgeGroups: groups, badgeTotal: total, ...extra });
  },

  // 广告按钮只在真的能看时出现
  updateAdAvailable() {
    const d = this.data;
    this.setData({
      picAdAvailable: !!(d.pictureAd && d.pictureAdLoaded && (d.todayPicCount || 0) < d.todayPicLimit),
      videoAdAvailable: !!(d.videoAd && d.videoAdLoaded && (d.todayVideoCount || 0) < d.todayVideoLimit),
    });
  },

  toggleCode() {
    this.setData({ showCode: !this.data.showCode });
  },


  /**
   * 页面的初始数据
   */
  data: {
    navH: 64,
    navScrolled: false,
    // 抽奖动画阶段：'' → turning（按钮转、球晃）→ dropping（扭蛋掉出）→ landed（落地闪光）→ 弹结果
    drawPhase: '',
    // 招牌上的阵容和概率
    lineup: [],
    windowCaps: buildWindowCaps(),
    drawLevel: '',
    nextFreeBadgesHours: 0,
    nextFreeBadgesMins: 0,
    todayPicLimit: 3,
    todayVideoLimit: 6,
    badgeGroups: [],
    badgeTotal: 0,
    picAdAvailable: false,
    videoAdAvailable: false,
    showCode: false,
    // 弹窗属性给空串兜底，避免组件收到 null 报类型警告
    modal: { show: false, title: '', name: '', img: '', desc: '', tip: '', level: '' },
    canAds: false,
  },

  jsData: {
    waitingBadge: [],  // 等待抽取的徽章（弹窗关闭后抽取）
    badgeDefMap: null,
  },

  /**
   * 生命周期函数--监听页面加载
   */
  async onLoad() {
    checkCanAds()
      .then(can => this.setData({ canAds: !!can }))
      .catch(error => console.warn('读取广告位权限失败', error));
    this.loadBadgeProbs()
    await this.loadUser()
    await this.loadAD()
    await this.reloadUserBadge()
  },

  async loadUser() {
    var user = await getUser({
      nocache: true,
    });
    user = deepcopy(user);
    if (!user.userInfo) {
      user.userInfo = {};
    }
    this.setData({
      user: user
    });
  },

  // 招牌上的抽取概率以云函数为准（管理员可在徽章管理页调）；取不到就不显示
  async loadBadgeProbs() {
    let probs = [];
    try {
      const res = await api.getBadgeProbs();
      if (res && res.ok && Array.isArray(res.probs)) {
        probs = res.probs;
      }
    } catch (err) {
      console.log('getBadgeProbs failed', err);
    }
    const lineup = probs
      .filter(p => p.rate > 0)
      .map(p => ({ level: p.level, rate: roundRate(p.rate) + '%' }));
    this.setData({ lineup });
  },

  async loadAD() {
    const ads = await getGlobalSettings('ads') || {};
    let pictureAd = null
    if (wx.createInterstitialAd) {
      pictureAd = wx.createInterstitialAd({
        adUnitId: ads.badge_interstitial
      })
      pictureAd.onLoad(() => {
        this.setData({
          pictureAdLoaded: true,
        });
        this.updateAdAvailable();
      })
      pictureAd.onError((err) => {
        this.setData({
          pictureAdLoaded: false,
        });
        this.updateAdAvailable();
      })
      pictureAd.onClose(() => {
        // 抽取一次
        this.getBadge({ count: 1, reason: 'watchPictureAD' }).then();
      })
    }

    let videoAd = null
    if (wx.createRewardedVideoAd) {
      videoAd = wx.createRewardedVideoAd({
        adUnitId: ads.badge_video
      })
      videoAd.onLoad(() => {
        this.setData({
          videoAdLoaded: true,
        });
        this.updateAdAvailable();
      })
      videoAd.onError((err) => {
        this.setData({
          videoAdLoaded: false,
        });
        this.updateAdAvailable();
      })
      videoAd.onClose((res) => {
        if (!res.isEnded) {
          return;
        }
        // 抽取两次
        this.getBadge({ count: 2, reason: 'watchVideoAD' }).then();
      })
    }

    this.setData({
      pictureAd,
      videoAd,
    });
    this.updateAdAvailable();
  },

  // 检查是否配置了徽章
  async checkBadgeDefEmpty() {
    const m = this.jsData.badgeDefMap;
    if (Object.keys(m).length) {
      return;
    }

    await wx.showModal({
      title: '很抱歉',
      content: '管理员未配置徽章，功能暂不可用~',
      showCancel: false
    });

    wx.navigateBack();
  },

  async reloadUserBadge() {
    if (!this.jsData.badgeDefMap) {
      this.jsData.badgeDefMap = await loadBadgeDefMap();
      await this.checkBadgeDefEmpty();
      // 窗里的扭蛋按实际有的等级来
      const levels = [...new Set(Object.values(this.jsData.badgeDefMap).map(d => d.level))];
      this.setData({ windowCaps: buildWindowCaps(levels) });
    }
    const { result: lastesBadges } = await app.cloud.db.collection("badge").find({
      _openid: this.data.user.openid,
      reason: "checkIn"
    }, {
      limit: 1,
      sort: { acquireTime: -1 },
    })

    if (!lastesBadges.length) {
      this.setUserBadges(await loadUserBadge(this.data.user.openid, this.jsData.badgeDefMap), {
        freeBadgeLoaded: true,
      });
      await this.checkDailyLimit();
      return;
    }

    const todayZero = new Date(new Date().setHours(0, 0, 0, 0));
    const tomorrowZero = new Date(new Date(new Date().setDate(new Date().getDate() + 1)).setHours(0, 0, 0, 0));
    const freeBadgeLoaded = todayZero > new Date(lastesBadges[0].acquireTime);
    let nextFreeBadgesMins = Math.ceil((tomorrowZero.getTime() - (new Date()).getTime()) / 60000);
    let nextFreeBadgesHours = parseInt(nextFreeBadgesMins / 60);
    nextFreeBadgesMins = nextFreeBadgesMins % 60;

    this.setUserBadges(await loadUserBadge(this.data.user.openid, this.jsData.badgeDefMap), {
      freeBadgeLoaded: freeBadgeLoaded,
      nextFreeBadgesHours: nextFreeBadgesHours,
      nextFreeBadgesMins: nextFreeBadgesMins,
    });

    await this.checkDailyLimit();
  },

  async checkDailyLimit() {
    // 检查广告次数上限
    const { result: picAdBadges } = await app.cloud.db.collection("badge").find({
      _openid: this.data.user.openid,
      reason: "watchPictureAD"
    }, {
      sort: { acquireTime: -1 },
      limit: 10
    })
    const { result: videoAdBadges } = await app.cloud.db.collection("badge").find({
      _openid: this.data.user.openid,
      reason: "watchVideoAD"
    }, {
      sort: { acquireTime: -1 },
      limit: 10
    })
    const todayZero = new Date(new Date().setHours(0, 0, 0, 0));
    let todayPicCount = 0, todayVideoCount = 0;

    for (const b of picAdBadges) {
      if (todayZero < new Date(b.acquireTime)) {
        todayPicCount++;
      }
    }
    for (const b of videoAdBadges) {
      if (todayZero < new Date(b.acquireTime)) {
        todayVideoCount++;
      }
    }
    this.setData({ todayPicCount, todayVideoCount });
    this.updateAdAvailable();
  },

  async tapForGetBadge(e) {
    if (!this.data.freeBadgeLoaded) {
      const { nextFreeBadgesHours: h, nextFreeBadgesMins: m } = this.data;
      wx.showToast({ title: `今日已抽，${h} 小时 ${m} 分后再来`, icon: 'none' });
      return;
    }

    const {
      reason
    } = e.currentTarget.dataset;

    await this.getBadge({ count: 1, reason });
  },

  // 处理获取徽章的请求与 UI
  async getBadge(options) {
    if (this.jsData.badgeGetting) {
      return;
    }
    this.jsData.badgeGetting = true;

    const res = await api.getBadge({
      count: options.count,  // 如果有code，会按code的个数来抽取
      reason: options.reason,
      badgeCode: options.badgeCode
    });

    if (!res.ok) {
      wx.showModal({
        title: '抽取失败',
        content: '错误信息：' + res.msg,
        showCancel: false,
      });
      this.jsData.badgeGetting = false;
      return;
    }

    if (!this.jsData.badgeDefMap) {
      this.jsData.badgeDefMap = await loadBadgeDefMap();
    }

    const badges = res.badges;

    if (!badges) {
      wx.showToast({
        title: '抽失败了..',
        icon: 'none'
      });
    }

    for (const b of badges) {
      this.jsData.waitingBadge.push(b);
    }
    await this.startGetBadgeAni();
    await this.reloadUserBadge();

    this.jsData.badgeGetting = false;
    return badges;
  },

  async watchADForGetBadge(e) {
    const {
      type
    } = e.currentTarget.dataset;
    if (type == 'picture') {
      if (!this.data.pictureAd || !this.data.pictureAdLoaded || this.data.todayPicCount >= this.data.todayPicLimit) {
        wx.showToast({
          title: '无可用广告',
          icon: 'none'
        });
        return;
      }
      try {
        await this.data.pictureAd.show();
      } catch {
        wx.showToast({
          title: '请稍后重试',
          icon: 'none'
        });
      }
    }
    if (type == 'video') {
      if (!this.data.videoAd || !this.data.videoAdLoaded || this.data.todayVideoCount >= this.data.todayVideoLimit) {
        wx.showToast({
          title: '无可用广告',
          icon: 'none'
        });
        return;
      }
      try {
        await this.data.videoAd.show()
      } catch {
        wx.showToast({
          title: '请稍后重试',
          icon: 'none'
        });
      }
    }
  },

  // 展示弹窗
  showBadgeModal(title, tip, badge) {
    const modal = {
      show: true,
      title: title,
      name: badge.name || '',
      img: badge.img || '',
      desc: badge.desc || '',
      level: badge.level || '',
      tip: tip,
    };
    this.setData({ modal });
  },

  // 用户点击已有徽章
  tapUserModal(e) {
    const { index } = e.currentTarget.dataset;
    const badge = this.data.userBadges[index];
    this.showBadgeModal("徽章详情", "在猫猫详情页点「赠予徽章」，就能送给它啦～", badge);
  },

  async onModalClose(e) {
    // 收起上一颗扭蛋；还有没展示的就接着抽
    this.setData({ drawPhase: '' });
    await this.startGetBadgeAni();
  },

  // 抽奖动画（结果已经抽好，这里只负责演出来）：
  // 按钮转一圈、球跟着晃 700ms → 出口掉出一颗等级色的扭蛋 600ms → 落地闪光 → 弹结果卡
  async startGetBadgeAni() {
    if (!this.jsData.waitingBadge.length) {
      return;
    }
    const badge = this.jsData.waitingBadge.shift();
    const def = this.jsData.badgeDefMap[badge.badgeDef] || {};
    const left = this.jsData.waitingBadge.length;

    wx.vibrateShort({ type: 'medium' });
    this.setData({ drawPhase: 'turning', drawLevel: def.level || 'C' });
    await sleep(700);
    this.setData({ drawPhase: 'dropping' });
    await sleep(620);
    wx.vibrateShort({ type: 'light' });
    this.setData({ drawPhase: 'landed' });
    await sleep(320);

    const bottomTips = left ? `还有 ${left} 颗扭蛋，关掉继续抽` : "快去送给心动猫咪吧~";
    this.showBadgeModal('恭喜获得新徽章', bottomTips, def);
  },

  bindInputCode(e) {
    var { value } = e.detail;
    this.setData({
      inputBadgeCode: value,
    });
    return value;
  },

  async useBadgeCode() {
    const { inputBadgeCode } = this.data;
    if (!inputBadgeCode || this.jsData.usingCode) {
      return;
    }
    this.jsData.usingCode = true;
    console.log("using code: ", inputBadgeCode);
    const badges = await this.getBadge({ badgeCode: inputBadgeCode });

    // 抽到了再清空
    if (badges) {
      this.setData({
        inputBadgeCode: "",
      });
    }
    this.jsData.usingCode = false;
  },

  toHistory() {
    wx.navigateTo({
      url: '/pages/packageA/pages/info/badge/badgeHistory/badgeHistory',
    })
  },

  /**
   * 用户点击右上角分享
   */
  onShareAppMessage: function () { },

  onShareTimeline: function () { },
})