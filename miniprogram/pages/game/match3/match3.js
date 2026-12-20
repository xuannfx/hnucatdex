// 猫咪消消乐。先完成整步回放和存档，再按规则给出的各轮快照播放。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { matchCats, sign } from "../../../utils/gameCats";
import { round } from "../round";
import { R, stat, setStat, baseData, finish, backToReady, boardBox, goCat } from "../flow";

const { cols: W, rows: H } = R.MODES.match3;
const MODES = [
  { key: "matchClassic", label: "经典", sub: "无路结束" },
  { key: "matchEndless", label: "无尽", sub: "单步最高" },
  { key: "match3", label: "限步", sub: "20 步" },
  { key: "matchTimed", label: "限时", sub: "60 秒" },
];
const LIMIT = R.MODES.matchTimed.limitMs;
const SPECIALS = [
  { key: "line", label: "直线", icon: "icon-arrows-horizontal", tip: "四只连线 · 消除箭头方向的一整行或列" },
  { key: "bomb", label: "爆炸", icon: "icon-bomb", tip: "连成 T 或 L 形 · 消除周围九格" },
  { key: "all", label: "全消", icon: "icon-sparkles", tip: "五只连线 · 交换后消除所有同名猫" },
];
const TOOLS = [
  { key: "swap", label: "换位", icon: "icon-arrows-exchange", tip: "依次点两格换位，再点道具取消" },
  { key: "shuffle", label: "洗牌", icon: "icon-arrows-shuffle", tip: "保留特殊猫，再点一次洗牌" },
  { key: "hammer", label: "单消", icon: "icon-hammer", tip: "点一格消除，再点道具取消" },
];
const HOWTO = [
  { icon: "icon-hand-move", text: "滑动或依次点两格交换，横竖三只相同的猫就能消除" },
  { icon: "icon-arrows-exchange", text: "直线四只生成直线猫，T 形、L 形生成爆炸猫" },
  { icon: "icon-sparkles", text: "直线五只生成全消猫，和它交换的猫会全部消除" },
  { icon: "icon-bomb", text: "两只特殊猫相邻，直接交换就能组合" },
  { icon: "icon-hammer", text: "点特殊猫计数可定位。下排道具各一次，不扣步数" },
  { icon: "icon-bolt", text: "每只 10 分，连消最高 4 倍。无尽比单步最高分，其他模式比总分" },
  { icon: "icon-cat", text: "经典每 20 步加入一只猫，最多七只。无路可走时结束，其他模式自动洗牌" },
  { icon: "icon-star", text: "限步模式 5、8、12 连消加 1、2、3 步，最多加 5 步，最后自动引爆" },
];
const ICON = { row: "icon-arrows-horizontal", col: "icon-arrows-vertical", bomb: "icon-bomb", all: "icon-sparkles" };
const SWAP = 160;
const POP = 160;
const FALL = 250;

Page({
  ...round,
  data: {
    ...baseData("match3", "match3"),
    modes: MODES, howto: HOWTO, cats: [], cell: 0, tiles: [], selected: -1,
    busy: false, effects: [], popup: [], motion: "",
    specials: [], tools: TOOLS, available: {}, tool: "", focus: "", note: "",
  },

  async prepare(saved, paused) {
    if (paused) return this.data.cats;
    const cats = saved
      ? await Promise.all(saved.cats.map(async c => ({ ...c, photo: await sign(c.path) })))
      : await matchCats(R.MODES[this.data.mode].kinds);
    await Promise.all(cats.map(c => wx.getImageInfo({ src: c.photo })));
    return cats;
  },

  play(res, saved, cats) {
    this._swaps = saved ? saved.swaps : [];
    const restored = R.restoreMatch(res.seed, this._swaps, this.data.mode);
    if (!restored.ok) return false;
    this._state = restored.state;
    const s = this._state;
    this._seq = 0;
    this._expired = false;
    const box = boardBox(162);
    const cell = Math.floor(Math.min((box.w - 10) / W, box.h / H));
    this.setData({
      cats, cell, tiles: this.tiles(s.grid), selected: -1, busy: false, effects: [], popup: [],
      motion: "", focus: "", tool: "", note: "", confirmQuit: !!this._swaps.length,
      stats: this.stats(), ...this.shelf(s.grid),
    });
    if (s.over) return this.end();
    if (s.mode === "matchTimed") {
      this._clockTimer = setInterval(() => this.tick(), 150);
      this.tick();
    }
  },

  stats() {
    const s = this._state;
    let metric = stat("moves", "icon-arrows-exchange", s.moves, "步");
    if (s.mode === "match3") metric = stat("left", "icon-arrows-exchange", s.left, "剩余步数");
    if (s.mode === "matchEndless") metric = stat("peak", "icon-bolt", s.bestStep, "单步最高");
    if (s.mode === "matchTimed") metric = stat("time", "icon-stopwatch", this.seconds(), "秒");
    return [metric, stat("score", "icon-star", s.score, "分")];
  },

  seconds() { return Math.max(0, Math.ceil((LIMIT - (Date.now() - this._since)) / 1000)); },

  tick() {
    if (this.data.paused || this.data.phase !== "playing") return;
    const seconds = this.seconds();
    if (seconds !== this.data.stats[0].num) setStat(this, "time", seconds);
    if (seconds) return;
    clearInterval(this._clockTimer);
    this._expired = true;
    if (!this.data.busy) return this.end();
    // 超长连锁已经算完，给末步留出播放时间，避免动画拖过云端交卷窗口。
    this._cutoff = setTimeout(() => this.end(), 2000);
  },

  snapshot() {
    const s = this._state;
    const sub = s.mode === "match3" ? " · 剩 " + s.left + " 步" :
      s.mode === "matchTimed" ? " · 剩 " + this.seconds() + " 秒" : "";
    return {
      cats: this.data.cats.map(({ _id, name, path }) => ({ _id, name, path })),
      swaps: this._swaps, summary: s.score + " 分" + sub,
    };
  },

  stop() {
    clearInterval(this._clockTimer);
    clearTimeout(this._timer);
    clearTimeout(this._cutoff);
    clearTimeout(this._notice);
    clearTimeout(this._fade);
    if (this.data.paused && this.data.busy) {
      const grid = this._state.grid;
      this.setData({ tiles: this.tiles(grid), motion: "", effects: [], busy: false, popup: [], stats: this.stats(), ...this.shelf(grid) });
    }
  },

  shelf(grid) {
    const counts = { line: 0, bomb: 0, all: 0 };
    grid.forEach(t => {
      if (t.fx) counts[t.fx === "row" || t.fx === "col" ? "line" : t.fx]++;
    });
    return {
      available: { ...this._state.tools },
      specials: SPECIALS.map(item => ({ ...item, count: counts[item.key] })),
    };
  },

  locked() {
    return this.data.phase !== "playing" || this.data.paused || this.data.busy || this._expired;
  },

  onSpecial(e) {
    if (this.locked()) return;
    const key = e.currentTarget.dataset.key;
    const focus = this.data.focus === key ? "" : key;
    clearTimeout(this._notice);
    this.setData({ focus, tool: "", selected: -1, note: focus ? SPECIALS.find(t => t.key === key).tip : "" });
  },

  onTool(e) {
    const key = e.currentTarget.dataset.key;
    if (this.locked() || !this._state.tools[key]) return;
    if (key === "shuffle" && this.data.tool === key) return this.act([key]);
    const tool = this.data.tool === key ? "" : key;
    clearTimeout(this._notice);
    this.setData({ focus: "", tool, selected: -1, note: tool ? TOOLS.find(t => t.key === key).tip : "" });
  },

  // id 不变的棋子只改变位移，新棋子按所在列空出的行数从棋盘上方落下。
  tiles(grid, frame, falling) {
    const old = falling ? new Map(frame.grid.map((t, pos) => [t.id, pos])) : null;
    const gaps = Array(W).fill(0);
    if (falling) frame.gone.forEach(pos => gaps[pos % W]++);
    return grid.map((t, pos) => {
      const row = Math.floor(pos / W);
      const fresh = falling && !old.has(t.id);
      return {
        kind: t.fx === "row" || t.fx === "col" ? "line" : t.fx,
        id: t.id, cat: t.cat, icon: ICON[t.fx] || "", pos, x: pos % W, y: row,
        gone: !!frame && !falling && frame.gone.includes(pos),
        born: !!frame && !falling && frame.created.includes(pos),
        drop: fresh ? gaps[pos % W] : 0,
        land: !!falling && (fresh || old.get(t.id) !== pos),
      };
    }).sort((a, b) => a.id - b.id);
  },

  onPick({ pos, to }) {
    if (this.locked()) return;
    const { selected, tool } = this.data;
    if (tool === "hammer") return this.act([tool, pos]);
    if (tool === "shuffle") return this.setData({ tool: "", note: "" });
    if (to == null && (selected < 0 || selected === pos || (!tool && !R.matchAdjacent(selected, pos)))) {
      this.setData({ selected: selected === pos ? -1 : pos, focus: "", note: tool ? this.data.note : "" });
      return;
    }
    const a = to == null ? selected : pos;
    const b = to == null ? pos : to;
    if (to != null && !R.matchAdjacent(a, b)) return;
    this.act(tool ? [tool, a, b] : [a, b]);
  },

  act(action) {
    const s = this._state;
    const at = Date.now() - this._since;
    const timed = s.mode === "matchTimed";
    if (timed && at >= LIMIT) return this.tick();
    const log = timed ? [at, ...action] : action;
    const tool = typeof action[0] === "string" ? action[0] : "";
    const exchanging = !tool || tool === "swap";
    const before = s.grid.slice();
    const kinds = s.kinds;
    const frames = [];
    const valid = R.matchAction(s, log, frames);
    clearTimeout(this._notice);
    clearTimeout(this._fade);
    this.setData({ selected: -1, focus: "", tool: "", busy: true, note: "", popup: [] });
    if (valid) {
      this._swaps.push(log);
      this.setData({ confirmQuit: true, available: { ...s.tools } });
      this.saveProgress();
      if (!tool && s.mode === "match3") setStat(this, "left", this.data.stats[0].num - 1);
      if (s.mode === "matchClassic") setStat(this, "moves", s.moves);
      if (s.kinds > kinds) this.setData({ note: this.data.cats[kinds].name + " 加入棋盘" });
    }
    if (exchanging) {
      const [a, b] = action.slice(-2);
      [before[a], before[b]] = [before[b], before[a]];
      this.setData({ tiles: this.tiles(before), motion: "swap" });
      this._timer = setTimeout(() => {
        if (frames.length) return this.wave(frames, 0);
        this.setData({ tiles: this.tiles(s.grid), motion: valid ? "shuffle" : "swap" });
        this._timer = setTimeout(() => this.settled(), valid ? FALL : SWAP);
      }, SWAP);
    } else if (frames.length) this.wave(frames, 0);
    else {
      this.setData({ motion: "shuffle", tiles: this.tiles(s.grid) });
      this._timer = setTimeout(() => this.settled(), FALL);
    }
  },

  // 在本轮消除区域中心显示得分，边缘留出数字和上浮距离。
  scorePopup(f) {
    let x = 0, y = 0;
    f.gone.forEach(p => { x += p % W + 0.5; y += Math.floor(p / W) + 0.5; });
    const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
    const label = f.chain > 1 ? f.chain + " 连消 ×" + f.multiplier : f.closing ? "收尾" : "";
    return [{
      id: ++this._seq, label, points: f.points, big: f.chain >= 3 || f.gone.length >= 9,
      x: clamp(x / f.gone.length, 1.3, W - 1.3) * this.data.cell,
      y: clamp(y / f.gone.length, 1.2, H - 0.7) * this.data.cell,
    }];
  },

  wave(frames, index) {
    const f = frames[index];
    const made = f.created[0];
    const name = made == null ? "" : this.data.cats[f.grid[made].cat].name;
    const note = f.extra ? "加 " + f.extra + " 步" : name ? name + " · 特殊猫" : this.data.note;
    const effects = f.effects.map(({ pos, fx }, id) => ({ id, x: pos % W, y: Math.floor(pos / W), fx }));
    this.setData({
      motion: "pop", tiles: this.tiles(f.grid, f, false), effects,
      note, popup: this.scorePopup(f),
    });
    clearTimeout(this._fade);
    this._fade = setTimeout(() => this.setData({ popup: [] }), 600);
    setStat(this, "score", f.score, true);
    if (f.extra) setStat(this, "left", this._state.left, true);
    this._timer = setTimeout(() => {
      this.setData({ motion: "fall", effects: [], tiles: this.tiles(f.after, f, true), ...this.shelf(f.after) });
      this._timer = setTimeout(() => {
        if (index + 1 < frames.length) return this.wave(frames, index + 1);
        if (f.shuffle) {
          this.setData({ motion: "shuffle", tiles: this.tiles(f.shuffle), note: "自动洗牌" });
          this._timer = setTimeout(() => this.settled(), FALL);
        } else this.settled();
      }, FALL);
    }, POP);
  },

  settled() {
    const s = this._state;
    if (s.mode === "matchEndless" && s.bestStep > this.data.stats[0].num) setStat(this, "peak", s.bestStep, true);
    if (s.over || this._expired || (s.mode === "matchTimed" && !this.seconds())) return this.end();
    this.setData({ busy: false, ...this.shelf(s.grid) });
    this._notice = setTimeout(() => this.setData({ note: "" }), 1100);
  },

  end(early = false) {
    this.stop();
    const s = this._state;
    this.setData({ popup: [], effects: [], note: "", busy: false, tiles: this.tiles(s.grid), stats: this.stats(), ...this.shelf(s.grid) });
    const cats = this.data.cats.map((c, i) => ({ ...c, count: s.counts[i] })).filter(c => c.count).sort((a, b) => b.count - a.count);
    return finish(this, { ...R.matchResult(s), ms: Math.max(1, early ? this._paused.elapsed : Date.now() - this._since), cats },
      s.removed ? { sessionId: this._session, swaps: this._swaps, early } : null);
  },

  onAgain() { backToReady(this); this.onStart(); },
  onBack() { backToReady(this); },
  onCat(e) { goCat(e.detail.id); },
  onShareAppMessage() { return shareTo(text_cfg.app_name + " · 猫咪消消乐", "/pages/game/match3/match3"); },
  onShareTimeline() { return { title: text_cfg.app_name + " · 猫咪消消乐" }; },
});
