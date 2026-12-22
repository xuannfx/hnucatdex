import { coatOf } from "../../utils/coats";

Component({
  properties: {
    coat: { type: String, value: "三花" },   // 花色名，见 utils/coats.js
    side: Boolean,
    drawing: Boolean,
  },
  observers: {
    coat() { this.paint(); },
  },
  lifetimes: {
    attached() { this.paint(); },
  },
  methods: {
    // 颜色以 CSS 变量传给样式，形状由 pattern 对应的类名决定
    paint() {
      const { pattern, base, patches = [base, base], ears = patches, stripe = 'transparent', face = 'transparent', dark, peekEye } = coatOf(this.data.coat);
      const colors = {
        '--fur': base,
        '--ear-left': ears[0],
        '--ear-right': ears[1],
        '--patch-left': patches[0],
        '--patch-right': patches[1],
        '--stripe': stripe,
        '--face': face,
        '--cat-ink': peekEye || (dark ? '#ffd887' : '#2b211c'),
      };
      this.setData({ pattern, colors: Object.keys(colors).map(key => `${key}: ${colors[key]}`).join('; ') });
    },
  },
});
