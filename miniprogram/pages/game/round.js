// 四个在用的游戏共用一份生命周期。磁盘只存恢复所需的数据，成绩仍由云端回放。
import { getCurrentUserOpenid, gameOp } from "../../utils/cloudApi";
import { R, loadBest, showBest, start } from "./flow";

function toast(title) {
  wx.showToast({ title, icon: "none" });
}

function available(save) {
  return save && (!save.savedAt || !save.ttl || Date.now() - save.savedAt < save.ttl);
}

function write(page) {
  try {
    wx.setStorageSync(page._key, page._saves);
    return true;
  } catch (e) {
    toast("进度未保存");
    return false;
  }
}

export const round = {
  async onLoad() {
    this.setData({ starting: true });
    this._saves = {};
    loadBest(this);
    await this.loadSaves();
    this.setData({ starting: false });
    this.showReady();
  },

  async loadSaves() {
    const id = await getCurrentUserOpenid();
    if (!id) return;
    const { game, mode } = this.data;
    // 合成沿用已有键，兼容旧方向串。其他游戏每档单独保留一局。
    this._key = game === "merge" ? "merge-v" + R.versionFor(mode) + "-" + id : "game-" + game + "-" + id;
    try {
      this._saves = wx.getStorageSync(this._key) || {};
    } catch (e) {
      this._key = null;
      return toast("进度读取失败");
    }
    const latest = Object.keys(this._saves).filter(k => R.MODES[k]?.game === game && available(this._saves[k]))
      .sort((a, b) => this._saves[b].savedAt - this._saves[a].savedAt)[0];
    if (latest) this.setData({ mode: latest });
  },

  showReady() {
    const save = this._saves[this.data.mode];
    this.setData({ resume: available(save) ? save.summary || save.score + " 分" : "" });
    showBest(this);
  },

  onModeChange(e) {
    this.setData({ mode: e.detail.mode });
    this.showReady();
  },

  onShow() { this._hidden = false; },
  onHide() {
    this._hidden = true;
    // 已配完或无路可走时，跳过最后的动画，避免退出后回到倒数第二步。
    if (this._ending && this.data.phase === "playing") return this.end(false, true);
    this.onPause();
  },
  onUnload() {
    if (!this._hidden) this.onHide();
    this._unloaded = true;
    this.stop();
  },

  // 左滑返回 / 安卓返回键：对局中先暂停弹菜单；暂停时再返回 = 保存并退出；结算后返回准备页
  onBackGesture() {
    if (this.data.phase === "over") return this.onBack();
    if (this.data.paused) return this.onExit();
    this.onPause();
  },

  onStart() { return this.openRound(false); },
  onContinue() { return this.openRound(true); },

  async openRound(restore) {
    if (this.data.starting || (this.data.phase !== "ready" && !this.data.paused)) return;
    const { paused } = this.data;
    this.setData({ starting: true });
    try {
      if (!this._key) {
        await this.loadSaves();
        if (!this._key) return toast("没连上，稍后再试");
        this.showReady();
        if (this.data.resume) return;
      }
      const mode = this.data.mode;
      if (paused && !await this.synced()) return;
      const saved = restore && (paused ? this._paused : this._saves[mode]);
      if (restore && !saved) return;
      if (!restore && this.data.resume) {
        const choice = await wx.showModal({
          title: "重新开始？", content: "新的一局会替换上局进度。", confirmText: "重新开始", confirmColor: "#2b211c",
        });
        if (!choice.confirm) return;
      }
      const assets = await this.prepare(saved, paused);
      if (this._unloaded) return;
      const res = saved
        ? await gameOp({ op: "resume", sessionId: saved.sessionId })
        : await start(this, { mode });
      if (this._unloaded || this.data.mode !== mode) return;
      if (!res || !res.ok) {
        if (!saved) return;
        if (!res || res.errMsg !== "bad session") return toast("暂时无法继续，请重试");
        this.clearSave();
        this.leave();
        return toast("上局进度已失效");
      }
      if (!saved) this.clearSave();
      this._session = saved ? saved.sessionId : res.sessionId;
      this._seed = res.seed;
      this._revision = res.revision || 0;
      this._ttl = res.ttl;
      // 强退时云端可能没收到暂停，未确认的间隔按服务端时钟计算。
      if (saved && (mode === "matchTimed" || saved.elapsed == null || res.elapsed - saved.elapsed > 5000)) {
        if (saved.questionMs != null && !res.wasPaused) saved.questionMs += res.elapsed - saved.elapsed;
        saved.elapsed = res.elapsed;
      }
      this._since = Date.now() - (saved ? saved.elapsed : 0);
      this._paused = null;
      this._ending = false;
      this.setData({ paused: false, resume: "", phase: "playing", "result.show": false });
      if (this.play(res, saved, assets) === false) {
        this.clearSave();
        this.leave();
        return toast("上局进度已失效");
      }
      if (this._hidden) this.onPause();
    } catch (e) {
      console.warn("[game] 对局加载失败", e);
      toast("加载失败，请重试");
    } finally {
      this.setData({ starting: false });
    }
  },

  clearSave() {
    if (this._saves[this.data.mode]) {
      delete this._saves[this.data.mode];
      write(this);
    }
    this.setData({ resume: "" });
  },

  saveProgress() {
    if (this.data.phase !== "playing" || this._ending) return;
    const now = Date.now();
    const save = {
      sessionId: this._session, savedAt: now, ttl: this._ttl,
      elapsed: this._paused ? this._paused.elapsed : now - this._since, ...this.snapshot(),
    };
    if (this.data.paused) this._paused = save;
    if (this.data.mode === "sprint" || !this.data.confirmQuit) return;
    this._saves[this.data.mode] = save;
    write(this);
  },

  onPause() {
    if (this.data.phase !== "playing" || this.data.paused || this._ending) return;
    this.setData({ paused: true });
    this.stop();
    this.saveProgress();
    this._pauseRequest = this.pauseCloud();
  },

  async pauseCloud() {
    const sessionId = this._session;
    try {
      if (this._answer) await this._answer;
      const res = await gameOp({ op: "pause", sessionId, revision: this._revision });
      if (this._session !== sessionId) return false;
      if (res && res.ok) return true;
      // 暂停只同步计时，不校验棋盘。一次失败不能替用户丢弃已经保存的对局。
      console.warn("[game] 暂停未确认", this.data.mode, this._revision, res && res.errMsg);
      if (res && res.errMsg === "bad session" && this.data.game !== "match3") {
        this.clearSave();
        this.leave();
        toast("上局进度已失效");
      }
      return false;
    } catch (e) {
      console.warn("[game] 暂停请求失败", this.data.mode, this._revision, e && e.errMsg);
      return false;
    }
  },

  leave() {
    this._session = null;
    this._paused = null;
    this.setData({ phase: "ready", paused: false });
    this.showReady();
  },

  async synced(quiet = false) {
    if (await this._pauseRequest) return true;
    if (!this.data.paused) return false;
    this._pauseRequest = this.pauseCloud();
    if (await this._pauseRequest) return true;
    if (!quiet && this.data.paused) toast("暂停未同步，请重试");
    return false;
  },

  async onExit() {
    if (!this.data.paused || this.data.starting) return;
    this.setData({ starting: true });
    const save = this.data.confirmQuit && this.data.mode !== "sprint";
    // 限时局必须等云端确认暂停，其他消消乐可先存本机。
    const local = this.data.game === "match3" && this.data.mode !== "matchTimed";
    const synced = !save || await this.synced(local);
    this.setData({ starting: false });
    if (!this.data.paused || (!synced && !local)) return;
    if (save && !write(this)) return;
    this.leave();
    if (!synced) toast("已存本机，暂停未同步");
  },

  async onSettle() {
    if (!this.data.paused || this.data.starting) return;
    this.setData({ starting: true });
    const ok = await this.synced();
    this.setData({ starting: false });
    if (!ok) return;
    if (this.data.confirmQuit) return this.end(true);
    this.leave();
  },
};
