const { storyRing, ink } = require("../../utils/theme");

// 固定外径，透明内圈直接露出页面底色。灰环更细，外沿与渐变环对齐。
export const gradientAvatarSvg = (active, loading = false) => {
  const width = active ? 5 : 2;
  // 只在 SVG 内移动渐变坐标，圆的描边、图片节点和头像都保持静止。
  // 静态和加载态共用不透明色标，只改变颜色在圆周上的位置。
  const motion = loading
    ? '<animateTransform attributeName="gradientTransform" type="rotate" from="0 0.5 0.5" to="360 0.5 0.5" dur="1s" repeatCount="indefinite"/>'
    : '';
  const gradient = `<linearGradient id="gradient" x1="0%" y1="100%" x2="100%" y2="0%">
    <stop offset="15%" stop-color="${storyRing.stops[0]}"/>
    <stop offset="35%" stop-color="${storyRing.stops[1]}"/>
    <stop offset="62%" stop-color="${storyRing.stops[2]}"/>
    <stop offset="85%" stop-color="${storyRing.stops[3]}"/>
    ${motion}
  </linearGradient>`;
  const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="170">
    ${active ? `<defs>${gradient}</defs>` : ''}
    <circle cx="85" cy="85" r="${85 - width / 2}" fill="none" stroke="${active ? 'url(#gradient)' : storyRing.idle}" stroke-width="${width}"/>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;
};

// 喵影入口的墨色环：和「有新动态」同样粗细，用墨色和猫的渐变环区分开（它是入口，不是某只猫的动态）
export const inkRingSvg = () => {
  const width = 5;
  const svgXml = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="170">
    <circle cx="85" cy="85" r="${85 - width / 2}" fill="none" stroke="${ink}" stroke-width="${width}"/>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgXml)}`;
};
