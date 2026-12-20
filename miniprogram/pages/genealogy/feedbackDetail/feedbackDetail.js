import { getCurrentPath, shareTo } from "../../../utils/utils";
import { getPageUserInfo, checkCanFeedback } from "../../../utils/user";
import { requestNotice, sendNotifyChkFeeedback } from "../../../utils/msg";
import { text as text_cfg } from "../../../config";
import api from "../../../utils/cloudApi";
import { signCosUrl } from "../../../utils/common";
const app = getApp();
Page({
  /**
   * 页面的初始数据
   */
  data: {
    showEdit: false,
    isAuth: false,
    user: {},
    feedbackLength: 0,
    maxlength: 300,
    cat: undefined,
    game: null,     // 从小游戏准备页进来：{ key, name }
    photo: null,    // 从喵影「反馈照片问题」进来时，反馈的是哪张照片 { _id, thumb }
    text_cfg: text_cfg
  },

  /**
   * 生命周期函数--监听页面加载
   */
  onLoad: async function (options) {
    if (options.cat_id != undefined) {
      const { result: catRes } = await app.cloud.db.collection('cat').findOne({ _id: options.cat_id }, { projection: { name: 1, _id: 1 } })
      this.setData({
        cat: catRes
      });
    }

    if (options.game) {
      this.setData({ game: { key: options.game, name: decodeURIComponent(options.game_name || '') || options.game } });
    }

    if (options.photo_id) {
      try {
        const { result: p } = await app.cloud.db.collection('photo').findOne({ _id: options.photo_id }, { projection: { photo_compressed: 1, photo_id: 1 } });
        if (p) this.setData({ photo: { _id: p._id, thumb: await signCosUrl(p.photo_compressed || p.photo_id) } });
      } catch (e) {
        console.warn('[feedbackDetail] 照片加载失败', e);
      }
    }

    // 检查是否可以上传
    this.setData({
      canFeedback: await checkCanFeedback()
    });
  },

  async onShow() {
    await getPageUserInfo(this);
  },

  /**
   * 用户点击右上角分享
   */
  onShareAppMessage: function () {
    const pagesStack = getCurrentPages();
    const path = getCurrentPath(pagesStack);
    const subject = this.data.cat ? this.data.cat.name : (this.data.game ? this.data.game.name : text_cfg.app_name);
    const share_text = `来给${subject}反馈信息 - ${text_cfg.app_name}`;
    return shareTo(share_text, path);
  },

  previewPhoto() {
    const url = this.data.photo && this.data.photo.thumb;
    if (url) wx.previewImage({ urls: [url], current: url });
  },

  getUInfo: function () {
    this.setData({
      showEdit: true
    });
  },
  async onUserInfoUpdated() {
    await getPageUserInfo(this);
  },

  closeEdit: function () {
    this.setData({
      showEdit: false
    });
  },

  bindInput(e) {
    var inputData = e.detail.value;
    var name = e.currentTarget.dataset.name;
    if (name == 'feedbackInfo') {
      this.setData({
        feedbackLength: inputData.length
      })
      return;
    }

    if (name == 'contactInfo') {
      this.setData({
        contactLength: inputData.length
      })
      return;
    }
  },

  async safeCheck(submitData) {
  },

  async bindSubmit(e) {
    var submitData = e.detail.value;
    if (!submitData.feedbackInfo) {
      wx.showToast({
        title: '请填写信息后再提交哦',
        icon: 'none'
      })
      return;
    }
    // 安全检查
    console.log(submitData);
    const checkRes = await api.contentSafeCheck(submitData.feedbackInfo + submitData.contactInfo, "");
    console.log(checkRes);
    if (checkRes) {
      // 检测出问题
      wx.showModal(checkRes);
      return false;
    }

    wx.showLoading({
      title: '正在提交...',
      mask: true,
    })
    var data = {
      openid: this.data.user.openid,
      openDate: api.getDate(),
      feedbackInfo: submitData.feedbackInfo,
      contactInfo: submitData.contactInfo,
      dealed: false,
    };
    if (this.data.cat != undefined) {
      data.cat_id = this.data.cat._id;
      data.cat_name = this.data.cat_name;
    }
    if (this.data.photo) {
      data.photo_id = this.data.photo._id;
    }
    if (this.data.game) {
      data.game = this.data.game.key;
      data.game_name = this.data.game.name;
    }
    const res = await api.curdOp({
      operation: "add",
      collection: "feedback",
      data: data
    });

    console.log("curdOp(add-feedback) result:", res);
    if (!res.ok) {
      console.log('repliable record fail:\n');
      return;
    }
    this.setData({
      feedbackId: res.insertedId
    });
    await this.askNotice();
    wx.hideLoading();
    await sendNotifyChkFeeedback();
    wx.showToast({
      title: '收到你的反馈啦',
      icon: 'success',
      duration: 1000
    })
  },

  async askNotice() {
    let repliable = await requestNotice('feedback'); // 请求订阅消息推送

    const res = await api.curdOp({
      operation: "update",
      collection: "feedback",
      item_id: this.data.feedbackId,
      data: { repliable: repliable },
    });

    console.log("curdOp(feedback-update) result:", res);
    if (res.ok) {
      wx.navigateBack();
    } else {
      console.log('repliable record fail:\n', res);
    }

  },

  async changeAgreement(e) {
    console.log(e);
    const checked = e.detail.value.length > 0;
    this.setData({
      agreementChecked: checked,
    })
  }
})

