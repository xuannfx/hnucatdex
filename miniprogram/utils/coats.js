// 花色表：图鉴里所有花色的名字、插画和颜色。鸡腿图、探头猫（components/peekCat）、
// 喵ID 卡（components/poster）都读这一张表。
//
// 加一个花色：
//   1. 复制一张最像的鸡腿图（pages/public/images/catLeg/*.svg），改颜色和里面的 id
//   2. 在 COATS 里加一行
//   3. 发版后到「校区/区域/花色」里加同名选项
//
// 每行的字段：
//   leg      鸡腿图。写完整路径，上传时才不会被当成没用到的文件过滤掉
//   pattern  花纹画法，从下面选一种：
//              plain 纯色　stripes 全身条纹　brow 只有额头几道　mask 两耳往下盖的大色块
//              slant 头顶斜着一片　blaze 两边色块、中间一道白　torbie 条纹加一块橘
//              points 深耳深脸　tortie 玳瑁
//   base     毛底
//   patches  色块 [左, 右]，探头猫按这个左右画；喵ID 卡的左右每只猫不同
//   ears     耳朵 [左, 右]，不写就和色块同色，没有色块就和毛底同色
//   stripe   条纹
//   layouts  喵ID 上带白的猫有哪几种长法，数字是出现的比重（照图鉴里的真猫估的）：
//              muzzle 只有嘴和胸口白　tuxedo 倒 V 白到鼻梁　blaze 白道冲上额头　split 两边盖过眼睛、中间白
//              patch 一边大一边只到耳朵　ears 只有耳朵一圈　cap 头顶一片
//   light    喵ID 上嘴和下巴的浅色，虎斑类用
//   face     脸中间的深色（points 用）
//   eye      喵ID 卡固定的眼睛颜色，不写就每只猫不同；peekEye 探头猫的，不写是墨色
//   dark     深色猫：喵ID 的嘴线、探头猫的眼睛换浅色
//   bg       喵ID 背面的底色
//   accent   喵ID 评分图的颜色
//
// 鸡腿图里的颜色写死在 svg 里，改毛色时要一起改。
export const WHITE = '#fffaf3';
export const BLACK = '#393332';
export const ORANGE = '#ee9a52';

const COATS = {
  狸花: { leg: '/pages/public/images/catLeg/lihua.svg', pattern: 'stripes', base: '#bca58b', stripe: '#705746', light: '#ddcfbc', bg: '#c3d3a4', accent: '#7d5c42' },
  彩狸: { leg: '/pages/public/images/catLeg/torbie.svg', pattern: 'torbie', base: '#b29780', patches: [ORANGE, '#b29780'], stripe: '#594338', light: '#d8c8b8', bg: '#b9cfc4', accent: '#c56b30' },
  狸白: { leg: '/pages/public/images/catLeg/libai.svg', pattern: 'blaze', base: WHITE, patches: ['#b99a71', '#b99a71'], stripe: '#564438', layouts: { blaze: 3, tuxedo: 3, muzzle: 2, patch: 1, ears: 1 }, bg: '#bdd0de', accent: '#7a5c38' },
  三花: { leg: '/pages/public/images/catLeg/calico.svg', pattern: 'mask', base: WHITE, patches: [ORANGE, BLACK], layouts: { split: 3, patch: 2, ears: 2, blaze: 2, tuxedo: 1 }, bg: '#bcd0b4', accent: '#d9772b' },
  玳瑁: { leg: '/pages/public/images/catLeg/tortoiseshell.svg', pattern: 'tortie', base: BLACK, patches: [ORANGE, '#c96d38'], ears: [ORANGE, BLACK], dark: true, bg: '#d9a9a0', accent: '#b5622a' },
  雀色: { leg: '/pages/public/images/catLeg/que.svg', pattern: 'brow', base: '#ab8258', stripe: '#6b4a33', light: '#cfae86', bg: '#c9d3a6', accent: '#8a6442' },
  纯橘: { leg: '/pages/public/images/catLeg/orange.svg', pattern: 'stripes', base: '#f2a65a', stripe: '#d4782f', light: '#fbdcb4', bg: '#a9cfe0', accent: '#c9651c' },
  橘白: { leg: '/pages/public/images/catLeg/orange-white.svg', pattern: 'slant', base: WHITE, patches: [ORANGE, ORANGE], stripe: '#d4782f', layouts: { tuxedo: 3, blaze: 2, muzzle: 2, ears: 1, cap: 1 }, bg: '#9fb8d6', accent: '#d4782f' },
  奶牛: { leg: '/pages/public/images/catLeg/cow.svg', pattern: 'mask', base: WHITE, patches: [BLACK, BLACK], layouts: { tuxedo: 4, muzzle: 3, split: 1, patch: 1, ears: 1 }, bg: '#f0c04e', accent: BLACK },
  黑: { leg: '/pages/public/images/catLeg/black.svg', pattern: 'plain', base: '#3a3433', dark: true, bg: '#7fb0de', accent: BLACK },
  白: { leg: '/pages/public/images/catLeg/white.svg', pattern: 'plain', base: '#ffffff', bg: '#e9a7a0', accent: '#c9706a' },
  蓝猫: { leg: '/pages/public/images/catLeg/blue.svg', pattern: 'plain', base: '#8795a8', bg: '#f1d9a6', accent: '#5f7088' },
  蓝白: { leg: '/pages/public/images/catLeg/blue-white.svg', pattern: 'blaze', base: WHITE, patches: ['#8795a8', '#8795a8'], layouts: { blaze: 3, tuxedo: 2, muzzle: 1 }, bg: '#f2c6a4', accent: '#5f7088' },
  暹罗: { leg: '/pages/public/images/catLeg/siamese.svg', pattern: 'points', base: '#f1dfc5', patches: ['#d5b795', '#d5b795'], ears: ['#60483e', '#60483e'], face: '#a07d65', eye: '#7fb2e0', peekEye: '#b5def8', bg: '#a8c3cf', accent: '#8a6551' },
  布偶: { leg: '/pages/public/images/catLeg/ragdoll.svg', pattern: 'blaze', base: '#fbf6ee', patches: ['#a39084', '#a39084'], ears: ['#75625a', '#75625a'], eye: '#7fb2e0', peekEye: '#5b93c9', layouts: { blaze: 3, tuxedo: 2 }, bg: '#c9bfe0', accent: '#8a7468' },
  银虎斑: { leg: '/pages/public/images/catLeg/silver.svg', pattern: 'stripes', base: '#c2c4c8', stripe: '#57575f', light: '#e4e5e8', bg: '#e3b7a8', accent: '#57575f' },
  其它: { leg: '/pages/public/images/catLeg/unknown.svg', pattern: 'mask', base: '#9186c6', patches: ['#7a6eb3', '#e1dafa'], layouts: { split: 2, patch: 2, ears: 1 }, bg: '#eadfb4', accent: '#7a6eb3' },
};

const aliases = { 雀猫: '雀色', 橘猫: '纯橘', 黑猫: '黑', 白猫: '白', 纯白: '白' };

export const COAT_NAMES = Object.keys(COATS);

// 后台填的花色名 → 表里的一行，认不出的按「其它」
export function coatOf(colour) {
  return COATS[aliases[colour] || colour] || COATS.其它;
}

export function catLeg(colour) {
  return coatOf(colour).leg;
}
