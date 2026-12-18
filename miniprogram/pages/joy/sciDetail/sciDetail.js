// 科普：顶部分段切换分类（同榜单、公告页），左右滑也能切；每个分类一页：题图 + 问答
import { text as text_cfg, science_imgs } from "../../../config";
import api from "../../../utils/cloudApi";
import { signCosUrl } from "../../../utils/common";
import { navTitleOnScroll } from "../../../utils/page";

// 数据里的分类名（问答的 cate 字段），顺序与 config.science_imgs 一一对应
const cates = ['猫咪救助', '撸猫指南', '猫咪领养', '猫咪喂养', '猫咪健康'];
// 分段控件上的短名：页面标题已是「科普」，五格放两个字更好认
const tabs = ['救助', '撸猫', '领养', '喂养', '健康'];
const share_text = text_cfg.app_name + ' - ' + text_cfg.science.share_tip;

Page({
  data: {
    tabs,
    active: 0,
    // pages[i]：第 i 类的题图和问答
    pages: cates.map(name => ({ name, img: '', list: [] })),
    loaded: false,
    headerH: 100,
    navScrolled: false,
  },

  async onLoad(options) {
    const active = Math.min(Math.max(Number(options.cate) || 0, 0), cates.length - 1);
    this.setData({ active });

    const [images, res] = await Promise.all([
      Promise.all(science_imgs.map(url => signCosUrl(url).catch(() => ''))),
      api.getAllSci({}).catch(() => []),
    ]);
    const qnas = Array.isArray(res) ? res : [];
    const pages = cates.map((name, i) => ({
      name,
      img: images[i] || '',
      list: qnas.filter(item => item.cate === name).map((item, j) => ({
        key: item._id || `q${j}`,
        question: item.question,
        answer: item.answer,
        open: false,
      })),
    }));
    this.setData({ pages, loaded: true });
  },

  onShareAppMessage() {
    return {
      title: share_text,
      path: `/pages/joy/sciDetail/sciDetail?cate=${this.data.active}`,
    };
  },

  onNavMetrics(e) {
    this.setData({ headerH: e.detail.headerH });
  },

  onListScroll(e) {
    navTitleOnScroll(this, e.detail.scrollTop);
  },

  tapTab(e) {
    this.switchTab(Number(e.currentTarget.dataset.index));
  },

  onSwiperChange(e) {
    if (this.data.navScrolled) this.setData({ navScrolled: false });
    this.switchTab(e.detail.current);
  },

  switchTab(index) {
    if (index === this.data.active) return;
    this.setData({ active: index });
  },

  toggleQna(e) {
    const { page, index } = e.currentTarget.dataset;
    const open = this.data.pages[page].list[index].open;
    this.setData({ [`pages[${page}].list[${index}].open`]: !open });
  },
});
