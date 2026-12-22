import { getCacheItem, setCacheItem, cacheTime } from "./cache";

function _getSettingCacheKey(setting_id) {
  return `setting-${setting_id}-cache`;
}

// 同一份设置的并发读取共用一次请求，避免首次打开（缓存为空）时各处重复走网络
const pendingSettings = {};
// 网络抖动时内部重试一次，避免首次打开偶发请求失败就走到各页面的错误提示
const SETTING_RETRY_DELAY = 500;

function requestSetting(_id, cacheKey) {
  const attempt = left => getApp().cloud.db.collection('setting').findOne({ _id: _id })
    .then(({ result }) => {
      setCacheItem(cacheKey, result, cacheTime.pageSetting);
      return result;
    })
    .catch(err => {
      if (left <= 1) throw err;
      console.warn(`读取设置 ${_id} 失败，稍后重试:`, (err && err.message) || err);
      return new Promise(resolve => setTimeout(resolve, SETTING_RETRY_DELAY)).then(() => attempt(left - 1));
    });
  return attempt(2);
}

async function _getSetting(_id, options) {
  const cacheKey = _getSettingCacheKey(_id);
  var nocache = false
  if (options && options.nocache) {
    nocache = true;
  }

  var cacheItem = getCacheItem(cacheKey, { nocache: nocache });
  if (cacheItem !== undefined) {
    return cacheItem;
  }

  if (!pendingSettings[_id]) {
    pendingSettings[_id] = requestSetting(_id, cacheKey).finally(() => {
      delete pendingSettings[_id];
    });
  }
  return pendingSettings[_id];
}

// 加载校区区域过滤器
async function loadFilter(options) {
  return await _getSetting('filter', options);
}

// 获取全局的设置
async function getGlobalSettings(key, options) {
  var res = await _getSetting('pages', options);
  if (!res) {
    return undefined;
  }

  if (key == null) {
    return res;
  }
  return res[key];
}

// 热度 = 浏览量 + 照片数 × 这个权重。配置在「图鉴列表」那组设置里，所有显示、排序热度的地方都从这里取，
// 免得数字对不上。没配置或读取失败时用 10
async function getPhotoPopWeight() {
  const settings = await getGlobalSettings('genealogy').catch(() => undefined);
  return Number(settings && settings.photoPopWeight) || 10;
}

// 获取当前页面路径
function getCurrentPath() {
  const pages = getCurrentPages();
  const currentPage = pages[pages.length - 1];
  return currentPage?.route;
}

// 仅由各 tab 页的 onShow 调用，区分切换标签和当前页恢复显示。
let lastTabPath;
function showTab(page) {
  const path = page.route;
  const switched = lastTabPath !== path;
  lastTabPath = path;
  page.getTabBar?.()?.enter(path);
  return switched;
}

// 滚动收起 tabBar：往下滑整条收小、只留图标，往上滑或回到顶部附近展开。
// 页面在滚动事件里调 tabBarOnScroll(this, scrollTop)；只在收起 / 展开切换时才 setData。
const TAB_COLLAPSE_START = 80; // 离顶部不到这么远（px）时始终展开
const TAB_COLLAPSE_DELTA = 8;  // 同一方向累计滑过这么多（px）才算换方向，过滤手指抖动

function tabCollapseState(page) {
  if (!page._tabCollapse) {
    page._tabCollapse = { last: 0, collapsed: false };
  }
  return page._tabCollapse;
}

function tabBarOnScroll(page, scrollTop) {
  const s = tabCollapseState(page);
  if (scrollTop < TAB_COLLAPSE_START) {
    s.last = scrollTop;
    setTabBarCollapsed(page, false);
    return;
  }
  if (s.last === Infinity) {
    s.last = scrollTop;
    return;
  }
  const dy = scrollTop - s.last;
  if (Math.abs(dy) < TAB_COLLAPSE_DELTA) {
    return;
  }
  s.last = scrollTop;
  setTabBarCollapsed(page, dy > 0);
}

// tab 页导航栏：内容滚过 threshold（px）后变磨砂底。只在状态翻转时 setData
function navTitleOnScroll(page, scrollTop, threshold = 4) {
  const scrolled = scrollTop > threshold;
  if (scrolled !== !!page.data.navScrolled) page.setData({ navScrolled: scrolled });
}

function setTabBarCollapsed(page, collapsed) {
  const s = tabCollapseState(page);
  if (s.collapsed === collapsed) {
    return;
  }
  s.collapsed = collapsed;
  const tabBar = typeof page.getTabBar === 'function' && page.getTabBar();
  if (tabBar) {
    tabBar.setData({ collapsed });
  }
}

// 跳转到设置页，并发起提示
function toSettings(tip) {
  const curPath = getCurrentPath();
  const url = "pages/manage/pageSettings/pageSettings";
  if (curPath == url) {
    return;
  }
  wx.navigateTo({
    url: `/${url}?tip=${encodeURIComponent(tip)}`,
  })
}
// tab 改名后，云端 tabBarCtrl 里存的还是旧 key，读出来时统一翻成新 key，
// 免得线上配置和本地缓存都要手工改一遍。
const LEGACY_TAB_KEY = {
  news: "joy",
};

function normalizeTabOrder(value) {
  if (value == undefined) {
    return "";
  }
  return String(value)
    .split(",")
    .map(key => LEGACY_TAB_KEY[key.trim()] || key.trim())
    .join(",");
}

module.exports = {
  loadFilter,
  getGlobalSettings,
  getPhotoPopWeight,
  showTab,
  tabBarOnScroll,
  setTabBarCollapsed,
  navTitleOnScroll,
  getCurrentPath,
  toSettings,
  normalizeTabOrder,
}
