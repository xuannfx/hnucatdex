// pages/game/puzzle/puzzle.js —— 猫咪拼图：拖一块到另一块上交换，或依次点两块
// 每张照片绑定独立会话和排列，按总步数、用时排名。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { puzzleCat } from "../../../utils/gameCats";
import { R, clock, stat, setStat, baseData, loadBest, showBest, start, timer, finish, backToReady, boardBox, goCat } from "../flow";

const MODES = [
  { key: "puzzle3", label: "轻松", sub: "拼好 3×3 拼图" },
  { key: "puzzle4", label: "进阶", sub: "拼好 4×4 拼图" },
  { key: "puzzle5", label: "挑战", sub: "拼好 5×5 拼图" },
];
const HOWTO = [
  { icon: "icon-hand-finger", text: "把一块拖到另一块上交换，或依次点两块" },
  { icon: "icon-photo", text: "点左上角看原图，计时继续" },
  { icon: "icon-lock", text: "归位后锁定，步数相同时比用时" },
];
// 棋盘上方参考图那一行的高度（px），再加底部提示一行
const TOP_ROW = 170;
// 标题栏下那一排数字牌的高度（px），同合成咪
const STATS_H = 52;

function imageInfo(src) {
  return new Promise((resolve) => {
    wx.getImageInfo({ src, success: resolve, fail: () => resolve(null) });
  });
}

Page({
  data: Object.assign(baseData("puzzle", "puzzle3"), {
    modes: MODES,
    howto: HOWTO,
    n: 3,
    board: 300, // 棋盘边长 px
    cat: null, // { _id, name, photo }
    tiles: [], // [{ id, pos, x, y, bx, by, lock }]
    bg: "", // 整张图的 background-size
    picked: -1,
    moves: 0,
    done: false,
    zoom: false,
    swapping: false,
  }),

  onLoad() {
    loadBest(this);
  },

  onHide() {
    if (this._clock) this._clock.pause();
  },

  onShow() {
    if (this._clock && this.data.phase === "playing" && !this.data.done) this._clock.resume();
  },

  onUnload() {
    clearTimeout(this._finishTimer);
    if (this._clock) this._clock.reset();
  },

  onModeChange(e) {
    this.setData({ mode: e.detail.mode });
    showBest(this);
  },

  async onStart() {
    return this.openPuzzle();
  },

  async openPuzzle(replace) {
    const mode = this.data.mode;
    const n = R.MODES[mode].n;
    this.setData({ starting: true });
    let cat, info;
    try {
      cat = await puzzleCat(replace && this.data.cat.path);
      info = await imageInfo(cat.photo);
      if (!info) throw new Error("image unavailable");
    } catch (e) {
      console.warn("[puzzle] 取图失败", e);
      this.setData({ starting: false });
      wx.showToast({ title: "照片没取到，稍后再试", icon: "none" });
      return;
    }
    if (replace && this.data.phase !== "playing") return this.setData({ starting: false });
    const res = await start(this, { mode, photoId: cat.path, replace: replace || "" });
    if (!res || (replace && this.data.phase !== "playing")) return;

    this._session = res.sessionId;
    this._perm = R.dealPuzzle(res.seed, n);
    this._swaps = [];
    clearTimeout(this._finishTimer);
    if (this._clock) this._clock.reset();
    this._clock = timer((ms) => setStat(this, "time", clock(ms)));

    const box = boardBox(TOP_ROW + STATS_H);
    const board = Math.floor(Math.min(box.w, box.h));
    this.setData({
      phase: "playing",
      n,
      board,
      moves: 0,
      picked: -1,
      done: false,
      zoom: false,
      // 步数、用时放在参考图旁边
      stats: [stat("moves", "icon-arrows-exchange", 0, "步数"), stat("time", "icon-stopwatch", "0:00", "用时")],
      confirmQuit: false,
      "result.show": false,
    });
    this.usePhoto(cat, info);
    this._clock.begin();
  },

  // 照片裁正中的正方形：按宽高比算 background-size 和偏移
  usePhoto(cat, info) {
    const B = this.data.board;
    const n = this.data.n;
    const S = B / n;
    const ar = info && info.height ? info.width / info.height : 1;
    const bw = ar >= 1 ? B * ar : B;
    const bh = ar >= 1 ? B : B / ar;
    const ox = (bw - B) / 2;
    const oy = (bh - B) / 2;
    this._crop = { ox, oy, S };
    this.setData({ cat, bg: `${bw}px ${bh}px` });
    this.layout();
  },

  // perm[pos] = 这一格放的是哪一块；块 id 不变，位置变了靠 transform 过渡滑过去
  layout() {
    const n = this.data.n;
    const { ox, oy, S } = this._crop;
    const tiles = [];
    this._perm.forEach((id, pos) => {
      tiles[id] = {
        id,
        pos,
        x: (pos % n) * S,
        y: Math.floor(pos / n) * S,
        bx: -(ox + (id % n) * S),
        by: -(oy + Math.floor(id / n) * S),
        lock: id === pos,
      };
    });
    this.setData({ tiles, cell: S });
  },

  async changePhoto() {
    if (this.data.moves > 0 || this.data.swapping) return;
    this.setData({ swapping: true });
    await this.openPuzzle(this._session);
    this.setData({ swapping: false });
  },

  onTile(e) {
    if (this.data.done || this.data.swapping) return;
    const pos = Number(e.currentTarget.dataset.pos);
    if (this._perm[pos] === pos) return;
    const picked = this.data.picked;
    if (picked < 0) {
      this.setData({ picked: pos });
      return;
    }
    this.setData({ picked: -1 });
    if (picked !== pos) this.swap(picked, pos);
  },

  onDrop(e) {
    this.setData({ picked: -1 });
    this.swap(e.from, e.to);
  },

  swap(a, b) {
    if (this.data.done || this.data.swapping) return;
    if (!R.puzzleSwap(this._perm, a, b)) {
      this.layout();
      return;
    }
    if (!this.data.confirmQuit) this.setData({ confirmQuit: true });
    this._swaps.push([a, b]);
    const moves = this.data.moves + 1;
    this.setData({ moves });
    setStat(this, "moves", moves);
    this.layout();
    if (this._perm.every((v, i) => v === i)) this.end();
  },

  onZoom() {
    this.setData({ zoom: !this.data.zoom });
  },

  end() {
    const ms = Math.max(1, Math.round(this._clock.stop()));
    const { moves, cat } = this.data;
    this.setData({ done: true });
    // 缝隙合拢、名字浮出后再结算
    this._finishTimer = setTimeout(() => {
      finish(this, {
        moves,
        ms,
        cats: [{ _id: cat._id, name: cat.name, photo: cat.photo }],
      }, { sessionId: this._session, swaps: this._swaps, photoId: cat.path, ms });
    }, 900);
  },

  onQuit() {
    clearTimeout(this._finishTimer);
    if (this._clock) this._clock.reset();
    this.setData({ phase: "ready", tiles: [], zoom: false });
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
    return shareTo(`${text_cfg.app_name} · 猫咪拼图`, "/pages/game/puzzle/puzzle");
  },

  onShareTimeline() {
    return { title: `${text_cfg.app_name} · 猫咪拼图` };
  },
});
