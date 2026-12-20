// pages/game/components/gameHud —— 对局顶栏：对局时代替导航栏（页面这时不放 page-nav，免得返回键绕过退出确认）。
// 左边一个暂停键，在返回键的位置；中间是游戏名，同 pageNav 的标题。尺寸、位置按胶囊算，和 components/pageNav 同一套。
// 用时、步数等对局数字和「换一张」这类操作都不在顶栏，由页面放在棋盘旁边（pages/game/stats.wxml）。

Component({
  options: { addGlobalClass: true },

  properties: {
    // 居中的游戏名（同页面 json 的 navigationBarTitleText），只写名字不放数字
    title: { type: String, value: '' },
    mode: { type: String, value: '' },
    paused: { type: Boolean, value: false },
    loading: { type: Boolean, value: false },
    // 首次操作前允许直接返回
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
    noop() {},
    onContinue() { this.triggerEvent('continue'); },
    onExit() { this.triggerEvent('exit'); },
    onSettle() {
      if (this.data.loading) return;
      const mode = this.data.mode;
      wx.showModal({
        title: '结束本局？',
        content: mode.indexOf('memory') === 0 ? '未配完，本局不计入排行。' :
          mode === 'sprint' ? '未答题目按答错计算。' : '按当前成绩结算，结束后无法继续。',
        confirmText: '结束本局', confirmColor: '#2b211c',
        success: res => { if (res.confirm) this.triggerEvent('settle'); },
      });
    },
    onQuit() {
      if (this.data.mode) return this.triggerEvent('pause');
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
