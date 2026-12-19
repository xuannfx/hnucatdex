// pages/game/components/gameHud —— 对局顶栏：对局时代替导航栏（页面这时不放 page-nav，免得返回键绕过退出确认）。
// 左边一个退出键，在返回键的位置；中间是游戏名，同 pageNav 的标题。尺寸、位置按胶囊算，和 components/pageNav 同一套。
// 用时、步数等对局数字和「换一张」这类操作都不在顶栏，由页面放在棋盘旁边（pages/game/stats.wxml）。

Component({
  options: { addGlobalClass: true },

  properties: {
    // 居中的游戏名（同页面 json 的 navigationBarTitleText），只写名字不放数字
    title: { type: String, value: '' },
    // 还没首次操作时页面传 false，直接退
    confirmQuit: { type: Boolean, value: true },
  },

  data: {
    navH: 64,
    capTop: 24,
    capH: 32,
    sideGap: 7,
    // 标题左右各让出的宽度：右边让出原生胶囊，左右对称（同 components/pageNav）
    sideW: 96,
  },

  lifetimes: {
    attached() {
      const win = wx.getWindowInfo();
      const capsule = wx.getMenuButtonBoundingClientRect();
      const statusBar = win.statusBarHeight || 20;
      const platform = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform;
      const rowHeight = platform === 'android' ? 48 : 44;
      const navH = Math.max(statusBar + rowHeight, capsule.bottom + (capsule.top - statusBar));
      const sideGap = win.windowWidth - capsule.right;
      this.setData({
        navH,
        capTop: capsule.top,
        capH: capsule.height,
        sideGap,
        sideW: win.windowWidth - capsule.left + 8,
      });
    },
  },

  methods: {
    onQuit() {
      if (!this.data.confirmQuit) {
        this.triggerEvent('quit');
        return;
      }
      wx.showModal({
        title: '退出这一局？',
        confirmText: '退出',
        cancelText: '继续',
        // 交互色暖墨（JS 读不到 CSS 变量，与 --color-primary 同值）
        confirmColor: '#2b211c',
        success: (res) => {
          if (res.confirm) this.triggerEvent('quit');
        },
      });
    },
  },
});
