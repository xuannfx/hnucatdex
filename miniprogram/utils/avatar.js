// 头像字头的 JS 版，给画布用（地图标记）。页面模板里用 utils/avatar.wxs，两边规则要一致：
// 猫名跳过「小 / 大 / 阿 / 老」前缀取下一个字；按完整字符取，emoji 不会被切成半个。
const CAT_PREFIX = '小大阿老';

function catInitial(name) {
  const list = Array.from(String(name || '').trim());
  if (!list.length) return '';
  const pick = list.length >= 2 && CAT_PREFIX.includes(list[0]) ? list[1] : list[0];
  return pick.toUpperCase();
}

module.exports = { catInitial };
