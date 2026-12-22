// 只为后台配置的花色匹配插图，不改变筛选查询中的原名。
const images = {
  狸花: "/pages/public/images/catLeg/lihua.svg",
  彩狸: "/pages/public/images/catLeg/torbie.svg",
  简州: "/pages/public/images/catLeg/jianzhou.svg",
  三花: "/pages/public/images/catLeg/calico.svg",
  玳瑁: "/pages/public/images/catLeg/tortoiseshell.svg",
  雀色: "/pages/public/images/catLeg/que.svg",
  纯橘: "/pages/public/images/catLeg/orange.svg",
  橘白: "/pages/public/images/catLeg/orange-white.svg",
  奶牛: "/pages/public/images/catLeg/cow.svg",
  黑: "/pages/public/images/catLeg/black.svg",
  白: "/pages/public/images/catLeg/white.svg",
  蓝猫: "/pages/public/images/catLeg/blue.svg",
  暹罗: "/pages/public/images/catLeg/siamese.svg",
  银虎斑: "/pages/public/images/catLeg/silver.svg",
  其它: "/pages/public/images/catLeg/unknown.svg",
};
const aliases = { 简州猫: "简州", 雀猫: "雀色", 橘猫: "纯橘", 黑猫: "黑", 白猫: "白", 纯白: "白" };

export function catLeg(colour) {
  return images[aliases[colour] || colour] || images.其它;
}

// 探头猫（components/peekCat）的花色名 → 同花色的屁股图
const coats = {
  tabby: "纯橘", calico: "三花", "brown-tabby": "狸花", cow: "奶牛",
  "orange-white": "橘白", tortoiseshell: "玳瑁", black: "黑", white: "白",
};
export const PEEK_COATS = Object.keys(coats);

export function catLegOfCoat(coat) {
  return catLeg(coats[coat]);
}
