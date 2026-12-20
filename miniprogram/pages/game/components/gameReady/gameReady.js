// pages/game/components/gameReady —— 小游戏准备页（整屏）：校区、模式、我的最好、排行，底部固定「开始」。
// 页面只管把选择存起来、点开始后去调云函数；howto 每个游戏只自动弹一次，之后点右上的问号打开。

Component({
  options: { addGlobalClass: true, multipleSlots: true },

  properties: {
    game: { type: String, value: '' },
    title: { type: String, value: '' },
    // [{ key, label, sub? }]
    modes: { type: Array, value: [] },
    mode: { type: String, value: '' },
    resume: { type: String, value: '' },
    best: { type: Object, value: null },
    // [{ key, label }] | null，key '' 表示全部校区
    // 单校区练习：按钮改成「开始练习」，不另加说明
    // [{ icon: 完整图标类名（如 icon-cat）, text }]
    howto: { type: Array, value: [] },
    loading: { type: Boolean, value: false },
    // 结算后页面加一，排行重读
    refreshKey: { type: Number, value: 0 },
  },

  data: {
    modeIndex: 0,
    hasSub: false,
    howtoShow: false,
  },

  observers: {
    'modes, mode'(modes, mode) {
      const list = modes || [];
      const i = list.findIndex((m) => m.key === mode);
      this.setData({ modeIndex: Math.max(0, i), hasSub: list.some((m) => m.sub) });
    },
    'game, howto'(game, howto) {
      if (this._howtoChecked || !game || !howto || !howto.length) return;
      this._howtoChecked = true;
      const key = `game_howto_${game}`;
      if (wx.getStorageSync(key)) return;
      // 弹出即算看过：不点「知道了」直接返回也不再自动弹，想再看点问号
      wx.setStorageSync(key, 1);
      this.setData({ howtoShow: true });
    },
  },

  methods: {
    onFeedback() {
      wx.navigateTo({
        url: '/pages/genealogy/feedbackDetail/feedbackDetail?game=' + this.data.game + '&game_name=' + encodeURIComponent(this.data.title),
      });
    },
    onMode(e) {
      if (this.data.loading) return;
      const mode = e.currentTarget.dataset.key;
      if (mode !== this.data.mode) this.triggerEvent('modechange', { mode });
    },

    onContinue() {
      if (!this.data.loading) this.triggerEvent('continue');
    },

    onStart() {
      if (this.data.loading) return;
      this.triggerEvent('start', { mode: this.data.mode });
    },

    openHowto() {
      this.setData({ howtoShow: true });
    },

    closeHowto() {
      this.setData({ howtoShow: false });
    },
  },
});
