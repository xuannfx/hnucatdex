const { makeConfetti, CONFETTI_MS } = require("../../utils/confetti");
import {
  activateUnlockPresenter,
  deactivateUnlockPresenter,
  dismissAchievementUnlocks,
} from '../../utils/achievementUnlock';

Component({
  data: {
    visible: false,
    unlocks: [],
    activeIndex: 0,
    swiping: false,
    confetti: [],
  },

  lifetimes: {
    attached() {
      this.activate();
    },
    detached() {
      this.suspend();
    },
  },

  pageLifetimes: {
    show() { this.activate(); },
    hide() { this.suspend(); },
  },

  methods: {
    activate() {
      activateUnlockPresenter(this, unlocks => this.present(unlocks));
    },

    suspend() {
      deactivateUnlockPresenter(this);
      this._switchVersion = (this._switchVersion || 0) + 1;
      this._switching = false;
      this._swipeStart = null;
      clearTimeout(this._confettiTimer);
      this.setData({ visible: false, swiping: false, confetti: [] });
    },

    present(unlocks) {
      if (!unlocks.length) {
        this._switchVersion = (this._switchVersion || 0) + 1;
        this._switching = false;
        this._swipeStart = null;
        clearTimeout(this._confettiTimer);
        this.setData({ visible: false, unlocks: [], activeIndex: 0, swiping: false, confetti: [] });
        return;
      }
      const opening = !this.data.visible;
      this.setData({
        visible: true,
        unlocks,
        // 说明超过一行（约 22 字）时加高，避免截断
        tall: unlocks.some(item => (item.description || '').length > 22),
        activeIndex: Math.min(this.data.activeIndex, unlocks.length - 1),
        ...(opening ? { swiping: false, confetti: makeConfetti() } : {}),
      });
      if (opening) {
        this._switchVersion = (this._switchVersion || 0) + 1;
        this._switching = false;
        clearTimeout(this._confettiTimer);
        this._confettiTimer = setTimeout(() => this.setData({ confetti: [] }), CONFETTI_MS);
      }
    },

    close() {
      dismissAchievementUnlocks(this);
    },

    onBadgeChange(e) {
      this.setData({ activeIndex: e.detail.current });
    },

    onBadgeTransition(e) {
      if (Math.abs(e.detail.dx) > .5 && !this.data.swiping) this.setData({ swiping: true });
    },

    onBadgeSettled(e) {
      this._switching = false;
      this.setData({ activeIndex: e.detail.current, swiping: false });
    },

    async switchBadge(index) {
      if (this._switching || index < 0 || index >= this.data.unlocks.length || index === this.data.activeIndex) return;
      this._switching = true;
      const version = this._switchVersion;
      const viewer = this.selectComponent(`#unlock-badge-${this.data.activeIndex}`);
      await viewer?.resetToFront();
      if (!this.data.visible || version !== this._switchVersion) return;
      this.setData({ activeIndex: index, swiping: true });
    },

    onSwipeStart(e) { this._swipeStart = e.touches[0]; this._swipeLast = null; },
    onSwipeMove(e) { this._swipeLast = e.touches[0]; },
    onSwipeCancel() { this._swipeStart = null; },
    onSwipeEnd(e) {
      const start = this._swipeStart;
      this._swipeStart = null;
      if (!start) return;
      const end = e.changedTouches[0] || this._swipeLast;
      if (!end) return;
      const dx = end.clientX - start.clientX, dy = end.clientY - start.clientY;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) this.switchBadge(this.data.activeIndex + (dx < 0 ? 1 : -1));
    },

    onPageTap(e) { return this.switchBadge(Number(e.currentTarget.dataset.index)); },
  },
});
