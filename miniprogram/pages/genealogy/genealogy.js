import {
  shuffle,
  regReplace,
  getDeltaHours,
  sleep,
  getCurrentPath,
  formatShortDate
} from "../../utils/utils";
import {
  getAvatar,
  getCatBrief,
  toCatBrief,
  catIdsOf
} from "../../utils/cat";
import { getCatCommentCounts } from "../../utils/comment";
import { cardData, cardMethods, prepareCat, waitingQuery, waitingSort } from "./catCard";
import cache from "../../utils/cache";
import config from "../../config";
import { loadFilter, getGlobalSettings, getPhotoPopWeight, showTab, setTabBarCollapsed } from "../../utils/page";
import { checkCanShowNews, checkCanUseMap, checkCanAds } from "../../utils/user";
import { signCosUrl } from "../../utils/common";

const tipInterval = 24; // 提示间隔时间 hours
const share_text = config.text.app_name + ' - ' + config.text.genealogy.share_tip;
const app = getApp();

// 首页默认排序：最近有照片的在前，人气兜底。'default' 时取页后还会打乱，保持原有的曝光公平
const DEFAULT_SORT = { mphoto: -1, popularity: -1 };
// 能直接交给数据库排的几档。另外两档没有可排字段，走本地算序（见 getNotesOrder / getPopOrder）：
// 留言数没有持久化计数；热力值是 popularity 与照片数的加权和，find 的 sort 不支持表达式。
const SORT_SPECS = {
  photos: { photo_count_total: -1 },
  create_time: { create_time: -1 },
};

Page({
  ...cardMethods,
  data: {
    cats: [],
    filters: [],
    filters_sub: 0,
    filters_show: false,
    filters_tab_counts: [],
    filterBodyH: 0,
    filterBodyScroll: false,
    campus_on: [],
    // 自定义导航栏：尺寸变量（挂在根节点）、折叠参数（给 collapseNav.wxs）、筛选卡片起点
    navVars: '',
    navM: {},
    filterTop: 0,
    // 搜索：filters_input 是输入框里的文字，filters_search 是已生效的搜索词（查询、翻页只看它）。
    // 按键盘搜索键才生效；没按就收起键盘，输入框恢复成已生效的搜索词
    filters_input: '',
    filters_search: '',
    // 每次重新加载列表时加 1，交给 collapseNav.wxs：列表回到顶部，搜索栏随之展开
    navReset: 0,
    filters_count: 0,
    // 排序：sort_key 是生效项（'default' 即原来的排序），sort_pick 是面板里的待确认项
    sort_key: 'default',
    sort_pick: 'default',
    newsCatSheet: false, // 公告关联多只猫时的底部列表
    sort_tab: false,
    sort_name: '推荐',
    // 「推荐」即原来的默认排序（最近有照片的在前，每页打乱），已涵盖「照片更新」
    sorts: [
      { key: 'default', name: '推荐', icon: 'icon-sparkles' },
      { key: 'popularity', name: '热力值', icon: 'icon-flame' },
      { key: 'notes', name: '留言数', icon: 'icon-note' },
      { key: 'photos', name: '照片数', icon: 'icon-photo' },
      { key: 'create_time', name: '入驻时间', icon: 'icon-calendar-plus' },
    ],
    catsMax: 0,
    loading: false,
    loadnomore: false,
    loadError: false,
    ...cardData,
    adopt_count: 0,
    adoptCats: [],
    adoptLabel: '',
    ad_show: {},
    ad: {},
    newsList: [],
    newsImage: "",
    canAds: false
  },

  jsData: {
    catsStep: 1,
    loadingLock: 0,
    // 本地算序缓存（留言数 / 热力值），筛选或排序一变就由 clearOrderCache 作废
    notesOrder: null,
    popOrder: null,
    // 新增：待处理的scene参数
    pendingScene: null
  },

  /**
   * 生命周期函数--监听页面加载
   */
  onLoad: async function (options) {
    if (!this.jsData) {
      this.jsData = {
        catsStep: 1,
        loadingLock: 0,
        pendingScene: null
      };
    }

    this.initNavMetrics();
    
    // 保存scene参数，但不立即处理
    if (options.scene) {
      const scene = decodeURIComponent(options.scene);
      console.log("scene:", scene);
      if (scene.startsWith('toC=')) {
        this.jsData.pendingScene = scene;
      }
    }

    // 从缓存里读取options
    var fcampus = options.fcampus;
    if (!fcampus) {
      fcampus = this.getFCampusCache();
    }
    
    // 从分享点进来，到跳转到其他页面
    if (options.toPath) {
      wx.navigateTo({
        url: decodeURIComponent(options.toPath),
      });
    }

    // 读取首页设置：优先本地缓存（后台保存设置时会清缓存），首次安装/缓存过期才走网络；
    // 读取失败时用默认设置继续加载，不再弹窗阻断整个首页
    this.jsData.initDiag = [];
    let settings = null;
    try {
      settings = await getGlobalSettings('genealogy');
    } catch (e) {
      console.warn("读取首页设置失败，使用默认设置:", e);
      this.recordInitDiag('settings', e);
    }
    settings = settings || {};

    // 先把设置拿到
    this.jsData.catsStep = settings['catsStep'] || 1;
    
    this.loadCardMenu();
    this.loadWaitingPreview();

    // 启动加载
    await Promise.all([
      this.loadRecognize(),
      this.loadFilters(fcampus),
    ]);

    this.setData({
      main_lower_threshold: settings['main_lower_threshold'],
      adStep: settings['adStep'],
      photoPopWeight: await getPhotoPopWeight()
    });

    // 载入公告信息
    this.newsModal = this.selectComponent("#newsModal");
    try {
      await this.loadNews();
    } catch (e) {
      console.warn('加载公告失败:', e);
    }

    // 设置广告ID
    let ads = {};
    try {
      ads = (await getGlobalSettings('ads')) || {};
    } catch (e) {
      console.warn('读取广告位设置失败:', e);
    }
    this.setData({
      ad: {
        banner: ads.genealogy_banner
      },
    })

    // 添加事件监听
    app.globalData.eventBus.$on('photoProcessed', this.handlePhotoProcessed);

    // 处理待处理的scene参数
    if (this.jsData.pendingScene) {
      this.handlePendingScene();
    }
  },
  
  // 新增：处理待处理的scene参数
  async handlePendingScene() {
    const scene = this.jsData.pendingScene;
    if (scene.startsWith('toC=')) {
      const cat_No = scene.substr(4);
      const { result: cat_res } = await app.cloud.db.collection('cat').find({ _no: cat_No, deleted: { $ne: 1 } }, { projection: { _id: 1 } });
      
      if (!cat_res.length) {
        wx.showToast({
          title: '未找到对应猫咪',
          icon: 'none'
        });
        return;
      }
      const _id = cat_res[0]._id;
      this.toDetailPage(_id);
    }
    this.jsData.pendingScene = null;
  },

  onUnload: function () {
    app.globalData.eventBus.$off('photoProcessed', this.handlePhotoProcessed);
  },

  handlePhotoProcessed: function (data) {
    if (data.catId) {
      this.refreshCatData(data.catId);
    } else {
      this.reloadCats();
    }
  },

  refreshCatData: async function (catId) {
    const index = this.data.cats.findIndex(cat => cat._id === catId);
    if (index === -1) return;
    
    const { result: [updatedCat] } = await app.cloud.db.collection('cat').find({ 
      _id: catId, 
      deleted: { $ne: 1 } 
    });
    
    if (updatedCat) {
      this.setData({ [`cats[${index}]`]: prepareCat(updatedCat) });
      this.loadCatsPhoto([updatedCat], index);
    }
  },

  onShow: function () {
    showTab(this);
    checkCanAds()
      .then(can => this.setData({ canAds: !!can }))
      .catch(error => console.warn('读取广告位权限失败', error));
  },

  loadRecognize: async function () {
    let settings;
    try {
      settings = await getGlobalSettings('recognize');
    } catch (e) {
      console.warn('读取识别入口设置失败:', e);
      this.recordInitDiag('recognize', e);
    }
    const showRecognize = settings && settings.showRecognizeBtn === true;
    this.setData({ showRecognize: !!showRecognize });
  },

  loadFilters: async function (fcampus) {
    let res;
    try {
      res = await loadFilter();
    } catch (e) {
      console.warn('读取筛选配置失败:', e);
      this.recordInitDiag('filter', e);
    }
    if (!res) {
      // 首次打开没缓存又碰上网络抖动：用空筛选器继续加载首屏，不弹窗阻断
      console.warn('筛选配置不可用，先按空筛选器加载');
      this.recordInitDiag('filter', 'empty');
      res = {};
    }
    const campuses = res.campuses || [];
    const areas = res.area || [];
    const colours = res.colour || [];

    const filters = [];
    
    // 校区过滤器
    const area_item = {
      key: 'area',
      cateKey: 'campus',
      name: '校区',
      category: [{
        name: '全部校区',
        items: [],
        all_active: true
      }]
    };
    
    const classifier = {};
    campuses.forEach(campus => {
      classifier[campus] = {
        name: campus,
        items: [],
        all_active: false
      };
    });
    
    areas.forEach(area => {
      if (classifier[area.campus]) {
        classifier[area.campus].items.push(area);
      }
    });
    
    Object.values(classifier).forEach(category => {
      area_item.category.push(category);
    });
    
    if (fcampus && fcampus.length === area_item.category.length) {
      fcampus.split('').forEach((activeFlag, i) => {
        if (area_item.category[i]) {
          area_item.category[i].all_active = activeFlag === "1";
        }
      });
    }
    
    filters.push(area_item);
    
    // 花色过滤器
    const colour_item = {
      key: 'colour',
      name: '花色',
      category: [{
        name: '全部花色',
        items: colours.map(name => ({ name })),
        all_active: true
      }]
    };
    filters.push(colour_item);
    
    // advance版状态过滤器
    const status_item = {
      key: 'status',
      name: '状态',
      category: [
        { name: '全部状态', items: [], all_active: true },
        {
          name: '领养状态',
          items: [
            { name: "未知", value: null },
            ...config.cat_status_adopt.map((name, i) => ({ name: name, value: i }))
          ],
          all_active: false
        },
        {
          name: '绝育状态',
          items: [
            { name: '待绝育', value: false },
            { name: '已绝育', value: true }
          ],
          all_active: false
        },
        {
          name: '其他',
          items: [
            { name: '未失踪', value: { field: 'missing', condition: false } },
            { name: '已失踪', value: { field: 'missing', condition: true } },
            { name: '去往喵星', value: { field: 'to_star', condition: true } }
          ],
          all_active: false
        }
      ],
      active: false
    };
    filters.push(status_item);
    
    // 设置默认激活的过滤器
    filters[0].active = true;
    
    this.newUserTip();
    this.setData({ filters });
    
    // 确保加载猫咪数据（失败不阻断页面其余初始化，页面给出错误态和重试）
    try {
      await this.reloadCats();
    } catch (e) {
      this.showLoadError(e);
    }
  },

  recordInitDiag(stage, err) {
    if (!this.jsData.initDiag) this.jsData.initDiag = [];
    const msg = (err && (err.errMsg || err.message)) || String(err || 'empty');
    this.jsData.initDiag.push(`${stage}:${msg}`);
  },

  showLoadError(err) {
    // 具体原因只进控制台，页面上只给重试
    console.warn('首页加载猫猫列表失败:', err, this.jsData.initDiag || []);
    this.setData({ loading: false, loadnomore: true, loadError: true });
  },

  async retryLoadCats() {
    this.jsData.initDiag = [];
    this.setData({ loadError: false, loadnomore: false });
    try {
      await this.reloadCats();
    } catch (e) {
      this.showLoadError(e);
    }
  },

  onReachBottom: async function () {
    await this.loadMoreCats();
  },

  onShareAppMessage: function () {
    const pagesStack = getCurrentPages();
    const path = getCurrentPath(pagesStack);
    const fcampus = this.getFCampusStr();
    const query = `${path}fcampus=${fcampus}`;
    return {
      title: share_text,
      path: query
    };
  },

  getFCampusStr: function () {
    return this.data.filters[0].category
      .map(item => item.all_active ? "1" : "0")
      .join("");
  },

  onShareTimeline: function () {
    return { title: share_text };
  },

  checkNeedLoad() {
    if (this.data.cats.length >= this.data.catsMax) {
      this.setData({ loadnomore: true });
      return false;
    }
    return true;
  },

  async reloadCats() {
    this.jsData.loadingLock++;
    const nowLoadingLock = this.jsData.loadingLock;
    // 筛选或排序变了，本地算序得到的 id 列表随之作废（留言数、热力值各自缓存了一份）
    this.clearOrderCache();
    
    const query = await this.fGet();
    const { result: cat_count } = await app.cloud.db.collection('cat').count(query);
    
    if (this.jsData.loadingLock !== nowLoadingLock) return false;
    
    this.setData({
      cats: [],
      // 列表清空后自然回到顶部，通知搜索栏展开
      navReset: this.data.navReset + 1,
      loading: false,
      catsMax: cat_count,
      loadnomore: false,
      loadError: false,
    });
    
    this.setFCampusCache();
    await this.loadMoreCats();
  },

  async loadMoreCats() {
    const nowLoadingLock = this.jsData.loadingLock;
    if (!this.checkNeedLoad() || this.data.loading) return false;
    
    await this.setData({ loading: true });
    
    const cats = this.data.cats;
    const step = this.jsData.catsStep;
    const query = await this.fGet();
    const sortKey = this.data.sort_key || 'default';
    
    let new_cats;
    if (sortKey === 'notes') {
      // 留言数没有持久化字段：先算出完整的有序 id 列表，再按页切片取回文档
      const order = await this.getNotesOrder(query);
      new_cats = await this.fetchCatsByIds(order.slice(cats.length, cats.length + step));
    } else if (sortKey === 'popularity') {
      // 热力值要与卡片上显示的数字一致（复合分），同样先算序再切片
      const order = await this.getPopOrder(query);
      new_cats = await this.fetchCatsByIds(order.slice(cats.length, cats.length + step));
    } else {
      let { result } = await app.cloud.db.collection('cat').find(query, {
        sort: SORT_SPECS[sortKey] || DEFAULT_SORT,
        skip: cats.length,
        limit: step
      });
      new_cats = result || [];
      // 只有默认排序才打乱；选了排序就得严格按序，否则用户会觉得「排序不准」
      if (sortKey === 'default') new_cats = shuffle(new_cats);
    }
    
    if (this.jsData.loadingLock !== nowLoadingLock) return false;
    
    new_cats.forEach(prepareCat);
    const updatedCats = [...cats, ...new_cats];
    await this.setData({
      cats: updatedCats,
      loading: false,
      loadnomore: updatedCats.length === this.data.catsMax
    });

    await this.loadCatsPhoto(new_cats, cats.length);
  },

  // 按给定的 id 顺序取回猫文档：$in 的返回顺序不保证，要按列表重排
  async fetchCatsByIds(ids) {
    if (!ids || !ids.length) return [];
    const { result } = await app.cloud.db.collection('cat').find(
      { _id: { $in: ids } },
      { limit: ids.length }
    );
    const map = new Map();
    (result || []).forEach(c => map.set(c._id, c));
    return ids.map(id => map.get(id)).filter(Boolean);
  },

  // 本地算序得到的 id 列表是「某一次筛选 + 某一个排序」的快照，条件一变就必须重算
  clearOrderCache() {
    this.jsData.notesOrder = null;
    this.jsData.popOrder = null;
  },

  // 取回筛选命中的全部猫（只取排序列），供本地算序用。按实际返回条数推进 skip：
  // 不能按「不足 PAGE 就停」，服务端对 limit 的上限可能比 PAGE 更小，那样会跳着漏数据
  async fetchAllCatsForOrder(query, projection) {
    const PAGE = 200;
    const cats = [];
    let skip = 0;
    // 上限 2000 是防御：猫量级远小于它，万一将来暴涨也不会把首页拖死
    while (skip <= 2000) {
      const { result } = await app.cloud.db.collection('cat').find(query, {
        projection,
        skip,
        limit: PAGE
      });
      const batch = result || [];
      cats.push(...batch);
      if (!batch.length) break;
      skip += batch.length;
    }
    return cats;
  },

  // 留言数排序：cat 上没有持久化的便利贴计数字段，只能现算一次完整顺序，分页时按 id 切片复用
  async getNotesOrder(query) {
    if (this.jsData.notesOrder) return this.jsData.notesOrder;

    // 1) 取回所有符合筛选条件的猫（只取排序列），量大时分批
    const cats = await this.fetchAllCatsForOrder(query, { _id: 1, mphoto: 1 });

    // 2) 统计便利贴数，口径与卡片上显示的数字一致
    const tally = await getCatCommentCounts(cats.map(c => c._id));

    // 3) 留言多的在前，同分按最近照片时间兜底，否则同分猫的先后每次刷新都在变
    const scored = cats.map(c => ({
      id: c._id,
      n: tally.get(c._id) || 0,
      t: c.mphoto || ''
    }));
    scored.sort((a, b) => b.n - a.n || (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));

    this.jsData.notesOrder = scored.map(s => s.id);
    return this.jsData.notesOrder;
  },

  // 热力值排序：页面显示的是 popularity + photo_count_total × photoPopWeight 的复合分
  // （genealogy.wxml / detailCat.wxml 同一个公式）。只按 popularity 排会出现
  // 「照片多但点击少的猫排在前面、卡片数字却更小」的错乱，所以这里必须用同一个和值。
  // 权重来自页面设置，与展示端同源，管理员改了也不会两边不一致。
  async getPopOrder(query) {
    if (this.jsData.popOrder) return this.jsData.popOrder;
    const weight = await getPhotoPopWeight();

    const cats = await this.fetchAllCatsForOrder(query, {
      _id: 1, mphoto: 1, popularity: 1, photo_count_total: 1
    });

    const scored = cats.map(c => ({
      id: c._id,
      // 字段可能缺失或是字符串（历史数据），统一按数字处理
      s: (Number(c.popularity) || 0) + (Number(c.photo_count_total) || 0) * weight,
      t: c.mphoto || ''
    }));
    // 同分按最近照片时间兜底，否则同分猫的先后每次刷新都在变
    scored.sort((a, b) => b.s - a.s || (a.t < b.t ? 1 : a.t > b.t ? -1 : 0));

    this.jsData.popOrder = scored.map(s => s.id);
    return this.jsData.popOrder;
  },

  // 喵地图沿用筛选面板中选中的校区。
  async goMap() {
    if (!await checkCanUseMap()) {
      wx.showModal({
        title: '权限提示',
        content: '请向管理员申请喵地图权限',
        confirmText: '去申请',
        cancelText: '取消',
        success(res) {
          if (res.confirm) wx.navigateTo({ url: '/pages/genealogy/applyMapAccess/applyMapAccess' });
        }
      });
      return;
    }
    const campuses = (this.data.filters[0] && this.data.filters[0].category) || [];
    const picked = campuses.find((c, i) => i > 0 && c.all_active);
    const query = picked ? `?campus=${encodeURIComponent(picked.name)}` : '';
    wx.navigateTo({ url: `/pages/map/map${query}` });
  },

  clickRecognize(e) {
    wx.navigateTo({ url: '/pages/packageA/pages/recognize/recognize' });
  },

  // 过滤器相关函数
  // 打开时记下当前筛选，点蒙层或再点筛选按钮收起时还原，只有「完成」才应用
  fToggle: function () {
    if (this.data.filters_show) this.fCancel();
    else this.fShow();
  },

  // 卡片与按钮、蒙层同一次更新出现，过渡同时开始。位置按搜索栏最终状态直接算：收起时导航栏下沿、展开时搜索栏下沿，再往下 16rpx
  fShow: function () {
    this.jsData.filtersSnapshot = JSON.parse(JSON.stringify(this.data.filters));
    const { navCollapsed, navBottom, searchBottom } = this.jsData;
    const rpx = wx.getWindowInfo().windowWidth / 750;
    const filterTop = Math.round((navCollapsed ? navBottom : searchBottom) + 16 * rpx);
    // 排序每次从「当前生效项」起步，上次没点完成的选择不带进来
    this.setFilters(this.data.filters, { filters_show: true, filterTop, sort_pick: this.data.sort_key });
  },

  // collapseNav.wxs 回报搜索栏最终是否收起
  onNavState: function ({ collapsed }) {
    this.jsData.navCollapsed = collapsed;
  },

  // collapseNav.wxs 判断滚动方向后调用，只在收起 / 展开切换时来
  onTabBarCollapse: function ({ collapsed }) {
    setTabBarCollapsed(this, collapsed);
  },

  // collapseNav.wxs 在滚动停稳且搜索栏收起时调用：滚动事件可能漏掉或晚到，这里量一次真实位置，
  // 停在收起阈值内（即本该展开）就通过 navReset 让 WXS 展开
  checkNavTop: function () {
    wx.createSelectorQuery().select('.cards').scrollOffset().exec(res => {
      const info = res && res[0];
      if (!info || !this.jsData.navCollapsed) return;
      if (info.scrollTop <= this.jsData.navOn) {
        this.setData({ navReset: this.data.navReset + 1 });
      }
    });
  },

  // 胶囊位置因机型而异，只能在 JS 里读；算好后以 CSS 变量挂到根节点，折叠参数交给 WXS
  initNavMetrics: function () {
    const win = wx.getWindowInfo();
    const capsule = wx.getMenuButtonBoundingClientRect();
    const rpx = win.windowWidth / 750;
    const statusBar = win.statusBarHeight || 20;
    // 和系统导航栏同高：状态栏 + iOS 44 / 安卓 48；胶囊在这一行里偏上，不能按胶囊上下对称算
    const platform = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform;
    const rowHeight = platform === 'android' ? 48 : 44;
    const navBottom = Math.max(statusBar + rowHeight, capsule.bottom + (capsule.top - statusBar));
    this.jsData.navBottom = navBottom;
    const searchTop = navBottom + 24 * rpx;            // 展开：导航栏下方 24rpx
    const searchArea = searchTop + 80 * rpx + 16 * rpx; // 下方 16rpx + 校区行自带 8rpx，合起来 24rpx

    // 收起轨迹（进度 p 由 collapseNav.wxs 按时间推进）：先收窄变矮，再升进胶囊那一行，全程不碰胶囊。
    // 纵向 qy = 4p³ − 3p⁴，横向 qx = smoothstep(p / ps)，两端速度都为 0。
    // 顶边到胶囊下沿时（纵向进度 pc）横向必须已收完，ps 取满足 qy(ps) = pc 的值，即横向能用的最长区间
    const rise = searchTop - capsule.top; // 纵向行程：搜索框顶边升到胶囊顶边
    const pc = Math.min(Math.max((searchTop - capsule.bottom) / rise, 0.02), 0.98);
    let lo = 0, hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (4 * mid ** 3 - 3 * mid ** 4 < pc) lo = mid; else hi = mid;
    }
    // 阈值：展开的搜索栏离下方校区行只有 24rpx，所以滚过 20rpx（内容碰到它之前）就收起；
    // 回到 12rpx 以内展开（中间留缓冲防抖）。快速甩回顶部可能没有滚动事件落在 off 内，由到顶事件兜底
    const on = 20 * rpx;
    const off = 12 * rpx;
    Object.assign(this.jsData, { navOn: on, navOff: off, searchBottom: searchTop + 80 * rpx });
    this.setData({
      navVars: `--cap-top: ${capsule.top}px; --cap-h: ${capsule.height}px; --nav-bottom: ${navBottom}px; --search-top: ${searchTop}px; --search-area: ${searchArea}px;`,
      navM: {
        on,                                               // scrollTop 超过它收起
        off,                                              // scrollTop 低于它展开
        rise,                                             // 纵向行程
        ps: lo,                                           // 横向（宽、高、左右边距）在进度 ps 时收完
        eh: 80 * rpx,
        ch: capsule.height,
        epl: 32 * rpx,                                     // 展开：左右边距同页面边距
        epr: 32 * rpx,
        cpl: win.windowWidth - capsule.right,              // 收起：左边距与胶囊右侧留白相同，左右对称
        cpr: win.windowWidth - capsule.left + 16 * rpx,    // 收起：筛选按钮离胶囊 16rpx
      },
    });
  },

  fHide: function () {
    this.jsData.filtersSnapshot = null;
    this.setData({ filters_show: false });
  },

  fCancel: function () {
    const snapshot = this.jsData.filtersSnapshot;
    this.jsData.filtersSnapshot = null;
    this.setData({ filters_show: false });
    if (snapshot) this.setFilters(snapshot);
  },

  fClickMain: function (e) {
    this.setData({ filters_sub: e.currentTarget.dataset.index, sort_tab: false }, () => this.fitFilterBody());
  },

  // 写回筛选，并算出面板要用的派生数据：各组已选项数、各校区是否选中
  setFilters: function (filters, extra = {}) {
    const isOn = c => c.all_active || c.items.some(item => item.active);
    const filters_tab_counts = filters.map(mainF => {
      const cats = mainF.category;
      if (cats[0].all_active) return 0;
      if (mainF.cateKey) return cats.filter((c, i) => i > 0 && isOn(c)).length;
      return cats.reduce((n, c, i) => n + c.items.filter(item => item.active).length + (i > 0 && c.all_active ? 1 : 0), 0);
    });
    const campusF = filters.find(mainF => mainF.cateKey);
    const campus_on = campusF ? campusF.category.map((c, i) => i > 0 && isOn(c)) : [];
    this.setData({ ...extra, filters, filters_tab_counts, campus_on }, () => this.fitFilterBody());
  },

  // 内容区高度跟着当前页签的内容走，配合 CSS 的 height 过渡平滑伸缩；超过 max-height 时由 CSS 截住、内部滚动。
  // 只有内容真的超出时才开滚动：放得下还开着，内容会被拖动几像素（还有 iOS 的回弹），像面板没放稳
  fitFilterBody: function () {
    if (!this.data.filters_show) return;
    const query = this.createSelectorQuery();
    // 读计算后的 height：面板展开时带缩放，boundingClientRect 和 size 都会量小，底部被切掉一截
    query.select('.filter-body-inner').fields({ computedStyle: ['height'] });
    query.select('.filter-body-wrap').fields({ computedStyle: ['max-height'] });
    query.exec(([inner, wrap]) => {
      const height = inner ? parseFloat(inner.height) : 0;
      if (!height) return;
      const maxH = wrap ? parseFloat(wrap['max-height']) : NaN;
      const filterBodyScroll = !(maxH > 0) || height > maxH + 1;
      if (height !== this.data.filterBodyH || filterBodyScroll !== this.data.filterBodyScroll) {
        this.setData({ filterBodyH: height, filterBodyScroll });
      }
    });
  },

  fPickColour(e) {
    this.fPick({ currentTarget: { dataset: { cat: 0, item: e.detail.index } } });
  },

  // 面板里点选项：data-cat 为分类下标，data-item 为分类内选项下标（缺省表示点分类本身）
  fPick: function (e) {
    const { cat, item } = e.currentTarget.dataset;
    const filters = this.data.filters;
    const mainF = filters[this.data.filters_sub];
    const cats = mainF.category;
    const resetAll = () => cats.forEach((c, i) => {
      c.all_active = i === 0;
      c.items.forEach(it => { it.active = false; });
    });

    if (cat === 0 && item === undefined) {
      // 「全部 X」
      resetAll();
    } else if (item === undefined) {
      // 校区：整校区开关，区域清空
      const c = cats[cat];
      const on = c.all_active || c.items.some(it => it.active);
      c.items.forEach(it => { it.active = false; });
      c.all_active = !on;
      if (!on) cats[0].all_active = false;
    } else {
      const c = cats[cat];
      c.items[item].active = !c.items[item].active;
      if (mainF.cateKey) {
        // 校区下的区域一个都不选时，回到整个校区
        c.all_active = !c.items.some(it => it.active);
      } else {
        c.all_active = false;
        cats[0].all_active = false;
      }
    }

    // 一项都没选时回到「全部」，保证面板始终是合法状态
    const any = cats.some((c, i) => (i > 0 && c.all_active) || c.items.some(it => it.active));
    if (!any) resetAll();
    this.setFilters(filters);
  },

  // 面板里的「重置」只清空选择，点「完成」才应用
  fResetPanel: function () {
    const filters = this.data.filters;
    filters.forEach(mainF => mainF.category.forEach(c => {
      c.all_active = c.name.includes('全部');
      c.items.forEach(it => { it.active = false; });
    }));
    this.setFilters(filters, { sort_pick: 'default' });
  },

  // advance版状态过滤器，临时添加，期待完全重构。（TODO）
  // 获取某个状态子分类被选择的值
  selectStatusValues: function (subCategory) {
    if (!subCategory || !Array.isArray(subCategory.items)) return [];
    if (subCategory.all_active) return subCategory.items.map(it => it.value);
    const values = [];
    for (const it of subCategory.items) {
      if (it.active) values.push(it.value);
    }
    return values;
  },

  // 状态处理条件构建
  buildStatusConditions: function (mainF) {
    const conditions = [];
    if (!mainF || !Array.isArray(mainF.category)) return conditions;
    // 全部状态被激活则无需添加条件
    if (mainF.category[0] && mainF.category[0].all_active) return conditions;

    const adoptCategory = mainF.category.find(c => c.name === '领养状态');
    const sterilCategory = mainF.category.find(c => c.name === '绝育状态');
    const otherCategory  = mainF.category.find(c => c.name === '其他');

    // 领养状态支持数值 in 与 null不存在，null算是脏数据了
    const adoptVals = this.selectStatusValues(adoptCategory);
    if (adoptVals.length) {
      const or = [];
      const numeric = adoptVals.filter(v => v !== null);
      if (numeric.length) or.push({ adopt: { $in: numeric } });
      if (adoptVals.includes(null)) or.push({ adopt: { $exists: false } });
      if (or.length === 1) conditions.push(or[0]);
      else if (or.length > 0) conditions.push({ $or: or });
    }

    // 绝育状态同时选中true/false忽略该条件
    const sterilVals = this.selectStatusValues(sterilCategory);
    if (sterilVals.length) {
      const hasT = sterilVals.includes(true);
      const hasF = sterilVals.includes(false);
      if (!(hasT && hasF)) {
        if (hasF) {
          conditions.push({ $or: [ { sterilized: false }, { sterilized: { $exists: false } } ] });
        } else if (hasT) {
          conditions.push({ sterilized: true });
        }
      }
    }

    // 其他，missing 与 to_star……
    const otherVals = this.selectStatusValues(otherCategory);
    if (otherVals.length) {
      const otherConds = [];
      for (const val of otherVals) {
        if (!val || !val.field) continue;
        if (val.field === 'missing') {
          if (val.condition === true) {
            otherConds.push({ missing: true });
          } else {
            otherConds.push({ $or: [ { missing: false }, { missing: { $exists: false } } ] });
          }
        } else if (val.field === 'to_star' && val.condition === true) {
          otherConds.push({ to_star: true });
        }
      }
      if (otherConds.length) conditions.push({ $or: otherConds });
    }

    return conditions;
  },
  
  fGet: async function() {
    const filters = this.data.filters;
    const conditions = [];
    
    // 处理选择的过滤器
    filters.forEach(mainF => {
      const key = mainF.key;
      // 状态过滤
      if (key === 'status') {
        const statusConds = this.buildStatusConditions(mainF);
        if (statusConds.length) conditions.push(...statusConds);
        return;
      }
      
      // 处理其他过滤器 (area, colour)
      if (mainF.category[0].all_active) return;

      // 校区：整校区选中按 campus 过滤（没有二级地址的校区也能筛），只选了部分区域时按「校区+区域」过滤
      if (mainF.cateKey) {
        const campusConds = [];
        mainF.category.slice(1).forEach(category => {
          if (category.all_active) {
            campusConds.push({ [mainF.cateKey]: category.name });
            return;
          }
          const areas = category.items.filter(item => item.active).map(item => item.name);
          if (areas.length) campusConds.push({ [mainF.cateKey]: category.name, [key]: { $in: areas } });
        });
        if (campusConds.length) conditions.push(campusConds.length > 1 ? { $or: campusConds } : campusConds[0]);
        return;
      }

      const selected = [];
      mainF.category.forEach(category => {
        category.items.forEach(item => {
          if (category.all_active || item.active) {
            let choice = item.name;
            if (item.value !== undefined) {
              choice = item.value;
            }
            if (item.value === null) {
              choice = { $exists: false };
            }
            
            selected.push(choice);
          }
        });
      });
      
      if (selected.length > 0) {
        let hasNull = selected.some(val => typeof val === 'object' && val !== null && val.$exists === false);
        let nonNullSelected = selected.filter(val => !(typeof val === 'object' && val !== null && val.$exists === false));
        
        let fieldCondition = [];
        if (nonNullSelected.length > 0) {
          fieldCondition.push({ [key]: { $in: nonNullSelected } });
        }
        if (hasNull) {
          fieldCondition.push({ [key]: { $exists: false } });
        }
        
        if (fieldCondition.length > 1) {
          conditions.push({ $or: fieldCondition });
        } else if (fieldCondition.length === 1) {
          conditions.push(fieldCondition[0]);
        }
      }
    });
    
    // 处理搜索词：只用已生效的，输入框里未确认的文字不参与查询（否则翻页会混进新关键词的结果）
    const search = regReplace(this.data.filters_search);
    if (search) {
      const searchTerms = search.trim().split(' ');
      const regexPattern = searchTerms.map(term => `.*${term}.*`).join('|');
      
      conditions.push({
        $or: [
          { name: { $regex: regexPattern } },
          { nickname: { $regex: regexPattern } }
        ]
      });
    }
    
    // 检查是否有用户定义的过滤条件
    const hasUserFilters = conditions.length > 0;
    // 筛选按钮角标：生效的筛选维度数（校区、花色、状态各算一个）。
    const filters_count = filters.filter(mainF => (
      mainF.key === 'status' ? this.buildStatusConditions(mainF).length > 0 : !mainF.category?.[0]?.all_active
    )).length;
    this.setData({ 
      filters_active: hasUserFilters,
      filters_count,
    });
    
    // 添加软删除过滤条件
    conditions.push({ deleted: { $ne: 1 } });
    // 单键条件直接拍平合并，尽量不产生 $and
    const merged = {};
    const rest = [];
    for (const cond of conditions) {
      const keys = Object.keys(cond);
      if (keys.length === 1 && !keys[0].startsWith('$') && !(keys[0] in merged)) {
        merged[keys[0]] = cond[keys[0]];
      } else {
        rest.push(cond);
      }
    }
    if (rest.length === 0) return merged;
    if (Object.keys(merged).length === 0 && rest.length === 1) return rest[0];
    return { $and: rest.concat([merged]) };
  },
  
  // 筛选面板的各种点选都保证至少有一项（「全部」也算），这里直接应用
  fConfirm: function() {
    const key = this.data.sort_pick || 'default';
    if (key !== this.data.sort_key) {
      const picked = this.data.sorts.find(s => s.key === key);
      this.setData({ sort_key: key, sort_name: picked ? picked.name : '推荐' });
    }
    this.reloadCats();
    this.fHide();
  },

  // ---------- 排序页签（在筛选卡片里，跟筛选一起点「完成」生效） ----------
  sPick: function (e) {
    this.setData({ sort_pick: e.currentTarget.dataset.key });
  },

  // 排序页签；打开卡片时停在上次用的页签
  sClickTab: function () {
    this.setData({ sort_tab: true }, () => this.fitFilterBody());
  },

  fReset: async function() {
    const filters = this.data.filters.map(mainF => ({
      ...mainF,
      category: mainF.category.map(category => ({
        ...category,
        all_active: category.name.includes('全部'),
        items: category.items.map(item => ({ ...item, active: false }))
      }))
    }));
    
    this.setData({ filters });
    await this.fConfirm();
  },
  
  // 搜索：输入框里的文字只有按键盘搜索键才生效。聚焦就在原地输入，没有单独的搜索模式
  fSearchFocus: function() {
    clearTimeout(this.jsData.searchBlurTimer); // 点叉号会短暂失焦再聚焦，不算结束输入
    this.jsData.searchEditing = true;
    if (this.data.filters_show) this.fCancel(); // 筛选卡片开着时去搜索，放弃筛选修改
  },

  // 收起键盘但没按搜索：输入框恢复成已生效的搜索词，避免「框里是一个词、列表是另一个结果」。
  // 稍等一下再判断：按搜索键时失焦可能先于 confirm 到达，点叉号也会短暂失焦
  fSearchBlur: function() {
    clearTimeout(this.jsData.searchBlurTimer);
    this.jsData.searchBlurTimer = setTimeout(() => {
      if (!this.jsData.searchEditing) return;
      this.jsData.searchEditing = false;
      this.setData({ filters_input: this.data.filters_search });
    }, 150);
  },

  fSearchInput: function(e) {
    this.setData({ filters_input: e.detail.value });
  },
  
  fSearch: function() {
    clearTimeout(this.jsData.searchBlurTimer);
    this.jsData.searchEditing = false;
    const value = (this.data.filters_input || '').trim();
    const changed = value !== this.data.filters_search;
    this.setData({ filters_input: value, filters_search: value });
    if (changed) this.reloadCats();
  },
  
  // 叉号：输入框已由 input 事件清空。正在输入时只是改输入，不加载；
  // 没在输入时叉号只会出现在已生效的搜索词上，这时清掉才重新加载
  fSearchClear: function() {
    if (this.jsData.searchEditing || !this.data.filters_search) return;
    this.setData({ filters_search: '' });
    this.reloadCats();
  },
  
  // 广告相关
  changeState(ad_id, show) {
    const ad_show = { ...this.data.ad_show, [ad_id]: show };
    this.setData({ ad_show });
  },

  adLoad(e) {
    this.changeState(e.currentTarget.dataset.ad_id, true);
  },
  
  adError(e) {
    this.changeState(e.currentTarget.dataset.ad_id, false);
  },
  
  // 全校预览只在首页初始化时读取，不随本地筛选反复查头像。
  async loadWaitingPreview() {
    try {
      const db = app.cloud.db.collection('cat');
      const { result: count } = await db.count(waitingQuery);
      if (!count) return;
      const fallback = `${count}只猫猫等待领养中～`;
      this.setData({ adopt_count: count, adoptLabel: fallback });
      const { result: cats } = await db.find(waitingQuery, {
        projection: { _id: 1, name: 1 }, sort: waitingSort, limit: 5
      });
      const names = cats.map(c => c.name);
      let label = fallback;
      if (names[0]) {
        if (count === 1) label = `${names[0]}正在等待领养～`;
        else if (count === 2 && names[1]) label = `${names.join('和')}正在等待领养～`;
        else if (count === 3) label = `${names[0]}等${fallback}`;
      }
      this.setData({ adoptCats: cats, adoptLabel: label.length <= 14 ? label : fallback });
      const photos = await getAvatar(cats.map(c => c._id));
      this.setData({ adoptCats: cats.map((cat, i) => toCatBrief(cat, photos[i])) });
    } catch (error) {
      console.warn('待领养预览加载失败', error);
    }
  },

  openWaiting() {
    wx.navigateTo({ url: '/pages/adoption/waiting/waiting' });
  },

  async showFilterTip() {
    this.setData({ show_filter_tip: true });
    await sleep(6000);
    this.setData({ show_filter_tip: false });
  },

  newUserTip() {
    const key = "newUserTip";
    const lastTime = wx.getStorageSync(key);
    if (lastTime && getDeltaHours(lastTime) < tipInterval) return;
    
    this.showFilterTip();
    wx.setStorageSync(key, new Date());
  },

  async loadNews() {
    if (!await checkCanShowNews()) return;
    
    const { result: newsList } = await app.cloud.db.collection('news').find({ 
      setNewsModal: true 
    }, { sort: { date: -1 } });
    
    if (newsList.length) newsList[0].sdate = formatShortDate(newsList[0].date);
    this.setData({ newsList });
    if (!newsList.length) return;
    
    let newsImage = "";
    if (newsList[0].coverPath) {
      newsImage = await signCosUrl(newsList[0].coverPath);
    } else if (newsList[0].photosPath?.length) {
      newsImage = await signCosUrl(newsList[0].photosPath[0]);
    }
    
    this.setData({ newsImage });

    // 关联猫猫（选填）
    await this.loadNewsCat(newsList[0]);

    if (!this.checkNewsVisited()) {
      this.newsModal.showNewsModal();
    }
  },

  // 弹窗里的关联猫猫：名字和头像
  async loadNewsCat(news) {
    const ids = catIdsOf(news);
    if (!ids.length) {
      return;
    }
    const briefs = await getCatBrief(ids);
    this.setData({ 'newsList[0].cats': ids.map(id => briefs[id]).filter(Boolean) });
  },

  // 点击弹窗内的关联猫：先关弹窗、记为已读；一只直接进主页，多只弹底部列表再选
  _catTapEvent() {
    const cats = (this.data.newsList[0] && this.data.newsList[0].cats) || [];
    this.newsModal.hideNewsModal();
    this.setNewsVisited();
    if (cats.length > 1) {
      this.setData({ newsCatSheet: true });
    } else if (cats.length === 1) {
      wx.navigateTo({
        url: `/pages/genealogy/detailCat/detailCat?cat_id=${cats[0]._id}`,
      });
    }
  },

  // 选了猫就去主页；没选就关掉列表时把公告弹窗放回来，免得这条公告就此看不到（它已记为已读）
  closeNewsCatSheet(e) {
    this.setData({ newsCatSheet: false });
    if (!(e && e.detail && e.detail.picked)) {
      this.newsModal.showNewsModal();
    }
  },

  _cancelEvent() {
    this.newsModal.hideNewsModal();
    this.setNewsVisited();
  },
  
  _confirmEvent() {
    this.newsModal.hideNewsModal();
    this.setNewsVisited();
    wx.navigateTo({
      url: `/pages/joy/detailNews/detailNews?news_id=${this.data.newsList[0]._id}`,
    });
  },
  
  checkNewsVisited() {
    const news_id = this.data.newsList[0]?._id;
    return news_id ? cache.getCacheItem(`visit-news-${news_id}`) : false;
  },
  
  setNewsVisited() {
    const news_id = this.data.newsList[0]?._id;
    if (news_id) {
      cache.setCacheItem(`visit-news-${news_id}`, true, cache.cacheTime.genealogyNews);
    }
  },

  setFCampusCache: function() {
    const fc = this.getFCampusStr();
    cache.setCacheItem("genealogy-fcampus", fc, cache.cacheTime.genealogyFCampus);
  },

  getFCampusCache: function() {
    return cache.getCacheItem("genealogy-fcampus");
  }
})
