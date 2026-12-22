import { cardData, cardMethods, prepareCat, waitingQuery, waitingSort } from "../../genealogy/catCard";
import { getPhotoPopWeight } from "../../../utils/page";

const app = getApp();

Page({
  ...cardMethods,
  data: {
    ...cardData,
    cats: [],
    catsMax: null,
    loading: false,
    loadnomore: false,
    failed: false
  },

  onLoad() {
    this.loadCardMenu();
    this.loadMore();
  },

  onReachBottom() {
    this.loadMore();
  },

  async loadMore() {
    const offset = this.data.cats.length;
    if (this.data.loading || (this.data.catsMax !== null && offset >= this.data.catsMax)) return;
    this.setData({ loading: true, failed: false });
    try {
      const db = app.cloud.db.collection('cat');
      if (this.data.catsMax === null) {
        const [{ result: catsMax }, photoPopWeight] = await Promise.all([
          db.count(waitingQuery), getPhotoPopWeight()
        ]);
        this.setData({ catsMax, photoPopWeight });
        if (!catsMax) return;
      }
      const { result: cats } = await db.find(waitingQuery, { sort: waitingSort, skip: offset, limit: 10 });
      if (cats.length < 10) this.setData({ catsMax: offset + cats.length });
      cats.forEach(prepareCat);
      this.setData({ cats: this.data.cats.concat(cats) });
      await this.loadCatsPhoto(cats, offset);
    } catch (error) {
      console.warn('待领养列表加载失败', error);
      this.setData({ failed: true });
    } finally {
      const { cats, catsMax } = this.data;
      this.setData({ loading: false, loadnomore: catsMax !== null && cats.length >= catsMax });
    }
  }
});
