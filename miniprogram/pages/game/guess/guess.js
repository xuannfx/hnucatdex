// pages/game/guess/guess.js —— 猜猜我是谁：照片卡甩向名字（或直接点名字）
// 题由云函数出（同毛色干扰项），每答一题服务端判对错；前端只计每题用时（照片加载完才开始）。
import { text as text_cfg } from "../../../config";
import { shareTo } from "../../../utils/utils";
import { gameOp } from "../../../utils/cloudApi";
import { sign } from "../../../utils/gameCats";
import { R, stat, baseData, loadBest, showBest, start, finish, backToReady, goCat } from "../flow";

const MODES = [
  { key: "sprint", label: "限时 10 张" },
  { key: "challenge", label: "闯关", sub: "5 条命" },
];
const HOWTO = [
  { icon: "icon-cat", text: "认出照片里是哪只猫" },
  { icon: "icon-hand-finger", text: "把照片甩向它的名字，或直接点名字" },
  { icon: "icon-stopwatch", text: "先比答对题数，闯关再比最长连对" },
  { icon: "icon-bolt", text: "错题计满时限，切后台转为练习" },
  { icon: "icon-paw-filled", text: "闯关有 5 条命，每连对 3 题回复 1 条" },
];
// 名字摆在卡片四边：选项 0–3 依次在上、右、下、左
const DIRS = ["t", "r", "b", "l"];

Page({
  data: Object.assign(baseData("guess", "sprint"), {
    modes: MODES,
    howto: HOWTO,
    // 对局
    qIndex: 0,
    card: null, // { key, url, options: [{ _id, name, dir, state }] }
    nextUrl: "",
    timing: false, // 照片加载完、倒计时在走
    timeLeftPct: 100,
    hot: "",
    picked: "",
    reveal: null, // { correct, name, colour, note }
    gone: false, // 翻面看完后卡片往上飞走
    combo: 0, // 连对 ×n 浮字（≥2 才显示），每次变化重新播一次
    limitMs: 10000,
    streak: 0,
    lives: R.MODES.challenge.lives,
    rightCount: 0,
  }),

  onLoad() {
    loadBest(this);
  },

  onHide() {
    if (this.data.phase === "playing") this._interrupted = true;
  },

  onUnload() {
    this._session = null;
    this.clearTimers();
  },

  // ---------- 准备页 ----------
  onModeChange(e) {
    this.setData({ mode: e.detail.mode });
    showBest(this);
  },

  async onStart() {
    const res = await start(this, { mode: this.data.mode });
    if (!res) return;
    this._session = res.sessionId;
    this._interrupted = false;
    this._maxStreak = 0;
    this._practice = !!res.practice;
    this._met = [];
    this._spent = 0;
    this.setData({
      phase: "playing",
      qIndex: 0,
      combo: 0,
      card: null,
      streak: 0,
      lives: R.MODES.challenge.lives,
      rightCount: 0,
      confirmQuit: false,
      "result.show": false,
    });
    this.showQuestion(0, res.question);
  },

  // ---------- 对局 ----------
  // 牌组上方的数字牌：冲刺看题号、答对、连对；挑战看认出、连对、剩几条命
  hud(bumpKey) {
    const d = this.data;
    const n = R.MODES.sprint.questions;
    const stats = d.mode === "challenge"
      ? [
          stat("right", "icon-cat", d.rightCount, "认出"),
          stat("streak", "icon-bolt", d.streak, "连对"),
          stat("lives", "icon-paw-filled", d.lives, "命"),
        ]
      : [
          stat("q", "icon-cat", `${Math.min(d.qIndex + 1, n)}/${n}`, "第几张"),
          stat("right", "icon-star", d.rightCount, "答对"),
          stat("streak", "icon-bolt", d.streak, "连对"),
        ];
    if (!bumpKey) return this.setData({ stats });
    const i = stats.findIndex((x) => x.key === bumpKey);
    this.setData({ stats }, () => this.setData({ [`stats[${i}].fx`]: "st-bump" }));
  },

  async showQuestion(i, q) {
    this.clearTimers();
    const session = this._session;
    const [url, nextUrl] = await Promise.all([sign(q.photo), sign(q.nextPhoto)]);
    if (session !== this._session) return;
    this._shownAt = 0;
    this.setData({
      qIndex: i,
      card: {
        key: `q${i}`,
        url,
        options: q.options.map((o, k) => ({ _id: o._id, name: o.name, dir: DIRS[k], state: "" })),
      },
      nextUrl,
      limitMs: q.limitMs,
      timing: false,
      timeLeftPct: 100,
      hot: "",
      picked: "",
      reveal: null,
      gone: false,
    });
    this.hud();
  },

  // 照片加载完才开始倒计时；进度条用 CSS 按阶段过渡，不逐帧 setData
  onPhotoLoad() {
    if (!this.data.card || this.data.timing || this.data.reveal || this.data.picked) return;
    this._shownAt = Date.now();
    this.setData({ timing: true, timeLeftPct: 0 });
    this._timeout = setTimeout(() => this.answer(null), this.data.limitMs);
  },

  onPhotoError() {
    this._interrupted = true;
    if (!this._shownAt) this._shownAt = Date.now();
    this.answer(null);
  },

  onHot(e) {
    if (this.data.picked) return;
    this.setData({ hot: e.dir });
  },

  onSwipe(e) {
    const opt = (this.data.card.options || []).find((o) => o.dir === e.dir);
    if (opt) this.answer(opt._id);
  },

  onTapName(e) {
    this.answer(e.currentTarget.dataset.id);
  },

  async answer(pick) {
    if (this.data.picked || this.data.reveal || !this.data.card) return;
    // 照片还没出来：点名字不算，等照片
    if (!this._shownAt && pick !== null) return;
    clearTimeout(this._timeout);
    const ms = this._shownAt ? Date.now() - this._shownAt : this.data.limitMs;
    const left = Math.max(0, 1 - ms / this.data.limitMs);
    this.setData({ picked: pick || "none", hot: "", timing: false, timeLeftPct: Math.round(left * 100), confirmQuit: true });

    const session = this._session;
    let res = null;
    try {
      res = await gameOp({ op: "answer", sessionId: this._session, index: this.data.qIndex, pick, ms, interrupted: this._interrupted });
    } catch (err) {
      console.warn("[guess] 判题失败", err);
    }
    if (session !== this._session) return;
    if (!res || !res.ok) {
      wx.showToast({ title: "网络不太好，这一局先到这里", icon: "none" });
      return this.end();
    }
    this._spent += res.ms;
    this._practice = res.practice;
    this._met.push({ _id: res.answer, name: res.name, photo: this.data.card.url, correct: res.correct });

    const correct = !!res.correct;
    const options = this.data.card.options.map((o) => Object.assign({}, o, {
      state: o._id === res.answer ? "right" : (o._id === pick ? "wrong" : ""),
    }));
    const lives = this.data.mode === "challenge" ? res.lives : this.data.lives;
    const recovered = lives > this.data.lives;
    this.setData({
      "card.options": options,
      reveal: { correct, recovered, timeout: pick === null, name: res.name, colour: res.colour, note: res.note },
      streak: correct ? this.data.streak + 1 : 0,
      rightCount: this.data.rightCount + (correct ? 1 : 0),
      lives,
    });
    this._maxStreak = Math.max(this._maxStreak, this.data.streak);
    this.hud(recovered || (!correct && this.data.mode === "challenge") ? "lives" : (correct ? "right" : "streak"));

    if (correct && this.data.streak >= 2) this.setData({ combo: this.data.streak });
    else if (!correct) this.setData({ combo: 0 });

    // 翻面停一会儿看清名字，再往上飞走；去喵星 / 走失的猫多停一会儿，让人看清那句话
    const hold = res.note ? 2000 : 1150;
    this._next = setTimeout(() => {
      this.setData({ gone: true });
      this._next = setTimeout(() => {
        if (res.over) this.end();
        else this.showQuestion(this.data.qIndex + 1, res.next);
      }, 300);
    }, hold);
  },

  end() {
    this.clearTimers();
    const seen = new Set();
    const missed = this._met.filter(c => !c.correct);
    const ordered = missed.length ? missed.concat(this._met) : this._met.slice().reverse();
    const cats = ordered.filter(c => !seen.has(c._id) && seen.add(c._id));
    finish(this, {
      correct: this.data.rightCount,
      maxStreak: this._maxStreak,
      ms: this._spent,
      practice: this._practice,
      cats,
    }, { sessionId: this._session });
  },

  clearTimers() {
    clearTimeout(this._timeout);
    clearTimeout(this._next);
  },

  // ---------- 退出 / 结算 ----------
  onQuit() {
    this._session = null;
    this.clearTimers();
    this.setData({ phase: "ready", card: null });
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
    const r = this.data.result;
    const title = r.show && r.detail.correct > 0
      ? `我在猜猜我是谁答对了 ${r.detail.correct} 题，你认得几只？`
      : `${text_cfg.app_name} · 猜猜我是谁`;
    return shareTo(title, "/pages/game/guess/guess");
  },

  onShareTimeline() {
    return { title: `${text_cfg.app_name} · 猜猜我是谁` };
  },
});
