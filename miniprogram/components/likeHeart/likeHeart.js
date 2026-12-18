// 点赞的心（替代原来 packages/heart-button 的序列帧爱心）。
// 只管图标本身：背景、数字、点击区域由放它的地方决定——压在照片上要深色底，放在纯色底上不用。
// 图标来自 Tabler（heart / heart-filled），大小跟着 size 走，和旁边的图标、文字对齐，不再需要视口裁切和偏移。
const POP_MS = 400;

Component({
  properties: {
    liked: { type: Boolean, value: false },
    // 单位 rpx
    size: { type: Number, value: 36 },
  },

  data: {
    pop: false,
  },

  observers: {
    // 只在「未赞 → 已赞」时弹一下；首次渲染就是已赞的不弹，取消点赞也不弹
    liked(liked) {
      const was = this._was;
      this._was = liked;
      if (!liked || was !== false) return;
      clearTimeout(this._t);
      this.setData({ pop: false }, () => {
        this.setData({ pop: true });
        this._t = setTimeout(() => this.setData({ pop: false }), POP_MS);
      });
    },
  },

  lifetimes: {
    attached() {
      this._was = this.data.liked;
    },
    detached() {
      clearTimeout(this._t);
    },
  },
});
