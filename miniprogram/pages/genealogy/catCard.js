import config from "../../config";
import { getAvatar, getVisitedDate } from "../../utils/cat";
import { getCatCommentCount } from "../../utils/comment";
import { formatShortDate } from "../../utils/utils";
import { isManagerAsync, checkCanUpload, checkCanComment, checkCanRating, getUserInfo } from "../../utils/user";

const app = getApp();
const waitingStatus = config.cat_status_adopt.indexOf(config.cat_status_adopt_target);
export const waitingQuery = { adopt: waitingStatus, deleted: { $ne: 1 } };
export const waitingSort = { mphoto: -1, _id: 1 };

export const cardData = {
  text_cfg: config.text,
  adopt_desc: config.cat_status_adopt.map((name, i) => i === waitingStatus ? '待领养' : name),
  hasMenu: false,
  cardMenu: null
};

export function prepareCat(cat) {
  cat.photo = undefined;
  cat.traits_string = [].concat(cat.characteristics || []).filter(Boolean).join('，');
  cat.mphoto_new = false;
  if (cat.mphoto) {
    const modified = new Date(cat.mphoto);
    const today = new Date();
    cat.mphoto_new = today - modified < 7 * 86400000 && !(getVisitedDate(cat._id) >= modified);
    cat.mphoto_ago = formatShortDate(modified, today);
  }
  return cat;
}

export const cardMethods = {
  async loadCardMenu() {
    try {
      const [manager, upload, comment, rating] = await Promise.all([
        isManagerAsync(), checkCanUpload(), checkCanComment(), checkCanRating()
      ]);
      const actions = [];
      if (upload) actions.push({ name: '上传喵照', icon: 'icon-photo-plus', path: 'genealogy/addPhoto/addPhoto' });
      if (comment) actions.push({ name: config.text.detail_cat.label_comment_board, icon: 'icon-note', path: 'genealogy/commentBoard/commentBoard' });
      if (rating) actions.push({ name: '我要评分', icon: 'icon-star', path: 'genealogy/detailCat/ratingDetail/ratingDetail' });
      if (manager) actions.push({ name: '管理猫咪', icon: 'icon-edit', path: 'manage/catManage/catManage', manage: true });
      this.cardActions = actions;
      this.setData({ hasMenu: actions.length > 0 });
    } catch (error) {
      console.warn('检查卡片操作权限失败', error);
    }
  },

  showCatMenu(e) {
    const index = e.currentTarget.dataset.index;
    const cat = this.data.cats[index];
    const actions = this.cardActions;
    if (!cat || !actions?.length) return;

    const { windowWidth, windowHeight, safeArea } = wx.getWindowInfo();
    const rpx = windowWidth / 750;
    const nav = this.jsData;
    const top = nav ? (nav.navCollapsed ? nav.navBottom : nav.searchBottom)
      : wx.getMenuButtonBoundingClientRect().bottom;
    const bottom = Math.min(windowHeight, safeArea?.bottom || windowHeight) - (nav ? 160 : 16) * rpx;
    const width = 332 * rpx;
    const height = actions.length * 96 * rpx;
    const edge = 24 * rpx;
    const open = (anchorX, start, end, gap, fromTouch = false) => {
      const left = anchorX - (fromTouch ? width / 2 : width);
      const x = Math.max(edge, Math.min(left, windowWidth - width - edge));
      const above = start - gap - height;
      const below = end + gap;
      const opensUp = (fromTouch && above >= top) || below + height > bottom;
      const y = opensUp ? above : below;
      const originX = Math.max(0, Math.min(width, anchorX - x));
      this.setData({ cardMenu: {
        show: true, catId: cat._id, actions, x,
        origin: `${originX}px ${opensUp ? 'bottom' : 'top'}`,
        y: Math.max(top, Math.min(y, bottom - height))
      } });
    };

    // 长按跟随手指，点击省略号则贴着按钮右缘。
    const touch = e.touches?.[0] || e.changedTouches?.[0];
    if (e.type === 'longpress' && touch) {
      open(touch.clientX, touch.clientY, touch.clientY, 40 * rpx, true);
      return;
    }
    wx.createSelectorQuery().select(`#card-more-${index} .photo-chip`).boundingClientRect(rect => {
      if (rect && this.data.cats[index]?._id === cat._id) {
        open(rect.right, rect.top, rect.bottom, 12 * rpx);
      }
    }).exec();
  },

  stopMenuScroll() {},

  closeCatMenu() {
    this.setData({ 'cardMenu.show': false });
  },

  async selectCatAction(e) {
    const { catId, actions } = this.data.cardMenu;
    const action = actions[e.currentTarget.dataset.index];
    this.closeCatMenu();
    if (action.manage && !(await isManagerAsync())) return;
    wx.navigateTo({ url: `/pages/${action.path}?cat_id=${catId}${action.manage ? '&activeTab=info' : ''}` });
  },

  clickCatCard(e) {
    const index = e.currentTarget.dataset.index;
    const cat = this.data.cats[index];
    if (!cat) return;
    if (cat.mphoto_new) this.setData({ [`cats[${index}].mphoto_new`]: false });
    this.toDetailPage(cat._id, cat);
  },

  toDetailPage(cat_id, cat) {
    app.globalData.pendingCatDetail = cat ? { cat, ts: Date.now() } : null;
    wx.navigateTo({ url: `/pages/genealogy/detailCat/detailCat?cat_id=${cat_id}` });
  },

  // 只补本页卡片的数据，筛选结果改变后丢弃已过期的请求。
  async loadCatsPhoto(cats, offset) {
    const updates = {};
    await Promise.all(cats.map(async (cat, i) => {
      try {
        const photo = await getAvatar(cat._id, { bestOnly: true });
        if (!photo) return;
        updates[`cats[${offset + i}].photo`] = photo;
        if (!photo.userInfo) {
          photo.userInfo = (await getUserInfo(photo._openid)).userInfo;
        }
        updates[`cats[${offset + i}].comment_count`] = await getCatCommentCount(cat._id);
      } catch (error) {
        console.warn('卡片数据加载失败', error);
      }
    }));
    if (Object.keys(updates).length && cats.every((c, i) => this.data.cats[offset + i]?._id === c._id)) {
      this.setData(updates);
    }
  }
};
