import { getCatItemMulti, getAvatar } from "../../utils/cat";
import { likeCheck, likeAdd } from "../../utils/inter";
import { signCosUrl, downloadFile } from "../../utils/common";
import config from "../../config";
import { formatShortDate } from "../../utils/utils";
import { getUser, fillUserInfo } from "../../utils/user";
import api from "../../utils/cloudApi";
import { refreshAchievements } from "../../utils/achievement";
import { createGalleryFeed } from "../../utils/galleryFeed";

const app = getApp();

// 一次取多少张（选图规则在 utils/galleryFeed.js：新图多、老图穿插、同一只猫不挨着）
const BATCH = 40;
// 关注上限，同猫详情页、喵友圈
const MAX_FOLLOW_CATS = 30;
// 离末尾还剩几张时预先抽下一批，翻到底之前就接上
const PRELOAD_AHEAD = 6;
// 第一次进来时提示可以上滑：停多久出现、动完多久自己消失、记在本地的键
const HINT_DELAY = 500;
const HINT_STAY = 2400; // 和全站 toast 一样停 2.4 秒；手指拨两轮（200ms 延迟 + 2 × 1100ms）刚好做完
const HINT_KEY = 'gallery-swipe-hint-seen';
// 双击点赞的判定间隔（ms）
const DOUBLE_TAP_MS = 280;

// 喵影：一屏一张、上下刷的随机照片流（同 Reels 的形态）。
// 和榜单的分工：榜单一屏很多张、按赞数挑着看；这里每张独占一屏、随机顺序，冷门的猫和照片也有完整的注意力。
Page({
  jsData: {
    items: [],      // 已加载的全部照片，下标就是 swiper 的第几屏
    feed: null,     // 选图器，见 utils/galleryFeed.js
    cats: {},       // cat_id → 猫档案
    avatars: {},    // cat_id → 头像缩略图
    fetching: false,
    liking: false,
    lastTap: 0,
  },
  data: {
    loading: true,
    // swiper 的每一屏：照片 + 这张的猫和点赞信息。信息跟着照片放在同一屏里，上下刷时整屏一起走
    slides: [],
    current: 0,
    hint: '',       // 上滑提示：'' 不显示 / 'show' 出现 / 'hide' 淡出
    poster: { cat: null, img: null }, // 「分享喵ID」卡片用的猫和照片
    follows: null,  // 已关注的猫 { cat_id: true }；没拿到时为 null，关注按钮先不出来，免得「关注」闪成「已关注」
    noMore: false,
    chrome: { top: 24, size: 32, left: 7, safeBottom: 0 },
  },

  onLoad() {
    const cap = wx.getMenuButtonBoundingClientRect();
    const win = wx.getWindowInfo();
    const safeBottom = win.safeArea ? Math.max(0, win.windowHeight - win.safeArea.bottom) : 0;
    // 返回按钮和胶囊同一行、同样大小，到屏幕边的距离对称
    this.setData({ chrome: { top: cap.top, size: cap.height, left: win.windowWidth - cap.right, safeBottom } });
    this.reload();
  },

  onShareAppMessage() {
    const it = this.jsData.items[this.data.current] || this.jsData.items[0] || {};
    return {
      title: config.text.app_name + ' · 喵影',
      path: '/pages/gallery/gallery',
      ...(it.thumb ? { imageUrl: it.thumb } : {})
    };
  },
  onShareTimeline() {
    const shared = this.onShareAppMessage();
    return { title: shared.title, query: '', ...(shared.imageUrl ? { imageUrl: shared.imageUrl } : {}) };
  },

  goBack() {
    // 从分享卡片直接打开时没有上一页，回喵友圈
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/followFeed/followFeed' }) });
  },

  async reload() {
    this.jsData.items = [];
    if (!this.jsData.feed) this.jsData.feed = createGalleryFeed();
    else this.jsData.feed.reset();
    this.setData({ loading: true, slides: [], current: 0, noMore: false });
    await this.loadMore();
    this.setData({ loading: false });
    this.onSlide(0);
    this.maybeShowHint();
  },

  async loadMore() {
    const js = this.jsData;
    if (js.fetching || this.data.noMore) return;
    js.fetching = true;
    try {
      let fresh;
      try {
        fresh = await js.feed.next(BATCH);
      } catch (e) {
        // 网络失败不算看完，下次滑到底再试
        console.warn('[gallery] 照片加载失败', e);
        return;
      }
      if (!fresh.length) {
        this.setData({ noMore: true });
        return;
      }
      const items = await this.buildItems(fresh);
      const updates = {};
      let n = js.items.length;
      for (const it of items) {
        js.items.push(it);
        const cat = js.cats[it.cat_id];
        updates[`slides[${n}]`] = {
          k: n,
          thumb: it.thumb,
          full: it.full,
          cat_id: cat ? it.cat_id : '',
          name: cat ? cat.name : '',
          avatar: js.avatars[it.cat_id] || '',
          place: cat ? `${cat.campus || ''}${cat.area || ''}` : '',
          time: it.time,
          by: it.by,
          likes: it.likes,
          liked: false,
        };
        n++;
      }
      this.setData(updates);
    } finally {
      js.fetching = false;
    }
  },

  async buildItems(photos) {
    const js = this.jsData;
    const newCatIds = [];
    for (const p of photos) {
      if (p.cat_id && !js.cats[p.cat_id] && newCatIds.indexOf(p.cat_id) < 0) newCatIds.push(p.cat_id);
    }
    if (newCatIds.length) {
      try {
        const [cats, avatars] = await Promise.all([getCatItemMulti(newCatIds), getAvatar(newCatIds)]);
        newCatIds.forEach((id, i) => {
          if (cats && cats[i]) js.cats[id] = cats[i];
          const a = avatars && avatars[i];
          if (a) js.avatars[id] = a.photo_compressed || a.photo_id || '';
        });
      } catch (e) {
        console.warn('[gallery] 猫档案加载失败', e);
      }
    }

    // 拍摄者：同榜单，优先照片上填的署名，没有就用上传者的昵称
    try {
      await fillUserInfo(photos, '_openid', 'userInfo');
    } catch (e) {
      console.warn('[gallery] 拍摄者加载失败', e);
    }

    const items = [];
    for (const p of photos) {
      const thumb = await signCosUrl(p.photo_compressed || p.photo_id);
      if (!thumb) continue;
      items.push({
        id: p._id,
        thumb,
        // 一屏一张看得清，用原图；压缩图先垫着，原图到了盖上去
        full: (await signCosUrl(p.photo_id)) || thumb,
        cat_id: p.cat_id || '',
        likes: Number(p.like_count) || 0,
        liked: false,
        // 时间和喵友圈一样用上传时间的相对格式（刚刚 / N 天前 / M月d日）
        time: formatShortDate(p.create_date),
        // 有些照片的署名是空格，要先去掉空白再判断
        by: (p.photographer || '').trim() || (p.userInfo && p.userInfo.nickName) || '',
        // 带水印的原图，查看原图和保存都用它（同喵友圈、榜单的大图），用到时再签名
        mark: p.photo_watermark || p.photo_id || '',
        // 原始照片记录，生成喵ID卡片要用
        photo: p,
      });
    }
    return items;
  },

  // 只提示一次：出现就记下，不管用户滑没滑
  maybeShowHint() {
    if (this.data.slides.length < 2 || wx.getStorageSync(HINT_KEY)) return;
    wx.setStorageSync(HINT_KEY, 1);
    this.jsData.hintTimer = setTimeout(() => {
      if (this.data.current !== 0) return;
      this.setData({ hint: 'show' });
      this.jsData.hintTimer = setTimeout(() => this.hideHint(), HINT_STAY);
    }, HINT_DELAY);
  },

  hideHint() {
    clearTimeout(this.jsData.hintTimer);
    if (this.data.hint !== 'show') return;
    this.setData({ hint: 'hide' });
    this.jsData.hintTimer = setTimeout(() => this.setData({ hint: '' }), 300);
  },

  onUnload() {
    clearTimeout(this.jsData.hintTimer);
  },

  onSwipe(e) {
    this.hideHint();
    const i = e.detail.current;
    this.setData({ current: i });
    this.onSlide(i);
    if (i >= this.jsData.items.length - PRELOAD_AHEAD) this.loadMore();
  },

  onSlide(i) {
    this.checkLiked(i);
    this.loadFollows();
  },

  // 关注列表只拿一次（和是否已赞一样，看到第一张时才查）
  async loadFollows() {
    if (this.data.follows || this.jsData.loadingFollows) return;
    this.jsData.loadingFollows = true;
    try {
      const user = await getUser({ nocache: true });
      const follows = {};
      ((user && user.followCats) || []).forEach((id) => { follows[id] = true; });
      this.setData({ follows });
    } catch (e) {
      // 拿不到就不显示关注按钮
    } finally {
      this.jsData.loadingFollows = false;
    }
  },

  // 关注 / 取关这只猫，写法同喵友圈推荐卡：先切按钮，失败再切回来。同一只猫的其他照片跟着变
  async toggleFollow(e) {
    const catId = e.currentTarget.dataset.catId;
    const follows = this.data.follows;
    if (!catId || !follows || this.jsData.following) return;
    const unfollow = !!follows[catId];
    if (!unfollow && Object.keys(follows).filter((k) => follows[k]).length >= MAX_FOLLOW_CATS) {
      wx.showModal({
        title: '关注已满',
        content: `最多关注 ${MAX_FOLLOW_CATS} 只猫猫，请到关于页-个人中心管理已关注的猫猫。`,
      });
      return;
    }
    this.jsData.following = true;
    // 猫 id 以数字开头，不能拼进 setData 的路径，整个对象换掉
    const set = (v) => this.setData({ follows: { ...this.data.follows, [catId]: v } });
    set(!unfollow);
    try {
      const res = await api.updateFollowCats({ updateCmd: unfollow ? 'del' : 'add', catId });
      if (!res) throw new Error('updateFollowCats 返回空');
      if (!unfollow) refreshAchievements();
    } catch (err) {
      console.error('[gallery] 关注失败', err);
      set(unfollow);
      wx.showToast({ title: unfollow ? '取消失败，稍后再试' : '关注失败，稍后再试', icon: 'none' });
    } finally {
      this.jsData.following = false;
    }
  },

  // 双击照片点赞（同 Reels），右下角的点赞组件会播放动画。单击不做别的事，所以不用等双击判定，没有延迟代价
  onPhotoTap() {
    const now = Date.now();
    if (now - this.jsData.lastTap < DOUBLE_TAP_MS) {
      this.jsData.lastTap = 0;
      this.likePhoto();
    } else {
      this.jsData.lastTap = now;
    }
  },

  // 是否已赞只在看到这张时查：喵影是公开页，批量查会把没登录的访客拉进登录流程
  async checkLiked(i) {
    const it = this.jsData.items[i];
    if (!it || !it.id || it.liked || it.likeChecked) return;
    it.likeChecked = true;
    try {
      const liked = (await likeCheck([it.id]))[0];
      if (liked) {
        it.liked = true;
        this.setData({ [`slides[${i}].liked`]: true });
      }
    } catch (e) {
      // 查不到就按未赞显示，点的时候后端还会再判一次
    }
  },

  async likePhoto() {
    const i = this.data.current;
    const it = this.jsData.items[i];
    if (!it || it.liked || this.jsData.liking) return;
    this.jsData.liking = true;
    try {
      const ok = await likeAdd(it.id, 'photo');
      it.liked = true;
      if (ok) it.likes = (it.likes || 0) + 1;
      this.setData({ [`slides[${i}].liked`]: true, [`slides[${i}].likes`]: it.likes });
      if (!ok) wx.showToast({ title: '已经赞过啦', icon: 'none' });
    } catch (err) {
      console.error('[gallery] 点赞失败', err);
      wx.showToast({ title: '点赞失败，稍后再试', icon: 'none' });
    } finally {
      this.jsData.liking = false;
    }
  },

  // 右下角「更多」：查看原图、保存到相册。都用带水印的原图（同喵友圈、榜单）；
  // 查看原图用系统的图片预览，可以缩放，长按自带转发和收藏
  openMore() {
    const it = this.jsData.items[this.data.current];
    if (!it) return;
    wx.showActionSheet({
      // 顺序和名字同猫详情页看大图的底栏：查看原图、分享喵ID，再加保存
      itemList: ['查看原图', '分享喵ID', '保存到相册', '反馈照片问题'],
      success: async (res) => {
        if (res.tapIndex === 1) {
          this.showPoster(it);
          return;
        }
        if (res.tapIndex === 3) {
          // 带上猫和这张照片去信息反馈页，管理员处理时能看到是哪张
          const q = [it.cat_id ? 'cat_id=' + it.cat_id : '', 'photo_id=' + it.id].filter(Boolean).join('&');
          wx.navigateTo({ url: '/pages/genealogy/feedbackDetail/feedbackDetail?' + q });
          return;
        }
        const url = await this.markUrl(it);
        if (res.tapIndex === 0) wx.previewImage({ urls: [url], current: url });
        else if (res.tapIndex === 2) this.saveToAlbum(url);
      },
    });
  },

  // 生成这只猫的喵ID卡片，封面用这张照片（同猫详情页看大图的「分享喵ID」）
  showPoster(it) {
    const cat = this.jsData.cats[it.cat_id];
    if (!cat || !it.photo) {
      wx.showToast({ title: '这张照片没有对应的猫', icon: 'none' });
      return;
    }
    // 卡片直接画照片地址，给它已经签过名的地址
    const img = { ...it.photo, photo_compressed: it.thumb, photo_id: it.full, photographer: it.by };
    this.setData({ poster: { cat, img } }, () => {
      const poster = this.selectComponent('#posterComponent');
      if (poster) poster.startDrawing();
    });
  },

  async markUrl(it) {
    if (!it.markSigned) {
      it.markSigned = (it.mark && (await signCosUrl(it.mark))) || it.full;
    }
    return it.markSigned;
  },

  async saveToAlbum(url) {
    wx.showLoading({ title: '正在保存', mask: true });
    let res = null;
    try {
      res = await downloadFile(url);
    } catch (e) {
      console.warn('[gallery] 下载原图失败', e);
    }
    wx.hideLoading();
    if (!res || !res.tempFilePath) {
      wx.showToast({ title: '保存失败，稍后再试', icon: 'none' });
      return;
    }
    wx.saveImageToPhotosAlbum({
      filePath: res.tempFilePath,
      success: () => wx.showToast({ title: '已保存到相册', icon: 'success' }),
      fail: (err) => {
        // 用户之前拒绝过相册权限：引导去设置里打开
        if (/auth/.test(err.errMsg || '')) {
          wx.showModal({
            title: '需要相册权限',
            content: '去设置里允许保存到相册',
            confirmText: '去设置',
            success: (r) => { if (r.confirm) wx.openSetting(); },
          });
        } else if (!/cancel/.test(err.errMsg || '')) {
          wx.showToast({ title: '保存失败，稍后再试', icon: 'none' });
        }
      },
    });
  },

  toCatDetail(e) {
    const cat_id = e.currentTarget.dataset.catId;
    if (!cat_id) return;
    wx.navigateTo({ url: '/pages/genealogy/detailCat/detailCat?cat_id=' + cat_id });
  },
});
