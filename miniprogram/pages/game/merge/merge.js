// 合成咪：无尽合成，按合成分数、最高等级排名。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { getCurrentUserOpenid } from "../../../utils/cloudApi";
import { mergeLadder, sign } from "../../../utils/gameCats";
import { R, stat, setStat, baseData, loadBest, showBest, start, finish, backToReady, boardBox, goCat } from "../flow";

const HOWTO = [
  { icon: "icon-hand-move", text: "上下左右滑动棋盘" },
  { icon: "icon-cat", text: "两只同一级的猫碰到一起，合成下一级" },
  { icon: "icon-crown", text: "合成 2 级得 4 分，每高一级翻倍，无路可走时结算" },
  { icon: "icon-stopwatch", text: "每局可撤销 3 次，重做免费。退出自动保存，超过两小时转为练习" },
];
const N = R.MERGE_SIZE;
const GAP = 8;
const SWIPE_MIN = 24;
// 上方人气梯子一行的高度（px）
const LADDER_H = 110;
// 梯子上方数字牌一行（px）
const STATS_H = 104;
const DIR = { left: "L", right: "R", up: "U", down: "D" };

Page({
  data: Object.assign(baseData("merge", "merge"), {
    left: R.MODES.merge.undos,
    canUndo: false,
    canRedo: false,
    resume: false,
    howto: HOWTO,
    ladder: [], // [{ lv, _id, name, photo, on }]
    tiles: [], // [{ id, lv, x, y, fx: 'new' | 'pop' | '' }]
    board: 300,
    cell: 70,
    top: 1,
    unlock: "", // 顶部飘的「解锁：名字」
  }),

  onLoad() {
    loadBest(this);
    this._owner = getCurrentUserOpenid();
    this._owner.then(id => {
      if (!id) return;
      this._key = "merge-v" + R.versionFor(this.data.mode) + "-" + id;
      const saved = wx.getStorageSync(this._key) || {};
      this._saves = saved;
      if (this.data.phase !== "ready") return;
      this.setData({ resume: !!saved.merge });
    });
  },

  onHide() {
    this.saveProgress();
  },

  onUnload() {
    this.saveProgress();
    clearTimeout(this._finishTimer);
    clearTimeout(this._fx);
    clearTimeout(this._unlockTimer);
  },

  // 存种子和有效方向串，恢复时同时重建位置、生成序列和下一只猫。
  saveProgress() {
    if (!this._key || this.data.phase !== "playing" || this._over || this._ending || !this._actions) return;
    this._saves[this.data.mode] = {
      seed: this._seed, sessionId: this._session, dirs: this._actions,
      score: this._state.score, since: this._since, ttl: this._ttl, ladder: this._ladder,
    };
    this.persist();
  },

  persist() {
    try {
      wx.setStorageSync(this._key, this._saves);
    } catch (e) {
      wx.showToast({ title: "进度未保存", icon: "none" });
    }
  },

  async onStart() {
    if (this.data.starting) return;
    this.setData({ starting: true });
    if (!await this._owner) {
      this.setData({ starting: false });
      return wx.showToast({ title: "登录后再来", icon: "none" });
    }
    const mode = this.data.mode;
    let saved = this._saves[mode];
    if (saved) {
      const expired = Date.now() - saved.since >= saved.ttl;
      const choice = await wx.showModal({
        title: "继续上局？",
        content: `上局 ${saved.score} 分${expired ? "，已转为练习" : "，离开时间计入用时"}。重开会替换进度。`,
        confirmText: "继续", cancelText: "重开", confirmColor: "#2b211c",
      });
      if (!choice.confirm && !choice.cancel) return this.setData({ starting: false });
      if (choice.cancel) saved = null;
    }
    const restored = saved && R.restoreMerge(saved.seed, saved.dirs);
    if (saved && (!restored.ok || !R.mergeCanMove(restored.state))) {
      delete this._saves[mode];
      this.persist();
      this.setData({ starting: false, resume: false });
      return wx.showToast({ title: "上局进度已失效", icon: "none" });
    }
    let ladder;
    try {
      ladder = saved ? await Promise.all(saved.ladder.map(async c => ({ ...c, photo: await sign(c.path) }))) : await mergeLadder();
    } catch (e) {
      this.setData({ starting: false });
      wx.showToast({ title: "照片没取到，稍后再试", icon: "none" });
      return;
    }
    const res = saved || await start(this, { mode });
    if (!res) return;
    this._session = res.sessionId;
    this._seed = res.seed;
    this._ttl = res.ttl;
    this._since = saved ? saved.since : Date.now();
    this._state = saved ? restored.state : R.mergeNew(res.seed);
    this._actions = saved ? saved.dirs : "";
    this._ladder = ladder.map(({ _id, name, lv, path }) => ({ _id, name, lv, path }));
    if (!saved && this._saves[mode]) {
      delete this._saves[mode];
      this.persist();
    }
    this._busy = false;
    this._ending = false;
    this._over = false;

    const box = boardBox(LADDER_H + STATS_H);
    const board = Math.floor(Math.min(box.w, box.h));
    const cell = (board - GAP * (N + 1)) / N;
    this.setData({
      phase: "playing",
      starting: false,
      resume: false,
      board,
      cell,
      top: this._state.top,
      ladder: this.ladderFor(this._state.top, ladder),
      unlock: "",
      stats: [stat("score", "icon-star", this._state.score, "得分"), stat("moves", "icon-arrows-exchange", this._state.dirs.length, "步数")],
      ...this.historyStatus(),
      confirmQuit: !!this._actions,
      "result.show": false,
    });
    this.render([], []);

  },

  // 人气梯子用完后继续显示数字等级，复用照片但保留各自等级。
  ladderFor(top, source) {
    const cats = source || this.data.ladder;
    const list = [];
    for (let lv = 1; lv <= Math.max(10, top); lv++) {
      list.push({ ...cats[(lv - 1) % 10], lv, on: lv <= top });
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
    if (this._over || this._busy) return;
    const before = this.data.tiles;
    const action = DIR[dir] || dir;
    const step = R.mergeAction(this._state, this._seed, action);
    if (!step) return;
    this._state = step.state;
    if (!this._actions) this.setData({ confirmQuit: true });
    this._actions += action;
    this._ending = !R.mergeCanMove(this._state);
    if (!this._ending) this.saveProgress();
    this.setData(this.historyStatus());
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

  end() {
    this._over = true;
    const ms = Math.max(1, Date.now() - this._since);
    const mode = this.data.mode;
    const met = this.data.ladder.slice(Math.max(0, this.data.top - 10), this.data.top).reverse().map((c) => ({ _id: c._id, name: c.name, photo: c.photo }));
    delete this._saves[mode];
    this.persist();
    const practice = ms >= this._ttl;
    this._finishTimer = setTimeout(() => {
      finish(this, {
        top: this.data.top, score: this._state.score, moves: this._state.dirs.length, ms, cats: met, practice,
      }, !practice ? { sessionId: this._session, dirs: this._actions, ms } : null);
    }, 500);
  },

  onQuit() {
    if (this._over || this._ending) return;
    this.saveProgress();
    clearTimeout(this._fx);
    clearTimeout(this._unlockTimer);
    this._over = true;
    this.setData({ phase: "ready", tiles: [], resume: !!this._saves[this.data.mode] });
    showBest(this);
  },

  onAgain() {
    this.setData({ "result.show": false });
    this.onStart();
  },

  onBack() {
    backToReady(this);
  },

  onCat(e) {
    goCat(e.detail.id);
  },

  onShareAppMessage() {
    return shareTo(`${text_cfg.app_name} · 合成咪`, "/pages/game/merge/merge");
  },

  onShareTimeline() {
    return { title: `${text_cfg.app_name} · 合成咪` };
  },
});
