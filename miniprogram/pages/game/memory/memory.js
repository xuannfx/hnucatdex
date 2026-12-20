// pages/game/memory/memory.js —— 记忆翻牌：一对是同一只猫的两张不同照片
// 牌面由服务端种子决定（gameRules.dealMemory），交卷时上报每次翻的两张，服务端回放算分。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { memoryCats, sign } from "../../../utils/gameCats";
import { round } from "../round";
import { R, clock, stat, setStat, baseData, timer, finish, backToReady, boardBox, goCat } from "../flow";

const MODES = [
  { key: "memory6", label: "轻松", sub: "找出 6 对猫" },
  { key: "memory8", label: "进阶", sub: "找出 8 对猫" },
  { key: "memory12", label: "挑战", sub: "找出 12 对猫" },
];
const HOWTO = [
  { icon: "icon-cards", text: "每次翻开两张牌算一轮" },
  { icon: "icon-cat", text: "同一只猫的两张不同照片算一对" },
  { icon: "icon-stopwatch", text: "先比轮数，轮数相同比用时" },
];
const GAP = 10;
// 棋盘下方「本局相册」和上方数字牌占的高度（px）
const TRAY_H = 110;
const STATS_H = 52;
const FLIP_BACK = 600;

Page({
  ...round,
  data: Object.assign(baseData("memory", "memory6"), {
    modes: MODES,
    howto: HOWTO,
    cards: [], // [{ i, cat, url, name, state: '' | 'open' | 'got', fx: '' | 'pop' | 'shake' }]
    cols: 3,
    cell: 100,
    got: 0,
    moves: 0,
    pairs: 6,
    traySlots: [], // 相册里还空着的位置
    album: [], // 本局相册：[{ _id, name, photo }]，配上一对飞进来一只
    popup: [],
  }),

  stop() {
    if (this._clock) this._clock.reset();
    clearTimeout(this._back);
    clearTimeout(this._finishTimer);
    if (this._open && this._open.length === 2) this.flipBack();
  },

  snapshot() {
    return {
      cats: this._cats.map(({ _id, name, paths }) => ({ _id, name, paths })),
      flips: this._flips, open: this._open.length === 1 ? this._open[0] : -1,
      summary: this.data.got + "/" + this.data.pairs + " 对",
    };
  },

  async prepare(saved, paused) {
    if (paused) return this._cats;
    if (!saved) return memoryCats(R.MODES[this.data.mode].pairs);
    return Promise.all(saved.cats.map(async c => ({ ...c, photos: await Promise.all(c.paths.map(sign)) })));
  },

  play(res, saved, cats) {
    const conf = R.MODES[this.data.mode];
    if (saved && !R.replayMemory(res.seed, conf.pairs, saved.flips, true).partial) return false;
    const layout = R.dealMemory(res.seed, conf.pairs);
    const used = {};
    const cards = layout.map((p, i) => {
      const k = used[p] ? 1 : 0;
      used[p] = true;
      return { i, cat: p, url: cats[p].photos[k], name: cats[p].name, state: "", fx: "" };
    });
    const rows = Math.ceil(cards.length / conf.cols);
    const box = boardBox(TRAY_H + STATS_H);
    const cell = Math.floor(Math.min((box.w - GAP * (conf.cols - 1)) / conf.cols, (box.h - GAP * (rows - 1)) / rows));

    this._cats = cats;
    this._open = saved && saved.open >= 0 ? [saved.open] : [];
    this._flips = saved ? saved.flips : [];
    this._combo = 0;
    this._maxCombo = 0;
    const album = [];
    this._flips.forEach(([a, b]) => {
      if (layout[a] !== layout[b]) {
        this._combo = 0;
        return;
      }
      cards[a].state = cards[b].state = "got";
      this._maxCombo = Math.max(this._maxCombo, ++this._combo);
      const c = cats[layout[a]];
      album.push({ _id: c._id, name: c.name, photo: c.photos[0] });
    });
    this._open.forEach(i => { cards[i].state = "open"; });
    this._clock = timer((ms) => setStat(this, "time", clock(ms)));
    this.setData({
      phase: "playing",
      cards,
      cols: conf.cols,
      cell,
      got: album.length,
      moves: this._flips.length,
      album,
      pairs: conf.pairs,
      traySlots: Array.from({ length: conf.pairs - album.length }, (_, k) => k),
      popup: [],
      // 配对进度看「本局相册」右上角，这里只放用时和轮数
      stats: [stat("time", "icon-stopwatch", "0:00", "用时"), stat("moves", "icon-cards", this._flips.length, "轮数")],
      confirmQuit: !!(this._flips.length || this._open.length),
      "result.show": false,
    });
    this._clock.begin(saved ? saved.elapsed : 0);
  },

  flipBack() {
    clearTimeout(this._back);
    const patch = {};
    this._open.forEach((j) => { patch[`cards[${j}].state`] = ""; });
    this._open = [];
    if (Object.keys(patch).length) this.setData(patch);
  },

  onCard(e) {
    if (this.data.paused || this._ending || this.data.phase !== "playing") return;
    const i = Number(e.currentTarget.dataset.i);
    const card = this.data.cards[i];
    if (!card) return;
    // 已配对：轻轻弹一下，不跳走
    if (card.state === "got") {
      this.replay(i, "pop");
      return;
    }
    if (this._open.indexOf(i) >= 0) return;
    // 上一对没配上还开着：点第三张时立刻翻回去
    if (this._open.length === 2) this.flipBack();

    if (!this.data.confirmQuit) this.setData({ confirmQuit: true });
    this._open.push(i);
    this.setData({ [`cards[${i}].state`]: "open" });
    if (this._open.length < 2) return this.saveProgress();

    const [a, b] = this._open;
    this._flips.push([a, b]);
    const moves = this.data.moves + 1;
    if (this.data.cards[a].cat === this.data.cards[b].cat) {
      this._open = [];
      const got = this.data.got + 1;
      const c = this._cats[this.data.cards[a].cat];
      this._maxCombo = Math.max(this._maxCombo, ++this._combo);
      const { cell, cols } = this.data;
      this.setData({
        [`cards[${a}].fx`]: "pop",
        [`cards[${b}].fx`]: "pop",
        album: this.data.album.concat([{ _id: c._id, name: c.name, photo: c.photos[0] }]),
        traySlots: this.data.traySlots.slice(1),
        popup: [{
          id: moves, points: "1 对", big: this._combo >= 3,
          label: this._combo >= 2 ? this._combo + " 连对" : "",
          x: (b % cols) * (cell + GAP) + cell / 2,
          y: Math.floor(b / cols) * (cell + GAP) + cell / 2,
        }],
        [`cards[${a}].state`]: "got",
        [`cards[${b}].state`]: "got",
        moves,
        got,
      });
      setStat(this, "moves", moves);
      if (got === R.MODES[this.data.mode].pairs) return this.end();
    } else {
      this._combo = 0;
      this.setData({ moves, popup: [] });
      setStat(this, "moves", moves);
      this.replay(a, "shake");
      this.replay(b, "shake");
      const pair = [a, b];
      this._back = setTimeout(() => {
        if (this._open.length === 2 && this._open[0] === pair[0] && this._open[1] === pair[1]) this.flipBack();
      }, FLIP_BACK);
    }
    this.saveProgress();
  },

  // 重新播一次某张牌的动效（pop / shake）
  replay(i, fx) {
    this.setData({ [`cards[${i}].fx`]: "" }, () => this.setData({ [`cards[${i}].fx`]: fx }));
  },

  end(early, immediate) {
    if (early) {
      const { got, pairs, moves, album } = this.data;
      return finish(this, {
        partial: true, got, pairs, moves, ms: Math.max(1, this._paused.elapsed), cats: album.slice().reverse(),
      }, { sessionId: this._session, flips: this._flips, early: true });
    }
    if (!this._ending) this._finalMs = Math.max(1, this._clock.stop());
    this._ending = true;
    const ms = this._finalMs;
    const moves = this.data.moves;
    const cats = this.data.album.slice().reverse();
    // 留一点时间看最后一对
    clearTimeout(this._finishTimer);
    const settle = () => finish(this, { maxCombo: this._maxCombo, moves, ms, cats }, { sessionId: this._session, flips: this._flips, ms });
    if (immediate) return settle();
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
    goCat(e.detail.id);
  },

  onShareAppMessage() {
    return shareTo(`${text_cfg.app_name} · 记忆翻牌`, "/pages/game/memory/memory");
  },

  onShareTimeline() {
    return { title: `${text_cfg.app_name} · 记忆翻牌` };
  },
});
