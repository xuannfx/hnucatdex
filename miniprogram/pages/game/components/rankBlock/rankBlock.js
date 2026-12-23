// mode 变化或 refreshKey 加一时自己调 gameOp({ op: 'ranks', mode }) 重拉。
import { gameOp } from "../../../../utils/cloudApi";

// 收起时只铺前十，其余点「展开」
const FOLD = 10;
const R = require('../../../../utils/gameRules');

// 没填昵称时云端给的默认名是「猫友」加 openid 后 4 位，见 gameOp.js 的 displayName
function unnamed(row) {
  return !!row && row.nickname === '猫友' + String(row.openid || '').slice(-4);
}

Component({
  options: { addGlobalClass: true },

  properties: {
    game: { type: String, value: '' },
    mode: { type: String, value: '' },
    refreshKey: { type: Number, value: 0 },
  },

  data: {
    // loading：首次读、还没有任何数据；ok；error
    state: 'loading',
    // 换模式重读时保留旧数据、整块变淡，不闪成骨架
    stale: false,
    rows: [],
    more: 0,
    expanded: false,
    mine: null,
    canName: false,
    showProfile: false,
  },

  observers: {
    'mode, refreshKey'(mode) {
      if (!mode) return;
      // 同一帧里 mode 和 refreshKey 可能一起变，合并成一次请求
      clearTimeout(this._loadTimer);
      this._loadTimer = setTimeout(() => this.load(), 0);
    },
  },

  lifetimes: {
    detached() {
      clearTimeout(this._loadTimer);
      this._seq = (this._seq || 0) + 1;
    },
  },

  methods: {
    async load() {
      const seq = (this._seq = (this._seq || 0) + 1);
      const mode = this.data.mode;
      this.setData(this._res ? { stale: true } : { state: 'loading' });
      try {
        const res = await gameOp({ op: 'ranks', mode });
        if (seq !== this._seq) return;
        if (!res || !res.ok || res.rulesVersion !== R.versionFor(mode)) throw new Error((res && res.errMsg) || 'ranks failed');
        this._res = res;
        this.render();
      } catch (err) {
        if (seq !== this._seq) return;
        console.warn('[rankBlock] 榜单没读到', err);
        this._res = null;
        this.setData({ state: 'error', stale: false, rows: [], more: 0, mine: null });
      }
    },

    render() {
      const { best, mine } = this._res;
      const rows = this.data.expanded ? best : best.slice(0, FOLD);
      this.setData({ state: 'ok', stale: false, rows, more: best.length - rows.length, mine, canName: unnamed(mine) });
    },

    onExpand() {
      this.setData({ expanded: true }, () => this.render());
    },

    onRetry() {
      this.load();
    },

    openProfile() {
      this.setData({ showProfile: true });
    },

    closeProfile() {
      this.setData({ showProfile: false });
    },
  },
});
