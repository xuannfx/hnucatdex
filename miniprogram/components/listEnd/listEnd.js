import { catLeg } from "../../utils/coats";
import { randomInt } from "../../utils/utils";

Component({
  properties: {
    colour: String,
    empty: Boolean,
    text: String,   // 不写就用默认文案
  },
  lifetimes: {
    attached() {
      // 榜单没有指定猫咪，创建时选一次，避免列表更新时反复换图。
      const choices = ['狸花', '三花', '纯橘', '奶牛', '橘白', '彩狸', '玳瑁'];
      this.setData({ fallback: catLeg(choices[randomInt(0, choices.length)]) });
    },
  },
  observers: {
    'colour, empty'(colour, empty) {
      this.setData({ image: empty ? catLeg('其它') : (colour ? catLeg(colour) : '') });
    },
  },
});
