import { getGlobalSettings, getCurrentPath, setTabBarCollapsed, normalizeTabOrder } from "../utils/page";
import { sleep } from "../utils/utils";
import { checkCanFullTabBar, checkCanJoy } from "../utils/user";
import tab from "./tab";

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

Component({
  data: {
    list: initialList || getTabBarList(),
    // 有缓存的顺序就直接显示；只有第一次打开小程序（还没算过顺序）才等设置回来再淡入
    showTabBar: !!initialList,
    activePath: null,
    collapsed: false, // 滚动时收成小胶囊，由页面通过 utils/page.js 的 tabBarOnScroll 控制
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
      if (path && isTabPath(path)) {
        patch.activePath = path;
      }
      if (Object.keys(patch).length) {
        this.setData(patch);
      }
    },
  },
  pageLifetimes: {
    show() {
      const path = getCurrentPath();
      if (path && path !== this.data.activePath && isTabPath(path)) {
        this.setData({ activePath: path });
      }
    },
  },
  async created() {
    const currentPath = getCurrentPath();
    if (!currentPath) {
      await sleep(100);
    }
    const settings = await this.getSettings();
    if (!settings) {
      console.log("no settings (demo/offline mode), using default tabs");
      const defaultList = getTabBarList();
      this.setData({
        ...(sameList(defaultList, this.data.list) ? {} : { list: defaultList }),
        showTabBar: true,
      });
      wx.setStorageSync('tabBarOrder', Object.keys(tab));
      return;
    }
    const fullTab = normalizeTabOrder(settings.fullTab).split(',');
    const ctrlTab = new Map(normalizeTabOrder(settings.ctrlTab).split(',').map(i => [i, true]));
    var minTab = fullTab.filter(x => ctrlTab.get(x) === undefined);
    // console.log("tabBar", ctrlTab, minTab, fullTab);
    // 根据用户类型来确定底Tab
    var order = minTab;
    const [canFullTab, canJoy] = await Promise.all([checkCanFullTabBar(), checkCanJoy()]);
    if (canFullTab || !order) {
      order = fullTab;
    }
    // 猫乐园单独判一次：审核模式下全部隐藏，不依赖 ctrlTab 有没有配 joy
    if (!canJoy) {
      order = order.filter(k => k !== "joy");
    }

    if (!order && isTabPath(currentPath)) {
      console.log("no order");
      wx.showModal({
        title: 'TabBar错误002',
        content: `请重进小程序。当前页面：${currentPath}`,
        showCancel: false
      });
      return;
    }

    // 存起来其他地方可以查看
    wx.setStorageSync('tabBarOrder', order)
    
    // 重新排序 list；和当前显示的一样就不重绘
    const newList = listFromOrder(order);
    this.setData({
      ...(sameList(newList, this.data.list) ? {} : { list: newList }),
      showTabBar: true,
    });
  },
  methods: {
    async switchTab(e) {
      const {path} = e.currentTarget.dataset;
      if (path == this.data.activePath) {
        // 收起时只剩当前项，点它展开
        if (this.data.collapsed) {
          setTabBarCollapsed(getCurrentPages().pop(), false);
        }
        return;
      }

      const url = `/${path}`;
      wx.switchTab({url});
    },
    
    // 带有重试机制的读取设置
    async getSettings() {
      let maxTry = 3;
      let res = undefined;
      while (res === undefined && maxTry > 0) {
        res = await getGlobalSettings("tabBarCtrl");
        maxTry --;
        await sleep(300);
      }
      return res;
    },
  }
})