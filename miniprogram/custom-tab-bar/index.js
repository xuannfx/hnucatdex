import { getGlobalSettings, getCurrentPath, setTabBarCollapsed } from "../utils/page";
import { getVisibleTabOrder, ALL_TABS } from "../utils/tabBar";
import tab from "./tab";

// 配置读取超过这个时间还没结果，先把默认底栏显示出来，避免首次打开长时间空白
const SHOW_TIMEOUT = 1500;

function getTabBarList() {
  var list = [];
  for (var key in tab) {
    list.push(tab[key]);
  }
  return list;
}

// 按 key 顺序排出 tab 列表
function listFromOrder(order) {
  var list = [];
  for (const key of order) {
    const item = tab[String(key).trim()];
    if (item) {
      list.push(item);
    }
  }
  return list;
}

// 上次算好的 tab 顺序（存在本地）。每个 tab 页都有自己的 tabBar 实例，
// 首次进入某个 tab 时新实例直接用它同步渲染，不必等云端设置回来再淡入，切 tab 就不会闪
function cachedList() {
  const order = wx.getStorageSync('tabBarOrder');
  if (Array.isArray(order) && order.length) {
    const list = listFromOrder(order);
    if (list.length) {
      return list;
    }
  }
  return null;
}

function sameList(a, b) {
  return a.length === b.length && a.every((x, i) => x.pagePath === b[i].pagePath);
}

function isTabPath(path) {
  for (var key in tab) {
    if (tab[key]["pagePath"] === path) {
      return true;
    }
  }
  return false;
}

const initialList = cachedList();

// 每个 tab 页各有一个 tabBar 实例，状态各存各的；切 tab 时新实例会直接以自己的状态出现，没有过渡。
// 这里记下「屏幕上最后的样子」，新实例先摆成这个样子，再动画过渡到本页该有的状态（见 enter）
const shared = { path: null, collapsed: false };

Component({
  data: {
    list: initialList || getTabBarList(),
    // 有缓存的顺序就直接显示；只有第一次打开小程序（还没算过顺序）才等设置回来再淡入
    showTabBar: !!initialList,
    activePath: null,
    collapsed: false, // 滚动时收小、只留图标，由页面通过 utils/page.js 的 tabBarOnScroll 控制
    activeIndex: -1,
    instant: false, // 为 true 时关掉过渡：切 tab 时先无动画摆成上一页的样子
  },
  observers: {
    'activePath, collapsed'(activePath, collapsed) {
      if (activePath) shared.path = activePath;
      shared.collapsed = collapsed;
    },
    // 选中底块的位置：当前项在第几格（不是 tab 页时为 -1，底块隐藏）
    'activePath, list'(activePath, list) {
      const activeIndex = (list || []).findIndex(item => item.pagePath === activePath);
      if (activeIndex !== this.data.activeIndex) this.setData({ activeIndex });
    },
  },
  lifetimes: {
    // 实例挂上时就标出当前页，不等页面 onShow 再改，避免图标从未选中闪到选中
    attached() {
      const list = cachedList();
      const path = getCurrentPath();
      const patch = {};
      if (list && !sameList(list, this.data.list)) {
        patch.list = list;
        patch.showTabBar = true;
      }
      if (Object.keys(patch).length) {
        this.setData(patch);
      }
      this.enter(path);
    },
  },
  pageLifetimes: {
    show() {
      this.enter(getCurrentPath());
    },
  },
  created() {
    if (!initialList) {
      this._showTimer = setTimeout(() => this.setData({ showTabBar: true }), SHOW_TIMEOUT);
    }
    this.init();
  },
  detached() {
    clearTimeout(this._showTimer);
  },
  methods: {
    async init() {
      try {
        const settings = await getGlobalSettings("tabBarCtrl");
        // 与页面守卫同一份可见 tab 判定；没有配置（Demo/离线）时返回 null，按全部 tab 显示
        const order = (settings && await getVisibleTabOrder(settings)) || ALL_TABS;
        // 存起来其他地方可以查看
        wx.setStorageSync('tabBarOrder', order);
        this.applyList(listFromOrder(order));
      } catch (e) {
        // 读取失败沿用上次算好的顺序，不改存储，免得把隐藏的 tab 露出来
        console.warn("初始化底栏失败:", e);
        this.applyList(cachedList() || getTabBarList());
      }
    },

    // 和当前显示的一样就不重绘
    applyList(list) {
      clearTimeout(this._showTimer);
      this.setData({
        ...(sameList(list, this.data.list) ? {} : { list }),
        showTabBar: true,
      });
    },

    // 本页显示时调用（实例挂上、回到本页、页面 onShow 里的 showTab 都会调，重复调用无害）：
    // 先无动画摆成屏幕上最后的样子（上一页的选中项和收放），下一帧再过渡到本页：选中本页、展开
    enter(path) {
      if (!path || !isTabPath(path) || this._entering) return;
      const page = getCurrentPages().pop();
      // 切过来一律展开，本页的滚动收起从头计
      if (page) page._tabCollapse = { last: Infinity, collapsed: false };
      const from = { activePath: shared.path || path, collapsed: shared.collapsed };
      if (from.activePath === path && !from.collapsed) {
        if (this.data.activePath !== path || this.data.collapsed) this.setData({ activePath: path, collapsed: false });
        return;
      }
      this._entering = true;
      this.setData({ instant: true, ...from }, () => {
        setTimeout(() => {
          this._entering = false;
          this.setData({ instant: false, activePath: path, collapsed: false });
        }, 16);
      });
    },

    async switchTab(e) {
      const {path} = e.currentTarget.dataset;
      if (path == this.data.activePath) {
        // 收起时点当前项，展开回原样
        if (this.data.collapsed) {
          setTabBarCollapsed(getCurrentPages().pop(), false);
        }
        return;
      }

      const url = `/${path}`;
      wx.switchTab({url});
    },
  }
})
