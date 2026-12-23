// pages/game/flow.js —— 四个小游戏共用的流程：准备页的「纪录」、开局、交卷、结算、对局计时
// 页面结构统一为 phase：ready（准备页，page-nav + game-ready）→ playing（game-hud + 棋盘）→ over（结算弹层盖在棋盘上）。
import { gameOp } from "../../utils/cloudApi";

const R = require("../../utils/gameRules.js");

function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

// HUD 上的用时：m:ss
function clock(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

// 准备页、结算弹层共用的那几项 data
function baseData(game, mode) {
  return {
    game,
    phase: "ready", // ready | playing | over
    mode,
    best: null,
    starting: false,
    paused: false,
    resume: "",
    refreshKey: 0,
    stats: [], // 棋盘旁的数字牌，见 stat() 和 stats.wxml
    confirmQuit: false,
    result: { show: false, pending: false, detail: {}, stars: 0, isNew: false, best: null, rank: null, practice: false, limited: false, cats: [] },
  };
}

// 我在各模式的最好成绩；切模式时从缓存里取
async function loadBest(page) {
  try {
    const res = await gameOp({ op: "myBest" });
    page._bests = (res && res.ok && res.rulesVersion === R.VERSION && res.modes) || {};
  } catch (e) {
    console.warn("[game] 最好成绩没读到", e);
    page._bests = page._bests || {};
  }
  showBest(page);
}

function showBest(page) {
  const b = (page._bests || {})[page.data.mode];
  page.setData({ best: b || null });
}

function startFailText(res) {
  if (res && res.errMsg === "not enough cats") return "这里的猫还不够开一局";
  if (res && res.needLogin) return "没连上，稍后再试";
  return "没开成，稍后再试";
}

// 开局：拿到 sessionId 和种子；失败时提示并返回 null
async function start(page, args) {
  page.setData({ starting: true });
  try {
    const res = await gameOp(Object.assign({ op: "start" }, args));
    if (!res || !res.ok || res.rulesVersion !== R.versionFor(args.mode)) {
      wx.showToast({ title: startFailText(res), icon: "none" });
      return null;
    }
    return res;
  } catch (e) {
    console.warn("[game] 开局失败", e);
    wx.showToast({ title: startFailText(null), icon: "none" });
    return null;
  } finally {
    page.setData({ starting: false });
  }
}

// 后台只停止刷新数字，正式对局的时间连续计算。
function timer(onTick) {
  let since = 0;
  let handle = null;
  const now = () => since ? Date.now() - since : 0;
  const tick = () => onTick(now());
  function pause() {
    clearInterval(handle);
    handle = null;
  }
  function resume() {
    if (!since || handle) return;
    tick();
    handle = setInterval(tick, 250);
  }
  function stop() {
    const ms = now();
    pause();
    since = 0;
    return ms;
  }
  return {
    begin(elapsed = 0) {
      since = Date.now() - elapsed;
      resume();
    },
    pause, resume, stop, reset: stop, ms: now,
  };
}

// 弹层先显示本局表现，云端确认后再显示纪录和名次。
async function finish(page, local, submitArgs) {
  const mode = page.data.mode;
  const { cats = [], practice = false, ...detail } = local;
  let res;
  // 主动结束要等交卷成功再清存档，断网时仍能继续。
  if (submitArgs && submitArgs.early) {
    page.setData({ starting: true });
    try {
      res = await gameOp({ op: "submit", ...submitArgs });
    } catch (e) {
      console.warn("[game] 主动结算失败", e);
    }
    page.setData({ starting: false });
    if (!res || !res.ok) {
      wx.showToast({ title: "结算失败，请重试", icon: "none" });
      return;
    }
    if (res.partial) submitArgs = null;
  }
  if (page.clearSave) page.clearSave();
  page.setData({
    phase: "over", paused: false,
    result: {
      show: true, pending: !!submitArgs, detail, stars: detail.partial ? 0 : R.stars(mode, detail),
      practice, cats, isNew: false, best: null, rank: null, limited: false,
    },
  });
  if (!submitArgs) return;
  try {
    if (!res) res = await gameOp({ op: "submit", ...submitArgs });
  } catch (e) {
    console.warn("[game] 交卷失败", e);
  }
  if (res && res.best) page._bests = { ...page._bests, [mode]: res.best };
  if (page._session !== submitArgs.sessionId || page.data.phase !== "over") return;
  if (!res || !res.ok) {
    page.setData({ "result.pending": false, "result.limited": true });
    return;
  }
  page.setData({
    result: {
      show: true, pending: false, cats, detail: res.result, stars: res.result.stars,
      isNew: res.isNew, isFirst: !!res.isFirst, improvement: res.improvement || null,
      tied: !!res.tied, best: res.best || null, rank: res.rank || null,
      practice: res.practice, limited: !!res.limited,
    },
  });
}

// 结算「返回」：回准备页，排行和最好成绩重读
function backToReady(page) {
  page.setData({
    phase: "ready",
    "result.show": false,
    refreshKey: page.data.refreshKey + 1,
  });
  showBest(page);
}

// 棋盘可用区域（px）：去掉对局顶栏、左右留白和底部安全区；extra 为页面在棋盘外另占的高度
function boardBox(extra) {
  const win = wx.getWindowInfo();
  const capsule = wx.getMenuButtonBoundingClientRect();
  const statusBar = win.statusBarHeight || 20;
  const platform = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform;
  const rowHeight = platform === "android" ? 48 : 44;
  const navH = Math.max(statusBar + rowHeight, capsule.bottom + (capsule.top - statusBar));
  const safe = win.safeArea ? win.screenHeight - win.safeArea.bottom : 0;
  const side = 16;
  return {
    w: win.windowWidth - side * 2,
    h: win.windowHeight - navH - safe - 32 - (extra || 0),
    rpx: win.windowWidth / 750,
  };
}

function goCat(id) {
  if (id) wx.navigateTo({ url: `/pages/genealogy/detailCat/detailCat?cat_id=${id}` });
}

// 一块数字牌：图标 + 大数字 + 小标签
function stat(key, icon, num, label) {
  return { key, icon, num, label, fx: "" };
}

// 改某块数字牌的数字；bump 为真时让数字跳一下（先清掉再加，连续触发也能重播）
function setStat(page, key, num, bump) {
  const i = page.data.stats.findIndex((s) => s.key === key);
  if (i < 0) return;
  if (!bump) {
    page.setData({ [`stats[${i}].num`]: num });
    return;
  }
  page.setData({ [`stats[${i}].num`]: num, [`stats[${i}].fx`]: "" }, () => page.setData({ [`stats[${i}].fx`]: "st-bump" }));
}

export { R, clock, stat, setStat, baseData, loadBest, showBest, start, timer, finish, backToReady, boardBox, goCat };
