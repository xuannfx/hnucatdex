// miniprogram/pages/joy/joy.js —— 猫乐园：小游戏 → 科普 → 公告
import { text as text_cfg, science_imgs } from "../../config";
import { signCosUrl } from "../../utils/common";
import { formatShortDate } from "../../utils/utils";
import { showTab, tabBarOnScroll, navTitleOnScroll } from "../../utils/page";
import { checkCanJoy } from "../../utils/user";
import { gameOp } from "../../utils/cloudApi";

const R = require("../../utils/gameRules.js");

const app = getApp();
// 科普分类，顺序与 sciDetail 的 cates、config.science_imgs 一一对应
const SCI_CATES = ["猫咪救助", "撸猫指南", "猫咪领养", "猫咪喂养", "猫咪健康"];
// 这么多天内发的公告算「新」，在页面最上面露一条
const FRESH_NEWS_DAYS = 14;

// 四个小游戏都在 pages/game 分包里，成绩存在云端 game_best。
// modes 列出该游戏的全部难度档，取其中最高的一局展示。
const GAMES = [
  {
    id: "guess",
    title: "猜猜我是谁",
    icon: "/pages/public/images/info/btn/guess.svg",
    path: "/pages/game/guess/guess",
    modes: ["sprint", "challenge"],
  },
  {
    id: "match3",
    title: "猫咪消消乐",
    path: "/pages/game/match3/match3",
    modes: ["matchClassic", "matchEndless", "match3", "matchTimed"],
  },
  {
    id: "memory",
    title: "记忆翻牌",
    icon: "/pages/public/images/info/btn/memory.svg",
    path: "/pages/game/memory/memory",
    modes: ["memory6", "memory8", "memory12"],
  },
  {
    id: "merge",
    title: "合成咪",
    icon: "/pages/public/images/info/btn/merge.svg",
    path: "/pages/game/merge/merge",
    modes: ["merge"],
  },
];

const share_text = text_cfg.app_name + " · 猫乐园";

// 卡片上的「纪录」：取玩过的最高难度，写成「难度名 · 成绩」，难度名和准备页的选项一致
const LEVELS = ["轻松", "进阶", "挑战"];

function bestScore(modes, list) {
  // 消消乐的四种玩法没有难度顺序，展示最近刷新的纪录。
  if (list.includes("match3")) {
    const updated = key => modes[key] ? new Date(modes[key].at).getTime() || 0 : 0;
    list = list.slice().sort((a, b) => updated(a) - updated(b));
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const mode = list[i];
    const row = modes[mode];
    if (!row || row.rulesVersion !== R.versionFor(mode)) continue;
    if (mode === "challenge") return `闯关 · ${row.correct} 题`;
    if (mode === "sprint") return `限时 · ${row.correct}/10`;
    if (mode === "matchEndless") return `无尽 · 单步 ${row.bestStep} 分`;
    if (mode === "matchClassic") return `经典 · ${row.score} 分`;
    if (mode === "matchTimed") return `限时 · ${row.score} 分`;
    if (mode === "match3") return `限步 · ${row.score} 分`;
    if (mode === "merge") return `${row.score} 分`;
    return `${LEVELS[i]} · ${row.moves} 轮`;
  }
  return "";
}

Page({
  data: {
    games: [],
    sciCates: SCI_CATES.map(name => ({ name, img: "" })),
    sciCurrent: 0,
    freshNews: null,
    pinnedNews: null,
    latestDate: "",
  },

  onLoad() {
    this.setData({ games: GAMES.map(game => ({ ...game, best: 0 })) });
    this.loadSciCovers();
    this.loadLatestNews();
  },

  async loadSciCovers() {
    const imgs = await Promise.all(science_imgs.map(url => signCosUrl(url).catch(() => "")));
    this.setData({ sciCates: SCI_CATES.map((name, i) => ({ name, img: imgs[i] || "" })) });
  },

  // 最新一条：14 天内发的才在顶部露横幅，底部入口显示它的日期。
  // 弹窗公告（管理员勾了「首页弹窗」的那条）：长期有效的说明，常驻在底部公告区；
  // 它本身就是新发的、已经在顶部横幅里时，底部不再重复
  async loadLatestNews() {
    const db = app.cloud.db.collection("news");
    const opts = { sort: { date: -1 }, limit: 1, projection: { title: 1, date: 1 } };
    try {
      const [latestRes, pinnedRes] = await Promise.all([
        db.find({}, opts),
        db.find({ setNewsModal: true }, opts),
      ]);
      const brief = n => n && { _id: n._id, title: n.title, sdate: formatShortDate(n.date) };
      const latest = latestRes.result && latestRes.result[0];
      const pinned = pinnedRes.result && pinnedRes.result[0];
      const fresh = latest && Date.now() - new Date(latest.date).getTime() < FRESH_NEWS_DAYS * 86400000;
      const freshNews = fresh ? brief(latest) : null;
      this.setData({
        latestDate: latest ? formatShortDate(latest.date) : "",
        freshNews,
        pinnedNews: pinned && !(freshNews && freshNews._id === pinned._id) ? brief(pinned) : null,
      });
    } catch (e) {
      console.warn("[joy] 读取公告失败", e);
    }
  },

  async onShow() {
    showTab(this);
    // 分享链接可以绕过底栏直接进本页，这里再判一次
    if (!await checkCanJoy()) {
      wx.switchTab({ url: "/pages/genealogy/genealogy" });
      return;
    }
    this.refreshBestScores();
  },

  // 每次回到本页（含从游戏里退出）都从云上重新读一次，不在本地存分
  async refreshBestScores() {
    const jsData = this.jsData || (this.jsData = {});
    if (jsData.fetching) return;
    jsData.fetching = true;
    const seq = (jsData.seq || 0) + 1;
    jsData.seq = seq;

    try {
      const res = await gameOp({ op: "myBest" });
      // 连点 tab 可能连发几次请求，只认最后一次
      if (jsData.seq !== seq) return;
      const modes = (res && res.modes) || {};
      this.setData({
        games: this.data.games.map(game => ({
          ...game,
          best: bestScore(modes, game.modes),
        })),
      });
    } catch (e) {
      console.warn("[joy] 读取最佳成绩失败", e);
    } finally {
      jsData.fetching = false;
    }
  },

  goNewsList() {
    wx.navigateTo({ url: "/pages/joy/newsList/newsList" });
  },

  goNewsDetail(e) {
    const id = e.currentTarget.dataset.id;
    if (!id) return;
    wx.navigateTo({ url: `/pages/joy/detailNews/detailNews?news_id=${id}` });
  },

  onSciChange(e) {
    this.setData({ sciCurrent: e.detail.current });
  },

  goScience(e) {
    const index = Number(e.currentTarget.dataset.index) || 0;
    wx.navigateTo({ url: `/pages/joy/sciDetail/sciDetail?cate=${index}` });
  },

  openGame(e) {
    const path = (e.currentTarget.dataset || {}).path;
    if (!path) return;
    wx.navigateTo({
      url: path,
      fail: (err) => {
        console.warn("[game] 打开小游戏失败", err);
        wx.showToast({ title: "暂时进不去，稍后再试", icon: "none" });
      },
    });
  },

  onPageScroll(e) {
    tabBarOnScroll(this, e.scrollTop);
    navTitleOnScroll(this, e.scrollTop);
  },

  onShareAppMessage() {
    return {
      title: share_text,
      path: "/pages/joy/joy",
    };
  },

  onShareTimeline() {
    return { title: share_text };
  },
});
