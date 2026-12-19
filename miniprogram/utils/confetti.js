// 彩带：从屏幕左右两侧往上抛、再落下淡出。放在 popup 的 decoration 插槽里（全屏一层，不挡点击）。
// 用法：data 里放 confetti: makeConfetti()，约 3.4 秒后清空；样式见 pages/public/wxss/confetti.wxss
const theme = require("./theme");

const COLORS = theme.confetti;

function makeConfetti() {
  return Array.from({ length: 40 }, (_, index) => {
    const left = index % 2 === 0;
    const dx = (left ? 1 : -1) * (15 + Math.random() * 70);
    const spin = Math.round(180 + Math.random() * 540);
    return {
      id: index,
      style: [
        `left:${left ? 0 : 100}%`,
        `--dx:${dx}vw`,
        `--peak:-${30 + Math.random() * 45}vh`,
        `--end-x:${dx + (Math.random() - 0.5) * 20}vw`,
        `--spin:${spin}deg`,
        `--spin-end:${spin * 2}deg`,
        `background:${COLORS[index % COLORS.length]}`,
        `width:${8 + Math.random() * 8}rpx`,
        `height:${10 + Math.random() * 12}rpx`,
        `border-radius:${index % 3 === 0 ? '50%' : '2rpx'}`,
        `animation-delay:${Math.round(Math.random() * 200)}ms`,
        `animation-duration:${2200 + Math.round(Math.random() * 800)}ms`,
      ].join(';'),
    };
  });
}

// 动画最长 200ms 延迟 + 3000ms 时长，留一点余量后清掉节点
const CONFETTI_MS = 3400;

module.exports = { makeConfetti, CONFETTI_MS };
