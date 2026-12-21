// miniprogram/pages/info/info.js
import { isManagerAsync, checkCanReward, checkCanAchievement } from "../../utils/user";
import { text as text_cfg, mpcode_img } from "../../config";
import { showTab, tabBarOnScroll, navTitleOnScroll } from "../../utils/page";
import { getNewBadgeCount } from "../../utils/achievement";
import { checkUpdate, seenVersion } from "../../utils/version";
import { signCosUrl, friendStats } from "../../utils/common";
import { fallbackLogo, appLogo } from "../../utils/assets";
import api from "../../utils/cloudApi";
import { catLegOfCoat, PEEK_COATS } from "../../utils/catLeg";

const share_text = text_cfg.app_name + ' - ' + text_cfg.info.share_tip;


const app = getApp();

// 友链展示策略的默认值，与 manage/friendLinks 页保持一致
const FRIEND_DISPLAY_VERSION = 2;
const FRIEND_DISPLAY_DEFAULT = {
  maxCount: 8,
  sortBy: "manual",
  hideSilent: true,
  showSelf: false,
  // 默认不限制个数；「隐藏整块」只是不显示这一块，不改这个偏好，
  // 两个都关着才按 maxCount 截断
  unlimited: true,
  hideAll: false,
};

// 超过这个时间没上报的算「沉默」，可被 hideSilent 过滤掉
const FRIEND_SILENT_MS = 14 * 24 * 3600 * 1000;

function friendTime(value) {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return isNaN(t) ? 0 : t;
}

// 「最近上报」说人话：今天 / N 天前 / 具体日期
function fmtDay(value) {
  const t = friendTime(value);
  if (!t) return "";
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 14) return days + " 天前";
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

// 按展示策略过滤/排序/截断，再拼一行统计文案
function buildFriendApps(friendLink, selfAppid) {
  const raw = (friendLink && friendLink.display) || {};
  const display = Object.assign({}, FRIEND_DISPLAY_DEFAULT, raw);
  // 老记录里的 unlimited=false 是旧默认值，不是站长的选择（displayV 2 起才存真实选择）
  if (Number(raw.displayV) !== FRIEND_DISPLAY_VERSION) display.unlimited = true;
  // 老数据用 maxCount=0 表示隐藏整块
  const hideAll = display.hideAll === true || (raw.hideAll === undefined && Number(raw.maxCount) === 0);
  const now = Date.now();
  let apps = (friendLink && Array.isArray(friendLink.apps) ? friendLink.apps : []).slice();

  apps = apps.filter((item) => {
    if (!item || !item.appid) return false;
    if (!display.showSelf && selfAppid && item.appid === selfAppid) return false;
    if (display.hideSilent && item.source !== "manual" && item.lastReportAt) {
      if (now - friendTime(item.lastReportAt) > FRIEND_SILENT_MS) return false;
    }
    return true;
  });

  const byManual = (a, b) => 0;
  const sorters = {
    manual: byManual,
    cats: (a, b) => ((b.stats && b.stats.cats) || 0) - ((a.stats && a.stats.cats) || 0),
    lastReportAt: (a, b) => friendTime(b.lastReportAt) - friendTime(a.lastReportAt),
    name: (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "zh"),
  };
  apps.sort(sorters[display.sortBy] || byManual);

  // 隐藏整块优先；勾了「不限制个数」就跳过截断
  if (hideAll) return { apps: [] };
  if (!display.unlimited) {
    const maxCount = Math.max(1, Number(display.maxCount) || FRIEND_DISPLAY_DEFAULT.maxCount);
    apps = apps.slice(0, maxCount);
  }

  apps = apps.map((item) => {
    const statsRows = friendStats(item.stats);
    return Object.assign({}, item, {
      // 中心列表给的字段是 logoUrl；老快照里存的是 logo，两个都认
      logo: item.logo || item.logoUrl || fallbackLogo,
      statsText: statsRows.length ? statsRows[0].summary : "",
      statsRows,
      campusText: item.campus || item.city || "",
      lastReportText: item.lastReportAt ? fmtDay(item.lastReportAt) : "",
    });
  });

  return { apps };
}

// 每屏四列，超过八个才拆成两行。滚动时复制一份供首尾回绕。
const FL_COLUMNS = 4;
const FL_STEP_MS = 2200;
const FL_ANIM_MS = 250;

function buildFriendRows(apps) {
  const half = Math.ceil(apps.length / 2);
  const rows = apps.length <= FL_COLUMNS * 2 ? [apps] : [apps.slice(0, half), apps.slice(half)];
  return rows.filter(row => row.length).map((row, i) => ({
    key: "r" + i,
    apps: row,
    copies: row.length > FL_COLUMNS ? 2 : 1,
    offset: 0,
    dur: 0,
    dir: i ? 1 : -1,
  }));
}

function selfAppid() {
  try {
    return (wx.getAccountInfoSync().miniProgram || {}).appId || "";
  } catch (e) {
    return "";
  }
}

Page({
  data: {
    peekCoat: '',
    peekLeg: '',
    nextPeek: null,
    logo_img: appLogo,
    // 友链用了兜底图时在跑马灯里加圆底，和其他圆形 logo 对齐
    fallbackLogo,
    friendApps: [],
    // 跑马灯：每行一个 transform 位移的轨道，offset/dur 由页面按格推进
    flRows: [],
    friendDetail: null,
    // 弹窗开关单独一个字段：关闭动画期间 friendDetail 还要留着，内容不能先没了
    friendDetailShow: false,
    // 需要按权限决定是否出现的入口，先都不显示，判断回来再放出来
    auth: {
      reward: false,
      achievement: false,
    },
    text_cfg: text_cfg,

    numAllCats: "—",
    numAllPhotos: "—",
    numAllComments: "—",
    currentCatsCount: "—",
    adoptRate: "—",
    sterilizationRate: "—",

    personalItems: [
      {
        icon: "/pages/public/images/info/btn/user.svg",
        label: "个人主页",
        path: "/pages/info/userInfo/userInfo",
      }, {
        icon: "/pages/public/images/info/btn/badge.svg",
        label: "小猫徽章",
        path: "/pages/packageA/pages/info/badge/badge",
      }, {
        icon: "/pages/public/images/info/btn/achievement.svg",
        label: "我的成就",
        path: "/pages/info/myAchievement/myAchievement",
        key: "achievement",
        dot: "numNewBadges",
      }
    ],
    projectItems: [
      {
        icon: "/pages/public/images/info/btn/team.svg",
        label: "开发团队",
        path: "/pages/info/devTeam/devTeam",
        dot: "numUpdate",
      }, {
        icon: "/pages/public/images/info/btn/reward.svg",
        label: "投喂罐头",
        path: "/pages/info/reward/reward",
        key: "reward",
      }
    ],

    nums: {},  // 菜单栏的各个数量
    showManager: false,
    reviewItems: [
      {
        name: "照片审核",
        path: "/pages/manage/checkPhotos/checkPhotos",
        num: "numChkPhotos",
        icon: "icon-photo-check"
      },
      {
        name: "定位体检",
        path: "/pages/manage/photoLocation/photoLocation",
        icon: "icon-map-pin"
      },
      {
        name: "领养审核",
        path: "/pages/manage/checkAdoption/checkAdoption",
        num: "numChkAdoptions",
        icon: "icon-home-heart"
      },
      {
        name: "便利贴审核",
        path: "/pages/manage/checkComment/checkComment",
        num: "numChkComments",
        icon: "icon-note"
      },
      {
        name: "反馈处理",
        path: "/pages/manage/checkFeedbacks/checkFeedbacks",
        num: "numFeedbacks",
        icon: "icon-message-report"
      },
      {
        name: "人员管理",
        path: "/pages/manage/managers/managers",
        num: "numMapAccessApps",
        icon: "icon-user-cog"
      },
    ],
    configItems: [
      {
        name: "猫乐园公告",
        path: "/pages/joy/createNews/createNews",
        icon: "icon-bell"
      },
      {
        name: "校区/区域/花色",
        path: "/pages/manage/filters/filters",
        icon: "icon-category"
      },
      {
        name: "猫猫管理",
        path: "/pages/manage/catManage/catManage",
        icon: "icon-cat"
      },
      {
        name: "徽章管理",
        path: "/pages/manage/badgeDef/badgeDef",
        icon: "icon-award"
      },
      {
        name: "页面配置",
        path: "/pages/manage/pageSettings/pageSettings",
        icon: "icon-adjustments-horizontal"
      },
      {
        name: "分享封面",
        path: "/pages/manage/shareCovers/shareCovers",
        icon: "icon-photo"
      },
      {
        name: "友链管理",
        path: "/pages/manage/friendLinks/friendLinks",
        icon: "icon-link"
      },
      {
        name: "投喂记录",
        path: "/pages/manage/rewards/rewards",
        icon: "icon-receipt-yuan"
      },
      {
        name: "照片处理",
        path: "/pages/manage/imProcess/imProcess",
        num: "numImProcess",
        icon: "icon-photo-cog"
      }
    ],
  },

  /**
   * 生命周期函数--监听页面加载
   */
  onHide() {
    // 快速离开时直接完成换猫，避免下次回来停在票根后面。
    this.finishPeekSwap();
    this.stopFriendMarquee();
  },

  patPeekCat() {
    const { peekCoat, peekLeg, nextPeek } = this.data;
    if (nextPeek || !peekCoat) return;
    // 摸头时偶尔转身，再摸一次一定转回来。藏到票根后才切换图案。
    const leg = !peekLeg && Math.random() < 1 / 3 ? catLegOfCoat(peekCoat) : '';
    this.setData({ nextPeek: { peekCoat, peekLeg: leg } });
  },

  finishPeekSwap() {
    const { nextPeek } = this.data;
    if (nextPeek) this.setData({ ...nextPeek, nextPeek: null });
  },

  onUnload() {
    app.globalData.eventBus.$off('friendLinksUpdated', this.onFriendLinksUpdated);
    this.stopFriendMarquee();
    this._flOffs = null;
    this._flPeriods = null;
  },

  onLoad: async function (options) {
    // 友链管理页保存后会发 friendLinksUpdated：这里只记一笔，回到本页 onShow 时再重载
    this.onFriendLinksUpdated = () => { this._friendLinksDirty = true; };
    app.globalData.eventBus.$on('friendLinksUpdated', this.onFriendLinksUpdated);
    await this.loadFriendLinks();

    // 设置为特邀用户
    const { query } = wx.getLaunchOptionsSync();
    console.log("query", query);
    if (query.inviteRole) {
      this.doInviteRole(options);
    }
  },

  // 页面滚动：tabBar 跟随滚动方向收起 / 展开
  onPageScroll(e) {
    tabBarOnScroll(this, e.scrollTop);
    navTitleOnScroll(this, e.scrollTop);
  },

  // 用 onShow 不用 onLoad，为了在返回这个页面时也能重新加载
  onShow: async function () {
    // 关闭小程序码预览、从子页返回或切回前台都会触发 onShow，只有切换 tab 才换猫。
    const switched = showTab(this);
    if (!this.data.peekCoat || switched) {
      const coat = PEEK_COATS[Math.floor(Math.random() * PEEK_COATS.length)];
      if (!this.data.peekCoat) this.setData({ peekCoat: coat });
      else if (coat !== this.data.peekCoat || this.data.peekLeg) {
        this.setData({ nextPeek: { peekCoat: coat, peekLeg: '' } });
      }
    }
    // 友链管理页保存过：重新读友链，跑马灯从头开始
    if (this._friendLinksDirty) {
      this._friendLinksDirty = false;
      this.loadFriendLinks();
    } else if (this._flOffs && this._flOffs.length) {
      // 从别的页返回：跑马灯接着滚，位置沿用上次
      this._flPaused = false;
      this.startFriendTimer();
    }

    this.setData({ version: getApp().globalData.version });

    // 投喂、成就入口：受限人群不给入口，点进去才拦是最容易招审核的写法
    Promise.all([checkCanReward(), checkCanAchievement()])
      .then(([canReward, canAchievement]) => {
        this.setData({
          "auth.reward": !!canReward,
          "auth.achievement": !!canAchievement,
        });
        if (!canAchievement) return;
        // 新点亮的成就：「我的成就」入口加红点，不阻塞后面的统计
        getNewBadgeCount()
          .then(count => this.setData({ "nums.numNewBadges": count }))
          .catch(error => console.warn('读取新成就失败', error));
      })
      .catch(error => console.warn('读取入口权限失败', error));

    // 线上发了新版：「开发团队」入口加红点（进去看过就收了，同一个版本不再点）
    this.checkAppUpdate();

    // 获取普通用户也能看的数据
    // 所有猫猫数量
    const allCatQf = { deleted: { $ne: 1 } };
    // 所有照片数量
    const allPhotoQf = { verified: true };
    // 所有便利贴数量
    const allCommentQf = { deleted: { $ne: true }, needVerify: { $ne: true } };
    // 所有领养
    const adoptQf = { adopt: 1, deleted: { $ne: 1 } };
    // 所有绝育量
    const sterilizedQf = { sterilized: true, deleted: { $ne: 1 } };
    // 去除已领养、失踪、去喵星的猫猫
    const currentCatsQf = {
      adopt: { $ne: 1 },
      to_star: { $ne: true },
      missing: { $ne: true },
      deleted: { $ne: 1 }
    };

    const { result: numAllCats } = await app.cloud.db.collection('cat').count(allCatQf);
    const { result: numAllPhotos } = await app.cloud.db.collection('photo').count(allPhotoQf);
    const { result: numAllComments } = await app.cloud.db.collection('comment').count(allCommentQf);
    const { result: numSterilized } = await app.cloud.db.collection('cat').count(sterilizedQf);
    const { result: numAdoptQf } = await app.cloud.db.collection('cat').count(adoptQf);
    const { result: numCurrentCats } = await app.cloud.db.collection('cat').count(currentCatsQf);

    const rate = count => numAllCats ? (count / numAllCats * 100).toFixed(1) + "%" : "—";
    this.setData({
      numAllCats: numAllCats,
      numAllPhotos: numAllPhotos,
      numAllComments: numAllComments,
      sterilizationRate: rate(numSterilized),
      adoptRate: rate(numAdoptQf),
      currentCatsCount: numCurrentCats,
    });

    if (!await isManagerAsync()) {
      if (this.data.showManager) this.setData({ showManager: false });
      return;
    }
    // 待处理照片
    const imProcessQf = { photo_compressed: { $in: [undefined, ''] }, verified: true };
    const { result: numChkPhotos } = await app.cloud.db.collection('photo').count({ verified: false });
    const { result: numChkComments } = await app.cloud.db.collection('comment').count({ needVerify: true });
    const { result: numFeedbacks } = await app.cloud.db.collection('feedback').count({ dealed: false });
    const { result: numImProcess } = await app.cloud.db.collection('photo').count(imProcessQf);
    const { result: numMapAccessApps } = await app.cloud.db.collection('user').count({ 'mapAccess.status': 'pending' });
    // 待审核领养申请（集合可能尚未创建，容错处理）
    let numChkAdoptions = 0;
    try {
      const { result } = await app.cloud.db.collection('adoption').count({ status: 'pending' });
      numChkAdoptions = result;
    } catch (err) {
      console.log('[onShow] - adoption集合尚未创建');
    }
    this.setData({
      "nums.numChkPhotos": numChkPhotos,
      "nums.numChkComments": numChkComments,
      "nums.numFeedbacks": numFeedbacks,
      "nums.numImProcess": numImProcess,
      "nums.numMapAccessApps": numMapAccessApps,
      "nums.numChkAdoptions": numChkAdoptions,
      showManager: true,
    });
  },

  /**
   * 线上版本比本机这版新，就在「开发团队」上点一颗红点。
   * 用户进去看过（开发团队页会记下这个线上版本）就不再点，
   * 下一个线上版本发布时重新点起来。判断逻辑见 utils/version.js。
   */
  checkAppUpdate() {
    checkUpdate()
      .then((res) => {
        const version = (res.online && res.online.version) || "";
        const show = res.hasUpdate && version && seenVersion() !== version;
        this.setData({ "nums.numUpdate": show ? 1 : 0 });
      })
      .catch((error) => console.warn('读取线上版本失败', error));
  },

  /**
   * 用户点击右上角分享
   */
  onShareAppMessage: function () {
    return {
      title: share_text
    }
  },

  onShareTimeline: function () {
    return {
      title: share_text,
    }
  },

  clickbtn(e) {
    const to = e.currentTarget.dataset.to;
    if (!to) {
      return false;
    }
    wx.navigateTo({
      url: to,
    });
  },

  // 友链跑马灯：一条轨道按格推进，两行时下行反向

  // 读友链设置 → 签 logo → 排行 → 启动跑马灯。onLoad 调一次，友链管理页保存后返回时再调
  async loadFriendLinks() {
    const { result: friendLinkRes } = await app.cloud.db.collection('setting').findOne({ _id: 'friendLink' });

    const { apps } = buildFriendApps(friendLinkRes, selfAppid());
    for (let i = 0; i < apps.length; i++) {
      apps[i].logo = await signCosUrl(apps[i].logo);
    }
    // 重载时旧行的滚动状态作废；隐藏整块后 friendApps 为空，startFriendMarquee 不会重建这些
    this.stopFriendMarquee();
    this._flOffs = null;
    this._flPeriods = null;
    this.setData({
      friendApps: apps,
      flRows: buildFriendRows(apps),
    }, () => this.startFriendMarquee());

    // 中心托管的 logo 只有 10 分钟有效的临时链接，库里存的那张早过期了，
    // 这里现取一批新的；取不到就保留旧值（binderror 会兜成默认图）。
    this.refreshFriendLogos();
  },

  startFriendMarquee() {
    this.stopFriendMarquee();
    const rows = this.data.flRows;
    if (!rows.some(row => row.copies > 1)) return;

    wx.createSelectorQuery().in(this).selectAll(".fl-box").boundingClientRect(boxes => {
      if (!boxes || boxes.length !== rows.length) return;
      const grids = boxes.map(box => box.width / FL_COLUMNS);
      const periods = rows.map((row, i) => row.copies > 1 ? grids[i] * row.apps.length : 0);
      // 位移区间固定为 (-一份内容宽, 0]：右移的行从 -p 走到 0，左移的行从 0 走到 -p。
      // 走到边界时等价瞬跳回另一端，画面相同看不出。
      const dirs = rows.map(row => row.dir);
      const offs = periods.map((p, i) => (dirs[i] > 0 && p ? -p : 0));
      this._flPeriods = periods;
      this._flGrids = grids;
      this._flDirs = dirs;
      this._flOffs = offs;

      const patch = {};
      rows.forEach((row, i) => {
        patch[`flRows[${i}].offset`] = Math.round(offs[i]);
        patch[`flRows[${i}].dur`] = 0;
      });
      this.setData(patch, () => {
        this._flPaused = false;
        this.startFriendTimer();
      });
    }).exec();
  },

  startFriendTimer() {
    this.stopFriendTimer();
    if (this._flPaused) return;
    this._flTimer = setInterval(() => this.tickFriendMarquee(), FL_STEP_MS);
  },

  stopFriendTimer() {
    if (this._flTimer) clearInterval(this._flTimer);
    this._flTimer = null;
  },

  stopFriendMarquee() {
    this.stopFriendTimer();
    this._flTouch = null;
    clearTimeout(this._flResume);
    // 回绕的瞬跳也是 setTimeout：页面隐藏/卸载时要一起清，
    // 否则会对已经不可见的页面继续 setData
    const wraps = this._flWraps || {};
    Object.keys(wraps).forEach((row) => clearTimeout(wraps[row]));
    this._flWraps = {};
  },

  /**
   * 每次前进一格。位移用 CSS transition 做动画，所以这里一次 setData 就够，
   * 不再逐帧刷 scroll-left（那是之前卡顿的来源）。
   */
  tickFriendMarquee() {
    const periods = this._flPeriods || [];
    const grids = this._flGrids || [];
    const dirs = this._flDirs || [];
    const offs = this._flOffs || [];
    if (!periods.length) return;

    const patch = {};
    periods.forEach((p, i) => {
      if (!p) return;
      const g = grids[i] || p;
      const dir = dirs[i] === -1 ? -1 : 1;
      // 手动拖到回绕端点时，先无过渡切回等价起点。
      if (dir > 0 ? offs[i] >= 0 : offs[i] <= -p) {
        this.resetFriendOffset(i, dir > 0 ? -p : 0);
        return;
      }
      let off = offs[i] + dir * g;

      // 走到区间边界：先把这一格滑到边界，动画结束后再瞬跳到另一端。
      // 两端画面完全相同（差一整份内容），所以看不出跳变，而且每格都有滑动。
      if (dir > 0 ? off >= 0 : off <= -p) {
        off = dir > 0 ? 0 : -p;
        const wrapTo = dir > 0 ? -p : 0;
        offs[i] = off;
        patch[`flRows[${i}].offset`] = Math.round(off);
        patch[`flRows[${i}].dur`] = FL_ANIM_MS;
        this._flWraps = this._flWraps || {};
        this._flWraps[i] = setTimeout(() => this.resetFriendOffset(i, wrapTo), FL_ANIM_MS + 20);
        return;
      }

      offs[i] = off;
      patch[`flRows[${i}].offset`] = Math.round(off);
      patch[`flRows[${i}].dur`] = FL_ANIM_MS;
    });
    this.setData(patch);
  },

  // 回绕用的瞬跳，必须带 dur=0，否则会看到内容整份滑回去
  resetFriendOffset(row, value) {
    if (!this._flOffs || this._flOffs[row] === undefined) return;
    this._flOffs[row] = value;
    this.setData({
      [`flRows[${row}].offset`]: Math.round(value),
      [`flRows[${row}].dur`]: 0,
    });
  },

  onFlTouchStart(e) {
    const row = Number((e.currentTarget.dataset || {}).row) || 0;
    if (!this._flPeriods || !this._flPeriods[row]) return;
    const touch = (e.touches && e.touches[0]) || {};
    this._flPaused = true;
    this.stopFriendTimer();
    // 上一次性拖动留下的「恢复滚动」定时器要先取消，否则按住期间会被它偷偷恢复
    clearTimeout(this._flResume);
    this._flTouch = { row, startX: touch.clientX || 0, startOff: (this._flOffs || [])[row] || 0 };
  },

  // 拖动期间跟手：直接把位移写进 transform，不做过渡
  onFlTouchMove(e) {
    const t = this._flTouch;
    if (!t) return;
    const p = (this._flPeriods || [])[t.row];
    if (!p) return;
    const touch = (e.touches && e.touches[0]) || {};
    const dx = (touch.clientX || 0) - t.startX;
    // 拖过就不该算点击：挡住松手后可能补发的 tap，免得误开详情
    if (Math.abs(dx) > 8) this._flTapBlock = Date.now() + 400;
    let off = t.startOff + dx;
    off = ((off % p) + p) % p; // 归一化到 [0, p)
    if (off > 0) off -= p; // 再挪到 (-p, 0]
    this._flOffs[t.row] = off;
    this.setData({
      [`flRows[${t.row}].offset`]: Math.round(off),
      [`flRows[${t.row}].dur`]: 0,
    });
  },

  // 手指离开后等一下再恢复，让用户有时间看清当前这一屏
  onFlTouchEnd() {
    if (!this._flTouch) return;
    const { row, startOff } = this._flTouch;
    this._flTouch = null;
    // 轻触保留原位，拖动后只吸附当前行，避免把 0 动画到等价的 -p。
    const off = this._flOffs[row];
    if (off !== startOff) {
      const grid = this._flGrids[row];
      const target = Math.round(off / grid) * grid;
      this._flOffs[row] = target;
      this.setData({
        [`flRows[${row}].offset`]: Math.round(target),
        [`flRows[${row}].dur`]: FL_ANIM_MS,
      });
    }
    this._flResume = setTimeout(() => {
      this._flPaused = false;
      this.startFriendTimer();
    }, 1200);
  },

  /**
   * 现取中心好友链的 logo 链接。
   * 宇宙来的条目链接会过期，必须换新；手动添加的本来用本机 COS，
   * 但库里只剩默认图（本地路径）的那些也顺手问一次中心，有图就用上。
   */
  async refreshFriendLogos() {
    const ids = (this.data.friendApps || [])
      .filter((a) => a.appid && (a.source !== "manual" || !a.logo || a.logo.startsWith("/")))
      .map((a) => a.appid);
    if (!ids.length) return;
    try {
      const res = await api.friendLinkOp({ op: "logos", ids });
      const map = (res && res.ok && res.logos) || {};
      if (!Object.keys(map).length) return;
      // 跑马灯里的卡片是同一批对象的副本，按 appid 逐处改
      const patch = {};
      (this.data.friendApps || []).forEach((a, i) => {
        if (map[a.appid]) patch[`friendApps[${i}].logo`] = map[a.appid];
      });
      (this.data.flRows || []).forEach((row, ri) => {
        (row.apps || []).forEach((a, j) => {
          if (map[a.appid]) patch[`flRows[${ri}].apps[${j}].logo`] = map[a.appid];
        });
      });
      // 弹窗如果正开着，同步换成新链接，免得预览报错
      const detail = this.data.friendDetail;
      if (detail && map[detail.appid]) {
        patch.friendDetail = Object.assign({}, detail, { logo: map[detail.appid] });
      }
      this.setData(patch);
    } catch (e) {
      // 中心暂时取不到就沿用库里的地址
    }
  },

  // 点卡片任意位置（图、文字、空白）都只开详情卡；跳转只从详情卡里的按钮走
  showFriendDetail(e) {
    if (this._flTapBlock && Date.now() < this._flTapBlock) return;
    const appid = e.currentTarget.dataset.appid;
    const hit = (this.data.friendApps || []).filter((a) => a.appid === appid)[0];
    if (!hit) return;
    this.setData({ friendDetail: hit, friendDetailShow: true });
  },

  closeFriendDetail() {
    this.setData({ friendDetailShow: false });
  },

  // 弹窗内点图片：全屏预览
  previewFriendLogo() {
    const d = this.data.friendDetail;
    if (!d || !d.logo) return;
    wx.previewImage({ urls: [d.logo], current: d.logo });
  },

  openFriendApp() {
    const d = this.data.friendDetail;
    if (!d) return;
    this.setData({ friendDetailShow: false });
    wx.navigateToMiniProgram({
      appId: d.appid,
      fail: (err) => {
        // 用户在确认框里点取消也会走 fail，这不是错误，别弹窗
        const msg = String((err && err.errMsg) || "");
        if (msg.indexOf("cancel") >= 0) return;
        wx.showModal({
          title: "打不开这个小程序",
          content: "可能对方还没发布，或者已经下线了。",
          showCancel: false,
          confirmText: "知道了",
        });
      },
    });
  },

  /**
   * 图裂了先别认输：快照里的链接可能已过期，现取一张新的再试一次；还是不行才换默认图。
   *
   * 必须按 appid 记「已重试」：同一张图在两行、还各有复制份里出现，一次裂图会并发触发
   * 多个 binderror；中心每次签发的链接又都不同，不设上限就会「换图 → 又裂 → 再换」，
   * 变成无限请求云函数。所以每个 appid 只给一次机会。
   */
  async onFriendLogoError(e) {
    const appid = e.currentTarget.dataset.appid;
    const i = (this.data.friendApps || []).findIndex((a) => a.appid === appid);
    if (i < 0) return;
    const app = this.data.friendApps[i];

    this._flRetried = this._flRetried || {};
    if (this._flRetried[appid] || app.logo === fallbackLogo) {
      // 已经试过一轮：直接定死兜底图，不再请求中心
      if (app.logo !== fallbackLogo) this.setFriendLogo(appid, fallbackLogo);
      return;
    }
    this._flRetried[appid] = true;

    if (app.source !== "manual" && app.logo) {
      try {
        const res = await api.friendLinkOp({ op: "logos", ids: [appid] });
        const fresh = (res && res.ok && res.logos && res.logos[appid]) || "";
        if (fresh && fresh !== app.logo) {
          this.setFriendLogo(appid, fresh);
          return;
        }
      } catch (err) {
        // 取不到就按失败处理
      }
    }
    this.setFriendLogo(appid, fallbackLogo);
  },

  // 同一张图在两行里各出现一次（还各有复制份），必须一起换
  setFriendLogo(appid, url) {
    const patch = {};
    (this.data.friendApps || []).forEach((a, i) => {
      if (a.appid === appid) patch[`friendApps[${i}].logo`] = url;
    });
    (this.data.flRows || []).forEach((row, ri) => {
      (row.apps || []).forEach((a, j) => {
        if (a.appid === appid) patch[`flRows[${ri}].apps[${j}].logo`] = url;
      });
    });
    // 详情卡正开着的话一起换，免得预览的是失效链接
    const d = this.data.friendDetail;
    if (d && d.appid === appid) patch.friendDetail = Object.assign({}, d, { logo: url });
    if (Object.keys(patch).length) this.setData(patch);
  },

  async showMpCode(e) {
    wx.previewImage({
      urls: [await signCosUrl(mpcode_img)],
      fail: function (e) {
        console.error(e)
      }
    })
  },

  // 打开管理员手册tx文档
  guide(e) {
    wx.openEmbeddedMiniProgram({
      appId: 'wxd45c635d754dbf59',
      path: 'pages/detail/detail?url=https%3A%2F%2Fdocs.qq.com%2Fdoc%2FDWEJFbkFJTGJBbUd6',// 此处链接需删除tx文档所复制路径中的.html
      envVersion: 'release',
      success(res) {
        // 打开成功
      },
      fail: function (e) {
        console.log(e)
      }
    })
  },
})
