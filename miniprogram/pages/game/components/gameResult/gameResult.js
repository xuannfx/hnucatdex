// pages/game/components/gameResult —— 结算弹层（居中）。
// 三星时全屏撒一次彩带，和成就解锁同一套（utils/confetti.js）。
const { makeConfetti, CONFETTI_MS } = require('../../../../utils/confetti');

Component({
  options: { addGlobalClass: true },

  properties: {
    show: { type: Boolean, value: false },
    game: { type: String, value: '' },
    mode: { type: String, value: '' },
    detail: { type: Object, value: null },
    stars: { type: Number, value: 0 },
    isNew: { type: Boolean, value: false },
    isFirst: { type: Boolean, value: false },
    tied: { type: Boolean, value: false },
    improvement: { type: Object, value: null },
    best: { type: Object, value: null },
    // { rank, gap } | null
    rank: { type: Object, value: null },
    practice: { type: Boolean, value: false },
    limited: { type: Boolean, value: false },
    // [{ _id, name, photo }]
    cats: { type: Array, value: [] },
    pending: { type: Boolean, value: false },
  },

  data: {
    confetti: [],
  },

  observers: {
    'show, pending, stars'(show, pending, stars) {
      if (!show) {
        this._celebrated = false;
        clearTimeout(this._confettiTimer);
        if (this.data.confetti.length) this.setData({ confetti: [] });
        return;
      }
      if (pending || stars !== 3 || this._celebrated) return;
      this._celebrated = true;
      this.setData({ confetti: makeConfetti() });
      clearTimeout(this._confettiTimer);
      this._confettiTimer = setTimeout(() => this.setData({ confetti: [] }), CONFETTI_MS);
    },
  },

  lifetimes: {
    detached() {
      clearTimeout(this._confettiTimer);
    },
  },

  methods: {
    onAgain() {
      this.triggerEvent('again');
    },

    onBack() {
      this.triggerEvent('back');
    },

    onCat(e) {
      const id = e.currentTarget.dataset.id;
      if (id) this.triggerEvent('cat', { id });
    },
  },
});
