// 合成咪：无尽合成，按合成分数、最高等级排名。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { mergeLadder, sign } from "../../../utils/gameCats";
import { round } from "../round";
import { R, stat, setStat, baseData, finish, backToReady, boardBox, goCat } from "../flow";

const HOWTO = [
  { icon: "icon-hand-move", text: "上下左右滑动棋盘" },
  { icon: "icon-cat", text: "两只同一级的猫碰到一起，合成下一级" },
  { icon: "icon-crown", text: "合成 2 级得 4 分，每高一级翻倍，无路可走时结算" },
  { icon: "icon-stopwatch", text: "每局可撤销 3 次，重做免费。退出自动保存" },
];
const N = R.MERGE_SIZE;
const GAP = 8;
const SWIPE_MIN = 24;
// 上方人气梯子一行的高度（rpx，同 merge.wxss .ladder），加上下留白
const LADDER_RPX = 132;
// 梯子上方数字牌一行（px）
const STATS_H = 104;
const DIR = { left: "L", right: "R", up: "U", down: "D" };

Page({
  ...round,
  data: Object.assign(baseData("merge", "merge"), {
    left: R.MODES.merge.undos,
    canUndo: false,
    canRedo: false,
    howto: HOWTO,
    ladder: [], // [{ lv, _id, name, photo, on }]
    week: [], // 准备页的本周猫猫
    tiles: [], // [{ id, lv, x, y, fx: 'new' | 'pop' | '' }]
    board: 300,
    cell: 70,
    top: 1,
    unlock: "", // 顶部飘的「解锁：名字」
  }),

  stop() {
    this._t0 = null;
    clearTimeout(this._finishTimer);
    clearTimeout(this._fx);
    clearTimeout(this._unlockTimer);
  },

  snapshot() {
    return {
      dirs: this._actions, ladder: this._ladder,
      summary: this._state.score + " 分",
    };
  },

  // 准备页先把本周猫猫读出来
  async onLoad() {
    mergeLadder().then(week => this.setData({ week })).catch(e => console.warn("[game] 本周猫猫读取失败", e));
    return round.onLoad.call(this);
  },

  async prepare(saved, paused) {
    if (!saved) return mergeLadder();
    if (paused) return this.data.ladder.slice(0, this._ladder.length);
    return Promise.all(saved.ladder.map(async c => ({ ...c, photo: await sign(c.path) })));
  },

  play(res, saved, ladder) {
    const restored = saved && R.restoreMerge(res.seed, saved.dirs);
    if (saved && (!restored.ok || !R.mergeCanMove(restored.state))) return false;
    this._state = saved ? restored.state : R.mergeNew(res.seed);
    this._actions = saved ? saved.dirs : "";
    this._ladder = ladder.map(({ _id, name, lv, path }) => ({ _id, name, lv, path }));
    this._busy = false;
    this._ending = false;
    this._over = false;

    const rpx = wx.getWindowInfo().windowWidth / 750;
    const box = boardBox(Math.ceil(LADDER_RPX * rpx) + 32 + STATS_H);
    const board = Math.floor(Math.min(box.w, box.h));
    const cell = (board - GAP * (N + 1)) / N;
    this.setData({
      phase: "playing",
      starting: false,
      board,
      cell,
      top: this._state.top,
      ladder: this.ladderFor(this._state.top, ladder),
      unlock: "", popup: [],
      stats: [stat("score", "icon-star", this._state.score, "得分"), stat("moves", "icon-arrows-exchange", this._state.dirs.length, "步数")],
      ...this.historyStatus(),
      confirmQuit: !!this._actions,
      "result.show": false,
    });
    this.render([], []);

  },

  // 人气梯子用完后继续显示数字等级，复用照片但保留各自等级。旧存档是 10 只，新的是 12 只。
  ladderFor(top, source) {
    const cats = (source || this.data.ladder).slice(0, this._ladder.length);
    const n = cats.length;
    const list = [];
    for (let lv = 1; lv <= Math.max(n, top); lv++) {
      list.push({ ...cats[(lv - 1) % n], lv, on: lv <= top });
    }
    return list;
  },

  historyStatus() {
    const left = R.MODES.merge.undos - this._state.undos;
    return { left, canUndo: !!left && !!this._state.dirs, canRedo: !!this._state.redo };
  },

  undo() { this.move("Z"); },
  redo() { this.move("Y"); },

  xy(pos) {
    const { cell } = this.data;
    return { x: GAP + (pos % N) * (cell + GAP), y: GAP + Math.floor(pos / N) * (cell + GAP) };
  },

  render(newIds, popIds) {
    const tiles = [];
    this._state.grid.forEach((t, pos) => {
      if (!t) return;
      const p = this.xy(pos);
      // 等级越高描边越粗（demo：1 + 0.4 × 等级）
      tiles.push({ id: t.id, lv: t.lv, ring: (1 + t.lv * 0.4).toFixed(1), x: p.x, y: p.y, fx: newIds.indexOf(t.id) >= 0 ? "new" : (popIds.indexOf(t.id) >= 0 ? "pop" : "") });
    });
    this.setData({ tiles });
  },

  noop() {},

  onTouchStart(e) {
    const t = e.touches[0];
    this._t0 = { x: t.clientX, y: t.clientY };
  },

  onTouchEnd(e) {
    if (!this._t0 || this._over) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - this._t0.x;
    const dy = t.clientY - this._t0.y;
    this._t0 = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
    this.move(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
  },

  move(dir) {
    if (this.data.paused || this.data.phase !== "playing" || this._over || this._busy) return;
    const before = this.data.tiles;
    const action = DIR[dir] || dir;
    const previousScore = this._state.score;
    const step = R.mergeAction(this._state, this._seed, action);
    if (!step) return;
    this._state = step.state;
    if (!this._actions) this.setData({ confirmQuit: true });
    this._actions += action;
    this._ending = !R.mergeCanMove(this._state);
    if (!this._ending) this.saveProgress();
    this.setData({ ...this.historyStatus(), popup: [] });
    const res = step.move;
    if (!res) {
      this.setData({ top: this._state.top, ladder: this.ladderFor(this._state.top), unlock: "" });
      this.render([], []);
      return this.afterMove(this._state);
    }

    // 第一拍：所有块（含要合掉的）滑到落点；第二拍：换成新棋盘，合成的弹一下、新子冒出来
    const byId = {};
    before.forEach((t) => { byId[t.id] = t; });
    const sliding = res.slides.map((s) => {
      const old = byId[s.id] || {};
      const p = this.xy(s.to);
      return { id: s.id, lv: old.lv, ring: old.ring, x: p.x, y: p.y, fx: "" };
    });
    this._busy = true;
    this.setData({ tiles: sliding });
    clearTimeout(this._fx);
    this._fx = setTimeout(() => {
      this._busy = false;
      this.render(res.spawned ? [res.spawned.tile.id] : [], res.merged.map((m) => m.tile.id));
      // 同一滑动的合成只显示一次总增量，落在最高等级的合成格。
      if (res.merged.length) {
        const best = res.merged.reduce((a, b) => a.tile.lv >= b.tile.lv ? a : b);
        const pos = this.xy(best.at);
        const count = res.merged.length;
        this.setData({ popup: [{
          id: best.tile.id, points: this._state.score - previousScore,
          label: count > 1 ? "合成 " + count + " 组" : "", big: count > 1 || res.top > this.data.top,
          x: pos.x + this.data.cell / 2, y: pos.y + this.data.cell / 2,
        }] });
      }
      this.afterMove(res);
    }, res.merged.length ? 110 : 90);
  },

  afterMove(res) {
    setStat(this, "moves", this._state.dirs.length);
    setStat(this, "score", this._state.score, !!res.merged?.length);
    if (res.top > this.data.top) {
      const ladder = this.ladderFor(res.top);
      this.setData({ top: res.top, ladder });
      this.showUnlock(`解锁 Lv.${res.top} · ${ladder[res.top - 1].name}`);
    }
    if (this._ending) this.end();
  },

  showUnlock(text) {
    clearTimeout(this._unlockTimer);
    this.setData({ unlock: text });
    this._unlockTimer = setTimeout(() => this.setData({ unlock: "" }), 1400);
  },

  end(early = false, immediate = false) {
    clearTimeout(this._fx);
    clearTimeout(this._finishTimer);
    this._over = true;
    const ms = Math.max(1, early ? this._paused.elapsed : Date.now() - this._since);
    const { top, score, dirs } = this._state;
    const cats = this.ladderFor(top).slice(Math.max(0, top - 10), top).reverse();
    const settle = () => finish(this, {
      top, score, moves: dirs.length, ms, cats,
    }, { sessionId: this._session, dirs: this._actions, ms, early });
    if (early || immediate) return settle();
    this._finishTimer = setTimeout(settle, 500);
  },

  onAgain() {
    backToReady(this);
    this.onStart();
  },

  onBack() {
    backToReady(this);
  },

  onCat(e) {
    goCat((e.detail && e.detail.id) || e.currentTarget.dataset.id);
  },

  onShareAppMessage() {
    return shareTo(`${text_cfg.app_name} · 合成咪`, "/pages/game/merge/merge");
  },

  onShareTimeline() {
    return { title: `${text_cfg.app_name} · 合成咪` };
  },
});
