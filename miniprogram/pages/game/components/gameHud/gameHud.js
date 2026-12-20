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
    guard: false,
    ending: false,
    endNote: '',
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
      // page-container 要等页面渲染后再打开才能接住返回手势
      this._armTimer = setTimeout(() => this.setData({ guard: true }), 50);
    },
    detached() {
      clearTimeout(this._armTimer);
    },
  },

  observers: {
    // 每次暂停都从菜单第一屏开始
    paused(v) { if (!v && this.data.ending) this.setData({ ending: false }); },
  },

  methods: {
    noop() {},
    // 返回手势交给页面（round.onBackGesture）按对局状态处理
    onBackGuard() {
      if (!this.data.mode) return this.onQuit();
      if (this.data.loading) return;
      this.triggerEvent('back');
    },
    // 手势会把 page-container 关掉，关完重新打开，下次返回还能拦住
    rearm() {
      this.setData({ guard: false });
      clearTimeout(this._armTimer);
      this._armTimer = setTimeout(() => this.setData({ guard: true }), 50);
    },
    onContinue() { this.triggerEvent('continue'); },
    onExit() { this.triggerEvent('exit'); },
    // 结束本局：卡片原地换成确认内容，不叠系统弹窗
    onSettle() {
      if (this.data.loading) return;
      const mode = this.data.mode;
      const endNote = mode.indexOf('memory') === 0 ? '没配完，不计排行' :
        mode === 'sprint' ? '没答的算错' : '按现在的成绩算，不能再接着玩';
      this.setData({ ending: true, endNote });
    },
    onSettleCancel() { this.setData({ ending: false }); },
    onSettleConfirm() {
      if (this.data.loading) return;
      this.setData({ ending: false });
      this.triggerEvent('settle');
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
