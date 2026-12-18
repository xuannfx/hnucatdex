// miniprogram/pages/joy/newsList/newsList.js —— 公告列表
// 顶部分段切换分类（和榜单页同一套），左右滑列表也能切；每个分类各自一页、各自滚动
import { formatShortDate } from "../../../utils/utils";
import { text as text_cfg } from "../../../config";
import { signCosUrl } from "../../../utils/common";
import { getCatBrief, catIdsOf } from "../../../utils/cat";
import { navTitleOnScroll } from "../../../utils/page";

const app = getApp();
const share_text = text_cfg.app_name + ' - ' + text_cfg.science.share_tip;

// 第一项「全部」，其余是公告的 class 字段取值
const TABS = ['全部', '领养', '救助', '活动', '其他'];
// 分类小图标：原来页签上的卡通图，缩小后放在卡片的分类名前面
const CLASS_LOGO = {
  '领养': '/pages/public/images/news/adopt.png',
  '救助': '/pages/public/images/news/help.png',
  '活动': '/pages/public/images/news/activity.png',
  '其他': '/pages/public/images/news/other.png',
};

Page({
  data: {
    tabs: TABS,
    active: 0,
    // lists[i] 是第 i 个分类的公告
    lists: TABS.map(() => []),
    loaded: false,
    refreshing: false,
    headerH: 100,
    navScrolled: false,
  },

  onLoad() {
    this.getData();
  },

  onShow() {
    // 新建或编辑公告后回来，重新拉取列表
    if (this._newsDirty) {
      this._newsDirty = false;
      this.getData();
    }
  },

  onShareAppMessage() {
    return {
      title: share_text,
      path: '/pages/joy/newsList/newsList'
    };
  },

  onShareTimeline() {
    return { title: share_text };
  },

  onNavMetrics(e) {
    this.setData({ headerH: e.detail.headerH });
  },

  onListScroll(e) {
    navTitleOnScroll(this, e.detail.scrollTop);
  },

  async onRefresh() {
    this.setData({ refreshing: true });
    await this.getData();
    this.setData({ refreshing: false });
  },

  async getData() {
    try {
      const { result } = await app.cloud.db.collection('news').find({}, { sort: { date: -1 } });
      await Promise.all(result.map(async item => {
        if (item.coverPath) item.coverPath = await signCosUrl(item.coverPath);
        item.sdate = formatShortDate(item.date);
        item.logo = CLASS_LOGO[item.class] || '';
      }));
      await this.attachCatInfo(result);
      const lists = TABS.map((tab, i) => i === 0 ? result : result.filter(item => item.class === tab));
      this.setData({ lists, loaded: true });
    } catch (e) {
      console.warn('[newsList] 读取公告失败', e);
      this.setData({ loaded: true });
    }
  },

  // 关联猫猫：批量补全名字和头像；读取失败时 getCatBrief 返回空，公告列表照常显示
  async attachCatInfo(list) {
    if (!Array.isArray(list) || !list.length) {
      return list;
    }
    const briefs = await getCatBrief([].concat(...list.map(catIdsOf)));
    for (const item of list) {
      if (item) {
        item.cats = catIdsOf(item).map(id => briefs[id]).filter(Boolean);
      }
    }
    return list;
  },

  tapTab(e) {
    this.switchTab(Number(e.currentTarget.dataset.index));
  },

  onSwiperChange(e) {
    // 换了一页，各页滚动位置不同，导航栏先回到透明，新页一滚动再按它自己的位置判断
    if (this.data.navScrolled) this.setData({ navScrolled: false });
    this.switchTab(e.detail.current);
  },

  switchTab(index) {
    if (index === this.data.active) return;
    this.setData({ active: index });
  },

  clickNews(e) {
    const news_id = e.currentTarget.dataset.news_id;
    wx.navigateTo({
      url: '/pages/joy/detailNews/detailNews?news_id=' + news_id,
    });
  },
});
