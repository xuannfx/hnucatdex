// 主题色（JS 侧）—— 换学校 / 换主题时和根目录的 theme.wxss 一起改。
//
// 为什么要有这个文件：canvas 绘图、地图标记气泡、wx.showModal 按钮色、原生导航栏颜色都读不到 CSS 变量，
// 只能在 JS 里传颜色值。这里的值和 theme.wxss 里对应的 token 保持一致（注释里标了是哪个 token）。
//
// 换主题时还要手动改、读不到任何变量的地方：
// 1. custom-tab-bar/index.wxss —— 自定义 tabBar 读不到页面变量，底色、描边、阴影、选中/未选中文字色写死在里面
//    （文件头注明了每个值对应哪个 token）。
// 2. app.json —— window.backgroundColor、window.navigationBarBackgroundColor（= bgPage）、
//    tabBar.color / selectedColor（原生 tabBar 的兜底配置，自定义 tabBar 生效时看不到，但要保持一致）。
// 3. 图标图片 —— tab 图标（pages/public/images/tabs/）、pages/public/images 下带颜色的 SVG / PNG，
//    颜色画在图里，换主题要重新出图。

const theme = {
  // 墨色（= --color-primary / --color-text-main）
  ink: '#2b211c',
  // 品牌色（= --color-brand）：只用于品牌时刻（海报、成就庆祝）
  brand: '#e74e49',
  // 页面底色（= --color-bg-page）：原生导航栏底色要和它一致，否则下拉回弹时露出色差
  bgPage: '#f6f5f3',
  surface: '#ffffff',
  // 暖色文字（= --color-warm-text）：地图气泡、地图名字标签
  warmText: '#5D4037',

  // wx.showModal 按钮色
  modal: {
    // 普通确认：和返回按钮、胶囊一样用原生黑
    confirm: '#000000',
    cancel: '#333333',
    // 删除、解除等危险操作（= --color-red-dark，浅底上的红字）
    danger: '#e9152d',
  },

  // 喵地图
  map: {
    // 猫咪头像标记的白色描边、聚合点数字
    markerRing: '#ffffff',
    // 聚合点内圈（= --color-graph-node-main，和关系图谱中心节点同色）
    clusterFill: '#FFB347',
    // 常出没地点气泡：黄底深棕字
    hauntCalloutText: '#92400E',
    hauntCalloutBg: '#ffd101',
    // 轨迹连线（= --color-red）
    trajectory: '#FF383C',
    // 名字标签的轻阴影
    labelShadow: 'rgba(0, 0, 0, 0.05)',
  },

  // 分享海报（canvas）
  poster: {
    bg: '#ffffff',
    text: '#222222',
    subText: '#777777',
    // 封面上的名字条：半透明深底 + 半透明白字
    coverMask: 'rgba(34, 34, 34, 0.4)',
    coverText: 'rgba(255, 255, 255, 0.4)',
    // 小程序码占位底和字
    codePlaceholder: '#888888',
    codeText: '#ffffff',
  },

  // 成就解锁的彩纸：第一个用品牌色
  confetti: ['#e74e49', '#ffc043', '#55bfa1', '#6699ed', '#ae84da', '#f594b2'],

  // 喵友圈头像的「有新动态」渐变环，以及无新动态时的灰环
  storyRing: {
    stops: ['#ffda55', '#ff842b', '#ef2468', '#bc24ce'],
    idle: '#ccc',
  },
};

module.exports = theme;
