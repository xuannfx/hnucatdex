Component({
  options: { multipleSlots: true },
  properties: {
    closeOnMask: { type: Boolean, value: true },
    maxHeight: { type: String, value: '80vh' },
    // 有底栏时传 true：底栏固定在正文下方，底部安全区由底栏负责
    footer: { type: Boolean, value: false },
    // 正文滚动到指定 id 的元素
    scrollIntoView: { type: String, value: '' },
    show: {
      type: Boolean,
      value: false,
      observer(show) {
        if (show) {
          // 重新打开会取消上一次关闭（包括延迟卸载）；正在关闭时直接从当前位置掉头
          clearTimeout(this._timer);
          this._timer = null;
          clearTimeout(this._openTimer);
          if (this.data.internalShow) {
            this.setData({ closing: false, open: true });
            return;
          }
          // 先以收起状态挂载，下一帧再加 open，过渡才有起点
          this.setData({ internalShow: true, closing: false, open: false }, () => {
            this._measureBody();
            this._openTimer = setTimeout(() => this.setData({ open: true }), 20);
          });
        } else if (this.data.internalShow) {
          this._autoHide();
        }
      },
    },
    position: {
      type: String,
      value: 'bottom',
    },
    zindex: {
      type: Number,
      value: 999999,
      observer(value) {
        // Older callers use local levels like 2; modals must stay above page UI.
        this.setData({ layerZ: Math.max(999999, value) });
      },
    },
  },

  data: {
    layerZ: 999999,
    // 正文最大高度（px）：弹窗最大高度减去标题栏和底栏。scroll-view 需要明确的高度上限才能滚动
    bodyMaxHeight: 0,
    closing: false,
    internalShow: false,
    // 已挂载且处于展开状态（开合动画靠这个 class 切换）
    open: false,
    // 弹窗本体高度（px），下拉关闭按它判断拖得够不够远
    panelHeight: 0,
    // 每次加一，通知 drag.wxs 清掉下拉留下的位移
    dragReset: 0,
  },

  methods: {
    // 把 maxHeight（vh / rpx / px）换算成 px
    _toPx(value) {
      const { windowHeight, windowWidth } = wx.getWindowInfo();
      const num = parseFloat(value) || 0;
      if (/vh$/.test(value)) return num * windowHeight / 100;
      if (/rpx$/.test(value)) return num * windowWidth / 750;
      return num;
    },

    // 打开后量出标题栏、底栏高度，算出正文可用的最大高度
    _measureBody() {
      // 标题栏里的组件渲染完成前高度可能偏小：下一帧量一次，稍后再校准一次
      wx.nextTick(() => this._measureOnce());
      clearTimeout(this._measureTimer);
      this._measureTimer = setTimeout(() => this._measureOnce(), 120);
    },

    _measureOnce() {
      this.createSelectorQuery()
        .select('.popup-header-area').boundingClientRect()
        .select('.popup-footer-area').boundingClientRect()
        .select('.popup-panel').boundingClientRect()
        .exec(([header, footer, panel]) => {
          const used = (header ? header.height : 0) + (footer ? footer.height : 0);
          const bodyMaxHeight = Math.max(0, Math.floor(this._toPx(this.data.maxHeight) - used));
          const panelHeight = panel ? Math.round(panel.height) : 0;
          if (bodyMaxHeight !== this.data.bodyMaxHeight || panelHeight !== this.data.panelHeight) {
            this.setData({ bodyMaxHeight, panelHeight });
          }
        });
    },

    _autoHide() {
      if (this.data.closing) return;
      clearTimeout(this._openTimer);
      clearTimeout(this._dragTimer);
      this.setData({ closing: true, open: false });
      clearTimeout(this._timer);
      // 等出场过渡（--duration-sheet-exit 280ms）走完再卸载，并清掉下拉位移
      this._timer = setTimeout(() => {
        this._timer = null;
        this.setData({ internalShow: false, closing: false, dragReset: this.data.dragReset + 1 });
      }, 300);
    },

    hide() {
      if (this.data.closing) return;
      // The owner accepts or rejects the request by updating show.
      this.triggerEvent('close');
    },

    onMaskTap() {
      if (this.data.closeOnMask) this.hide();
    },

    // drag.wxs 判定下拉够远 / 够快时调用。页面可能拒绝关闭（不改 show），稍后仍未关闭就让面板回弹
    onDragDismiss() {
      this.hide();
      clearTimeout(this._dragTimer);
      this._dragTimer = setTimeout(() => {
        if (!this.data.closing) this.setData({ dragReset: this.data.dragReset + 1 });
      }, 120);
    },
  },

  lifetimes: {
    detached() {
      clearTimeout(this._measureTimer);
      clearTimeout(this._timer);
      clearTimeout(this._openTimer);
      clearTimeout(this._dragTimer);
      this._timer = null;
    },
  },
});
