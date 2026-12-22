const theme = require("../../utils/theme");
import { loadFilter } from "../../utils/page";
import config from "../../config";
import { isDemoMode, getDemoMapData } from "../../utils/demo";
import { checkCanUseMap } from "../../utils/user";
import { getAvatar } from "../../utils/cat";
import { signCosUrl } from "../../utils/common";
import { catInitial } from "../../utils/avatar";
import { clusterPoints, splitScale, distance } from "./cluster";
import { MarkerPainter } from "./markerPainter";

const app = getApp();

const ALL_TAB = '全部';
const DEFAULT_SCALE = 15;
// 校区没配缩放级别时用
const CAMPUS_SCALE = 16;
// 底部卡片一次最多放几只（按离选中那只的远近取）
const MAX_CARDS = 12;
// 离校区中心超过这么远，就不再算停在这个校区（米）
const CAMPUS_RANGE = 2000;
// 同时加载几张头像
const PHOTO_CONCURRENCY = 6;
// 轨迹回放：每个点停留、大头针移动的时长（毫秒）
const ROUTE_STEP = 1600;
const ROUTE_MOVE = 450;

const samePlace = (a, b) => distance(a, b) < 2;

function parseDate(value) {
  const d = new Date(String(value || '').replace(/-/g, '/').slice(0, 10));
  return isNaN(d.getTime()) ? null : d;
}

function dayText(value) {
  const d = parseDate(value);
  if (!d) return '';
  const today = new Date();
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - d) / 86400000);
  if (days <= 0) return '今天';
  if (days === 1) return '昨天';
  if (days < 14) return `${days} 天前`;
  return dateText(value);
}

function dateText(value) {
  const d = parseDate(value);
  if (!d) return '日期未知';
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}年${md}`;
}

// 性格、习惯可能是字符串也可能是数组
const joinText = (...values) => values.map(v => Array.isArray(v) ? v.join('，') : v).filter(Boolean).join('，');

// 地图选点带出来的名称常有「湖南大学(财院校区)」这样的前缀，标签上只留后面的楼名
const hauntName = name => String(name || '').replace(/^.*[)）]\s*(?=\S)/, '') || '常出没';

Page({
  data: {
    headerH: 0,
    latitude: config.map_center.latitude,
    longitude: config.map_center.longitude,
    scale: DEFAULT_SCALE,
    showLocation: false,
    polyline: [],
    status: 'loading',   // loading | ready | empty | error
    demoMode: false,
    tabs: [],            // 全部 + 有坐标的校区
    activeTab: -1,       // 地图移到校区以外时为 -1
    catCount: 0,
    mode: 'browse',      // browse | cats（底部猫卡片）| route（轨迹）
    cards: [],
    cardIndex: 0,
    stacked: false,      // 卡片里是同一地点、散不开的几只
    route: null,         // { name, points, first, last }
    routeIndex: 0,
    playing: false,
    routeGuard: false,   // 接住返回手势和安卓返回键，先退出轨迹
  },

  onLoad(options = {}) {
    this.cats = [];
    this.photos = {};        // 猫 id -> 头像地址
    this.campuses = [];      // [{ name, latitude, longitude, scale }]
    this.mapScale = DEFAULT_SCALE;
    this.markerIds = {};     // 标记内容 -> 数字 id，内容一样 id 就一样
    this.shownMarkers = new Set(); // 地图上现有标记的 id
    this.markerTargets = {}; // 数字 id -> { cat } / { group } / { step }
    this.selected = null;
    this.renderToken = 0;
    this.mapCtx = wx.createMapContext('campusMap', this);
    this.start(options);
  },

  async start(options) {
    if (!await checkCanUseMap()) {
      this.askAccess();
      return;
    }
    this.allowed = true;
    this.setData({ demoMode: isDemoMode() });
    this.showLocationIfGranted();
    // 猫的数据和校区坐标一起取；有指定校区就先停过去，不用等猫
    const cats = this.loadCats();
    await this.loadCampuses();
    const campus = options.campus ? decodeURIComponent(options.campus) : '';
    const hasCampus = this.focusCampus(campus);
    await cats;
    if (!hasCampus && !this.userMoved) this.focusBusiestCampus();
  },

  askAccess() {
    wx.showModal({
      title: '权限提示',
      content: '请向管理员申请喵地图权限',
      confirmText: '去申请',
      cancelText: '返回',
      success(res) {
        if (res.confirm) {
          wx.navigateTo({ url: '/pages/genealogy/applyMapAccess/applyMapAccess' });
        } else if (getCurrentPages().length > 1) {
          wx.navigateBack({ delta: 1 });
        } else {
          // 从分享或深链直达时没有上一页，退回图鉴
          wx.switchTab({ url: '/pages/genealogy/genealogy' });
        }
      }
    });
  },

  onShow() {
    // 从详情页等回来时刷新；轨迹回放中不动
    if (this.loaded && this.data.mode !== 'route') this.loadCats();
  },

  onHide() {
    this.pauseRoute();
  },

  onUnload() {
    this.unloaded = true;
    clearTimeout(this.regionTimer);
    clearTimeout(this.routeTimer);
    clearTimeout(this.moveTimer);
  },

  onShareAppMessage() {
    return {
      title: `来看看校园里的猫猫都在哪里~ - ${config.text.app_name}`,
      path: '/pages/map/map'
    };
  },

  onNavMetrics(e) {
    this.setData({ headerH: e.detail.headerH });
  },

  /* ── 数据 ── */

  async loadCampuses() {
    try {
      const filter = await loadFilter({ nocache: true });
      const centers = (filter && filter.campusCenters) || {};
      this.campuses = Object.keys(centers)
        .map(name => ({ name, ...centers[name] }))
        .filter(c => c.latitude != null && c.longitude != null);
    } catch (e) {
      console.warn('加载校区坐标失败:', e);
    }
    this.setData({ tabs: this.campuses.length ? [ALL_TAB, ...this.campuses.map(c => c.name)] : [] });
  },

  async fetchCats() {
    if (isDemoMode()) {
      const { allPhotos, catMap } = getDemoMapData();
      const seen = {};
      // allPhotos 已按时间倒序，每只猫取第一条
      return allPhotos.filter(p => catMap[p.cat_id] && !seen[p.cat_id] && (seen[p.cat_id] = true))
        .map(p => ({ ...catMap[p.cat_id], ...p, location_time: p.shooting_date }));
    }
    const { result } = await app.cloud.function.invoke('unionOp', { unionAction: 'getCatLocations' });
    if (!result || !result.success) throw new Error((result && result.errMsg) || '加载失败');
    return result.data || [];
  },

  async loadCats() {
    try {
      const list = await this.fetchCats();
      if (this.unloaded) return;
      this.cats = list
        .filter(c => c.cat_id && c.latitude != null && c.longitude != null)
        .map(c => ({ ...c, latitude: Number(c.latitude), longitude: Number(c.longitude) }));
      this.loaded = true;
      this.setData({ status: this.cats.length ? 'ready' : 'empty' });
      this.updateCount();
      await this.renderMarkers();
      this.loadPhotos();
    } catch (err) {
      console.error('加载地图数据失败:', err);
      // 刷新失败时保留已经显示的猫
      if (!this.loaded) this.setData({ status: 'error' });
    }
  },

  retry() {
    this.setData({ status: 'loading' });
    this.loadCats().then(() => {
      if (this.loaded && !this.userMoved && this.data.activeTab < 0) this.focusBusiestCampus();
    });
  },

  // 先用名字字头显示，照片到了再分批换上
  async loadPhotos() {
    const painter = await this.getPainter();
    if (!painter) return;
    const ids = this.cats.map(c => c.cat_id);
    try {
      const avatars = isDemoMode() ? [] : await getAvatar(ids);
      this.cats.forEach((cat, i) => {
        const photo = cat.avatar || avatars[i] || cat;
        const url = photo.photo_compressed || photo.photo_id;
        if (url) this.photos[cat.cat_id] = url;
      });
    } catch (e) {
      console.warn('加载头像失败:', e);
    }
    this.fillCardPhotos();

    const waiting = ids.filter(id => this.photos[id] && !painter.images[id]);
    if (!waiting.length) return;
    let lastRender = Date.now();
    const worker = async () => {
      while (waiting.length && !this.unloaded) {
        const id = waiting.shift();
        const url = await signCosUrl(this.photos[id]).catch(() => '');
        if (url) await painter.loadImage(id, url);
        if (Date.now() - lastRender > 900) {
          lastRender = Date.now();
          this.renderMarkers();
        }
      }
    };
    await Promise.all(Array.from({ length: PHOTO_CONCURRENCY }, worker));
    this.renderMarkers();
  },

  // 卡片先于照片打开时，把照片补上
  fillCardPhotos() {
    const patch = {};
    this.data.cards.forEach((card, i) => {
      const url = this.photos[card.cat_id];
      if (url && !card.photo) patch[`cards[${i}].photo`] = url;
    });
    if (Object.keys(patch).length) this.setData(patch);
  },

  updateCount() {
    const tab = this.data.tabs[this.data.activeTab];
    const catCount = tab && tab !== ALL_TAB ? this.cats.filter(c => c.campus === tab).length : this.cats.length;
    if (catCount !== this.data.catCount) this.setData({ catCount });
  },

  /* ── 标记 ── */

  getPainter() {
    if (!this.painterPromise) {
      this.painterPromise = new Promise((resolve) => {
        wx.createSelectorQuery().select('#markerCanvas').fields({ node: true }).exec((res) => {
          const canvas = res && res[0] && res[0].node;
          if (!canvas) this.painterPromise = null;
          resolve(canvas ? new MarkerPainter(canvas) : null);
        });
      });
    }
    return this.painterPromise;
  },

  // 标记的图、位置都算进 id：没变的标记不动，变了的当作新标记
  makeMarker(target, icon, { latitude, longitude }, zIndex, extra = {}) {
    if (!icon) return null;
    const key = [icon.iconPath, latitude, longitude, target.step].join('|');
    if (!this.markerIds[key]) this.markerIds[key] = Object.keys(this.markerIds).length + 1;
    const id = this.markerIds[key];
    this.markerTargets[id] = target;
    return { id, latitude, longitude, zIndex, ...icon, ...extra };
  },

  async renderMarkers() {
    const token = ++this.renderToken;
    const painter = await this.getPainter();
    if (!painter || this.unloaded || token !== this.renderToken) return;
    const markers = (this.data.mode === 'route'
      ? await this.routeMarkers(painter)
      : await this.catMarkers(painter)).filter(Boolean);
    // 画的过程中又有新的一轮，丢掉这次
    if (this.unloaded || token !== this.renderToken) return;
    this.applyMarkers(markers);
  },

  // 只增删有变化的标记。整批 setData 会让地图重建所有标记，换一只猫就全闪一下。
  // 先加新的，稍后再删旧的，中间不留空档
  applyMarkers(markers) {
    const added = markers.filter(m => !this.shownMarkers.has(m.id));
    const next = new Set(markers.map(m => m.id));
    const removed = [...this.shownMarkers].filter(id => !next.has(id));
    this.shownMarkers = next;
    const removeOld = () => setTimeout(() => {
      // 等待期间又被用上的不删
      const markerIds = removed.filter(id => !this.shownMarkers.has(id));
      if (markerIds.length && !this.unloaded) this.mapCtx.removeMarkers({ markerIds });
    }, 60);
    if (added.length) this.mapCtx.addMarkers({ markers: added, clear: false, complete: removeOld });
    else if (removed.length) removeOld();
  },

  async catMarkers(painter) {
    const { selected } = this;
    // 选中的单独画成大头针；同一地点的其它几只都在卡片里，不再叠在大头针下面
    const hidden = this.data.stacked ? this.data.cards.map(c => c.cat_id) : [];
    if (selected) hidden.push(selected.cat_id);

    // 分组始终按全部猫来算，换选中的猫时其它组不会跟着重新组合
    const jobs = clusterPoints(this.cats, this.mapScale).map(async (group) => {
      const members = group.members.filter(c => !hidden.includes(c.cat_id));
      if (!members.length) return null;
      if (members.length === 1) {
        return this.makeMarker({ cat: members[0] }, await painter.cat(members[0]), members[0], 1);
      }
      // 有照片的、最近出现的排前面
      const front = members.sort((a, b) =>
        (painter.images[b.cat_id] ? 1 : 0) - (painter.images[a.cat_id] ? 1 : 0)
        || String(b.location_time).localeCompare(String(a.location_time)));
      return this.makeMarker({ group: front }, await painter.group(front, front.length), group, 2);
    });

    if (selected) {
      (selected.haunts || []).forEach((h) => {
        if (h.latitude == null || h.longitude == null || samePlace(h, selected)) return;
        jobs.push(painter.haunt(hauntName(h.name)).then(icon => this.makeMarker({ cat: selected }, icon, h, 3)));
      });
      jobs.push(painter.pin(selected).then(icon => this.makeMarker({ cat: selected }, icon, selected, 9)));
    }
    return Promise.all(jobs);
  },

  onMarkerTap(e) {
    this.lastMarkerTap = Date.now();
    const target = this.markerTargets[e.detail.markerId];
    if (!target) return;
    if (this.data.mode === 'route') {
      if (target.step != null) this.jumpRoute(target.step);
      return;
    }
    if (target.cat) {
      this.openCards(this.nearbyCats(target.cat), target.cat);
      return;
    }
    const { group } = target;
    const scale = splitScale(group, this.mapScale);
    if (scale == null) {
      this.openCards(group, group[0], true);
      return;
    }
    this.closeCards();
    const lats = group.map(c => c.latitude), lngs = group.map(c => c.longitude);
    this.moveTo({
      latitude: (Math.min(...lats) + Math.max(...lats)) / 2,
      longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    }, Math.max(scale, this.mapScale + 1));
  },

  onMapTap() {
    // 部分机型点标记也会触发地图点击
    if (Date.now() - (this.lastMarkerTap || 0) < 350) return;
    if (this.data.mode === 'cats') this.closeCards();
  },

  /* ── 地图移动 ── */

  // 不改缩放时交给地图平滑移动（开发者工具不支持，会走 fail 直接跳过去）；要改缩放才走 setData
  moveTo(point, scale) {
    if (scale == null) {
      this.mapCtx.moveToLocation({
        latitude: point.latitude,
        longitude: point.longitude,
        fail: () => this.setData(this.nudged(point)),
      });
      return;
    }
    const center = this.nudged(point);
    this.mapScale = Math.min(20, scale + (this.nudge ? 0 : 0.001));
    this.setData({ ...center, scale: this.mapScale });
    this.renderMarkers();
  },

  // 用户拖动后 data 里还是旧值，再设成同一个值地图不会动，所以每次加一点肉眼看不出的偏差
  nudged({ latitude, longitude }) {
    this.nudge = !this.nudge;
    const offset = this.nudge ? 1e-7 : 0;
    return { latitude: latitude + offset, longitude: longitude + offset };
  },

  // top、bottom：导航栏以下、屏幕底部以上再让出多少
  showAllIn(points, top, bottom) {
    this.mapCtx.includePoints({
      points: points.map(p => ({ latitude: p.latitude, longitude: p.longitude })),
      padding: [this.data.headerH + top, 50, bottom, 50],
    });
  },

  onRegionChange(e) {
    if (e.causedBy === 'drag' || e.causedBy === 'scale' || e.causedBy === 'gesture'
      || (e.detail && ['drag', 'scale', 'gesture'].includes(e.detail.causedBy))) this.userMoved = true;
    // 双指缩放有时只有 begin 没有 end，事件里的 scale 也可能是旧值：等停下来再主动问地图
    clearTimeout(this.regionTimer);
    this.regionTimer = setTimeout(() => this.syncRegion(), 200);
  },

  syncRegion() {
    this.mapCtx.getScale({
      success: ({ scale }) => {
        if (scale == null || this.unloaded) return;
        const changed = Math.abs(scale - this.mapScale) > 0.05;
        this.mapScale = scale;
        if (!changed) return;
        if (this.data.mode !== 'route') this.renderMarkers();
        // 可能正读在缩放动画中途，过一会再读，直到不再变化
        clearTimeout(this.regionTimer);
        this.regionTimer = setTimeout(() => this.syncRegion(), 300);
      }
    });
    this.mapCtx.getCenterLocation({ success: center => this.syncTab(center) });
  },

  // 拖到别的校区时，顶部跟着换；离哪个都远就都不选
  syncTab(center) {
    const { tabs, activeTab, mode } = this.data;
    if (mode === 'route' || !this.userMoved || !tabs.length || this.unloaded) return;
    if (activeTab === 0 && this.mapScale < 14) return;
    const current = this.campuses[activeTab - 1];
    if (current && distance(center, current) < CAMPUS_RANGE) return;
    const near = this.campuses
      .map((c, i) => ({ i, d: distance(center, c) }))
      .filter(c => c.d < CAMPUS_RANGE)
      .sort((a, b) => a.d - b.d)[0];
    this.setTab(near && this.mapScale >= 14 ? near.i + 1 : -1);
  },

  setTab(index) {
    if (index !== this.data.activeTab) this.setData({ activeTab: index });
    this.updateCount();
  },

  tapTab(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.closeCards();
    if (index === 0) {
      this.userMoved = false;
      this.setTab(0);
      if (this.cats.length) this.showAllIn(this.cats, 50, 110);
      return;
    }
    this.focusCampus(this.data.tabs[index]);
  },

  focusCampus(name) {
    const i = this.campuses.findIndex(c => c.name === name);
    if (i < 0) return false;
    this.userMoved = false;
    this.setTab(i + 1);
    this.moveTo(this.campuses[i], this.campuses[i].scale || CAMPUS_SCALE);
    return true;
  },

  focusBusiestCampus() {
    const count = name => this.cats.filter(c => c.campus === name).length;
    const busiest = this.campuses.slice().sort((a, b) => count(b.name) - count(a.name))[0];
    if (busiest) this.focusCampus(busiest.name);
  },

  /* ── 我的位置 ── */

  // 以前同意过才直接显示自己的位置，没同意过不主动弹授权
  showLocationIfGranted() {
    wx.getSetting({
      success: ({ authSetting }) => {
        if (authSetting['scope.userLocation']) this.setData({ showLocation: true });
      }
    });
  },

  // 打开 show-location 时地图会自己申请精确位置权限，这里等用户选完再移到蓝点。
  // 不用 wx.authorize（没有声明 getLocation，调用后不回调），也不用模糊定位（有公里级偏差，和蓝点对不上）
  async locate() {
    if (this.locating) return;
    this.locating = true;
    try {
      this.setData({ showLocation: true });
      if (!await this.waitLocationGrant()) throw new Error('没有位置权限');
      this.closeCards();
      this.userMoved = true;
      await new Promise((resolve, reject) => this.mapCtx.moveToLocation({ success: resolve, fail: reject }));
    } catch (e) {
      console.warn('定位失败:', e);
      this.setData({ showLocation: false });
      this.explainLocateFail();
    } finally {
      this.locating = false;
    }
  },

  // 最多等 30 秒；选了拒绝、超时或离开页面都算没拿到
  async waitLocationGrant() {
    for (let i = 0; i < 60 && !this.unloaded; i++) {
      const { authSetting = {} } = await new Promise(resolve => wx.getSetting({ success: resolve, fail: () => resolve({}) }));
      if (authSetting['scope.userLocation'] != null) return authSetting['scope.userLocation'];
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return false;
  },

  explainLocateFail() {
    wx.getSetting({
      success: ({ authSetting }) => {
        if (authSetting['scope.userLocation'] !== false) {
          if (!this.unloaded) wx.showToast({ title: '暂时获取不到位置', icon: 'none' });
          return;
        }
        wx.showModal({
          title: '没有位置权限',
          content: '可以在设置里打开位置权限',
          confirmText: '去设置',
          success: res => res.confirm && wx.openSetting(),
        });
      }
    });
  },

  /* ── 底部猫卡片 ── */

  nearbyCats(cat) {
    return this.cats
      .map(c => ({ c, d: distance(c, cat) }))
      .filter(({ d }) => d < CAMPUS_RANGE)
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_CARDS)
      .map(({ c }) => c);
  },

  openCards(cats, current, stacked = false) {
    this.selected = current;
    this.setData({
      mode: 'cats',
      stacked,
      cardIndex: Math.max(0, cats.findIndex(c => c.cat_id === current.cat_id)),
      cards: cats.map(c => ({
        cat_id: c.cat_id,
        name: c.name || '未命名',
        initial: catInitial(c.name),
        gender: c.gender,
        photo: this.photos[c.cat_id] || '',
        place: [c.campus, c.area].filter(Boolean).join(' · '),
        seen: c.location_time ? `${dayText(c.location_time)}出现` : '',
        desc: joinText(c.characteristics, c.habit),
        hasRoute: c.trajectory_count >= 2,
      })),
    });
    this.moveTo(current);
    this.renderMarkers();
  },

  closeCards() {
    if (this.data.mode !== 'cats') return;
    this.selected = null;
    // 卡片内容留到收起动画走完，下次打开时再换
    this.setData({ mode: 'browse', stacked: false });
    this.renderMarkers();
  },

  onCardChange(e) {
    const { current, source } = e.detail;
    if (source !== 'touch') return;
    const card = this.data.cards[current];
    const cat = card && this.cats.find(c => c.cat_id === card.cat_id);
    if (!cat) return;
    this.selected = cat;
    this.setData({ cardIndex: current });
    this.moveTo(cat);
    this.renderMarkers();
  },

  previewPhoto(e) {
    const { url } = e.currentTarget.dataset;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  goToDetail(e) {
    wx.navigateTo({ url: `/pages/genealogy/detailCat/detailCat?cat_id=${e.currentTarget.dataset.id}` });
  },

  // 卡片往下滑
  onSheetDismiss() {
    if (this.data.mode === 'route') this.closeRoute();
    else this.closeCards();
  },

  /* ── 轨迹回放 ── */

  async openRoute(e) {
    const { id } = e.currentTarget.dataset;
    const cat = this.cats.find(c => c.cat_id === id);
    if (!cat || this.openingRoute) return;
    this.openingRoute = true;
    wx.showLoading({ title: '加载中', mask: true });
    let points = [];
    let failed = false;
    try {
      const { result } = await app.cloud.function.invoke('unionOp', { unionAction: 'getCatTrajectory', cat_id: id });
      if (!result || !result.success) throw new Error((result && result.errMsg) || '加载失败');
      points = await Promise.all((result.data || []).map(async p => ({
        latitude: Number(p.latitude),
        longitude: Number(p.longitude),
        date: dateText(p.location_time),
        photo: await signCosUrl(p.photo_compressed || p.photo_id || '').catch(() => ''),
        photographer: p.photographer || '',
      })));
    } catch (err) {
      console.error('加载轨迹失败:', err);
      failed = true;
    }
    wx.hideLoading();
    this.openingRoute = false;
    if (this.unloaded) return;
    if (failed || points.length < 2) {
      wx.showToast({ title: failed ? '轨迹加载失败，请重试' : '轨迹点还不够', icon: 'none' });
      return;
    }

    this.routeCat = cat;
    this.scaleBeforeRoute = this.mapScale;
    this.pinPoint = points[0];
    this.pinTarget = points[0];
    this.setData({
      mode: 'route',
      route: {
        name: cat.name || '猫猫',
        points,
        first: points[0].date,
        last: points[points.length - 1].date,
      },
      routeIndex: 0,
      polyline: this.routeLines(points, 0),
    }, () => this.setData({ routeGuard: true }));
    this.renderMarkers();
    // 都在同一地点时框不出范围，直接停在那里；否则框住全程，顶上多留一个大头针的高度
    if (points.every(p => samePlace(p, points[0]))) this.moveTo(points[0], 17);
    else this.showAllIn(points, 100, 260);
    this.playRoute();
  },

  routeLines(points, index) {
    const line = list => list.map(({ latitude, longitude }) => ({ latitude, longitude }));
    const lines = [];
    if (index < points.length - 1) {
      lines.push({ points: line(points.slice(index)), color: theme.map.routeRest, width: 3, dottedLine: true });
    }
    if (index > 0) {
      lines.push({
        points: line(points.slice(0, index + 1)),
        color: theme.ink,
        width: 5,
        borderColor: theme.map.markerRing,
        borderWidth: 2,
      });
    }
    return lines;
  },

  async routeMarkers(painter) {
    const { route: { points }, routeIndex } = this.data;
    // 同一地点只画一个圆点
    const places = [];
    points.forEach((p, step) => {
      const place = places.find(q => samePlace(q, p));
      if (!place) places.push({ latitude: p.latitude, longitude: p.longitude, step });
    });
    const markers = await Promise.all(places.map(async ({ step, latitude, longitude }) => {
      const icon = await painter.dot(step <= routeIndex);
      return this.makeMarker({ step }, icon, { latitude, longitude }, 1);
    }));
    const pin = this.makeMarker({}, await painter.pin(this.routeCat), this.pinPoint, 9);
    this.routePinId = pin && pin.id;
    return [...markers, pin];
  },

  // 卡片立刻换到这一天，大头针移过去之后线再变成走过的样子
  goRoute(index) {
    const { points } = this.data.route;
    const to = points[index];
    if (!to) return;
    // 和大头针正要去的地方比：还没移到就拖回原处时，也要让它移回来
    const moved = !samePlace(this.pinTarget, to);
    this.pinTarget = to;
    this.setData({ routeIndex: index });
    clearTimeout(this.moveTimer);
    if (moved) {
      this.mapCtx.translateMarker({
        markerId: this.routePinId,
        destination: { latitude: to.latitude, longitude: to.longitude },
        autoRotate: false,
        duration: ROUTE_MOVE,
        fail: err => console.warn('移动标记失败:', err),
      });
    }
    this.moveTimer = setTimeout(() => {
      if (this.data.mode !== 'route') return;
      this.pinPoint = to;
      this.setData({ polyline: this.routeLines(points, index) });
      this.renderMarkers();
    }, moved ? ROUTE_MOVE + 30 : 0);
  },

  playRoute() {
    const { route, routeIndex } = this.data;
    this.setData({ playing: true });
    if (routeIndex >= route.points.length - 1) this.goRoute(0);
    this.queueNextStep();
  },

  queueNextStep() {
    clearTimeout(this.routeTimer);
    this.routeTimer = setTimeout(() => {
      if (!this.data.playing) return;
      const next = this.data.routeIndex + 1;
      this.goRoute(next);
      if (next >= this.data.route.points.length - 1) this.setData({ playing: false });
      else this.queueNextStep();
    }, ROUTE_STEP);
  },

  pauseRoute() {
    clearTimeout(this.routeTimer);
    if (this.data.playing) this.setData({ playing: false });
  },

  togglePlay() {
    if (this.data.playing) this.pauseRoute();
    else this.playRoute();
  },

  jumpRoute(index) {
    this.pauseRoute();
    if (index !== this.data.routeIndex) this.goRoute(index);
  },

  onRouteSlide(e) {
    this.jumpRoute(e.detail.value);
  },

  // 退出轨迹，回到刚才那只猫的卡片
  closeRoute() {
    if (this.data.mode !== 'route') return;
    this.pauseRoute();
    clearTimeout(this.moveTimer);
    this.setData({ mode: 'cats', polyline: [], routeGuard: false });
    this.moveTo(this.selected || this.routeCat, this.scaleBeforeRoute);
  },
});
