// 用画布画地图标记：单只猫（头像 + 名字）、一组猫（叠放头像 + 数量）、选中的大头针、轨迹圆点。
// 原生地图的标记只能用图片，所以画好导出成临时文件；同样内容只画一次。
const theme = require('../../utils/theme');
import { catInitial } from '../../utils/avatar';

const HAUNT_ICON = '/pages/public/images/map/haunt_pin.png';
const FONT = 'sans-serif';
const EXPORT_TIMEOUT = 4000;
const IMAGE_TIMEOUT = 10000;

// 各类标记的尺寸（px）和锚点（图上哪个位置对准坐标）
const SIZES = {
  cat: { width: 92, height: 72, anchor: { x: 0.5, y: 28 / 72 } },
  group: { width: 104, height: 64, anchor: { x: 0.5, y: 0.5 } },
  pin: { width: 88, height: 100, anchor: { x: 0.5, y: 94 / 100 } },
  haunt: { width: 120, height: 56, anchor: { x: 0.5, y: 18 / 56 } },
  dot: { width: 18, height: 18, anchor: { x: 0.5, y: 0.5 } },
};

class MarkerPainter {
  constructor(canvas) {
    this.canvas = canvas;
    this.dpr = wx.getWindowInfo().pixelRatio;
    this.images = {};   // 猫 id -> 加载好的 Image
    this.paths = {};    // 标记内容 -> 导出的图片路径
    this.queue = Promise.resolve(); // 画布只有一块，排队画
  }

  // 预先加载照片；失败就继续用名字字头，不影响其它猫
  loadImage(id, url) {
    if (this.images[id]) return Promise.resolve(true);
    return new Promise((resolve) => {
      const img = this.canvas.createImage();
      const timer = setTimeout(() => resolve(false), IMAGE_TIMEOUT);
      img.onload = () => {
        clearTimeout(timer);
        this.images[id] = img;
        resolve(true);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      img.src = url;
    });
  }

  // 照片加载前后是两张不同的图，缓存键要分开
  _key(cat) {
    return `${cat.cat_id}${this.images[cat.cat_id] ? '+' : ''}`;
  }

  cat(cat) {
    return this._draw(`cat|${this._key(cat)}|${cat.name}`, SIZES.cat, (ctx) => {
      this._avatar(ctx, cat, 46, 28, 20, 3, theme.map.markerRing);
      this._nameTag(ctx, cat.name || '未命名', 46, 59, SIZES.cat.width - 6);
    });
  }

  group(cats, count) {
    const shown = cats.slice(0, 3);
    const key = `group|${shown.map(c => this._key(c)).join(',')}|${count}`;
    return this._draw(key, SIZES.group, (ctx) => {
      // 从后往前画，最前面那只最大
      const radius = [20, 17.5, 15];
      const offsets = shown.length > 2 ? [-18, 5, 24] : [-11, 13];
      for (let i = shown.length - 1; i >= 0; i--) {
        this._avatar(ctx, shown[i], 52 + offsets[i], 34, radius[i], 2.5, theme.map.markerRing);
      }
      this._badge(ctx, String(count), 52 + offsets[0] - 16, 17);
    });
  }

  pin(cat) {
    return this._draw(`pin|${this._key(cat)}`, SIZES.pin, (ctx) => {
      const cx = 44;
      // 落点的影子
      ctx.fillStyle = theme.map.pinShadow;
      ctx.beginPath();
      ctx.ellipse(cx, 94, 6, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      // 尖角先垫白边再画墨色
      this._tail(ctx, cx, 11, 95, theme.map.markerRing);
      this._disc(ctx, cx, 41, 37, theme.map.markerRing, true);
      this._tail(ctx, cx, 9, 91, theme.ink);
      this._avatar(ctx, cat, cx, 41, 31, 4, theme.ink, false);
    });
  }

  // 常出没地点：白底脚印 + 地点名
  async haunt(name) {
    await this.loadImage('haunt-icon', HAUNT_ICON);
    return this._draw(`haunt|${name}`, SIZES.haunt, (ctx) => {
      this._disc(ctx, 60, 18, 15, theme.map.markerRing, true);
      const icon = this.images['haunt-icon'];
      if (icon) ctx.drawImage(icon, 50, 8, 20, 20);
      this._nameTag(ctx, name, 60, 43, SIZES.haunt.width - 6);
    });
  }

  // 轨迹上的一个地点；passed 表示已经走过
  dot(passed) {
    return this._draw(`dot|${passed}`, SIZES.dot, (ctx) => {
      this._disc(ctx, 9, 9, 7.5, passed ? theme.ink : theme.map.routeRest, false);
      this._disc(ctx, 9, 9, 4.5, theme.map.markerRing, false);
    });
  }

  _tail(ctx, cx, half, bottom, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx - half, 72);
    ctx.lineTo(cx + half, 72);
    ctx.lineTo(cx, bottom);
    ctx.closePath();
    ctx.fill();
  }

  _disc(ctx, x, y, r, color, shadow) {
    ctx.save();
    if (shadow) this._shadow(ctx);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 阴影不跟着 ctx.scale 走，要自己乘像素比
  _shadow(ctx) {
    ctx.shadowColor = theme.map.markerShadow;
    ctx.shadowBlur = 5 * this.dpr;
    ctx.shadowOffsetY = 2 * this.dpr;
  }

  // 圆头像：有照片裁成圆，没有就墨底名字字头（同 public/wxss/avatar.wxss）
  _avatar(ctx, cat, x, y, r, ring, ringColor, shadow = true) {
    this._disc(ctx, x, y, r + ring, ringColor, shadow);
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    const img = this.images[cat.cat_id];
    if (img) {
      const scale = Math.max(r * 2 / img.width, r * 2 / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, x - w / 2, y - h / 2, w, h);
    } else {
      ctx.fillStyle = theme.map.initialBg;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      this._text(ctx, catInitial(cat.name), x, y + 1, Math.round(r * 0.9), theme.surface);
    }
    ctx.restore();
  }

  _text(ctx, text, x, y, size, color) {
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  _pill(ctx, x, y, w, h, color) {
    const r = h / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x - w / 2 + r, y, r, Math.PI / 2, Math.PI * 1.5);
    ctx.arc(x + w / 2 - r, y, r, Math.PI * 1.5, Math.PI / 2);
    ctx.closePath();
    ctx.fill();
  }

  // 名字标签，放不下时末尾省略
  _nameTag(ctx, name, x, y, maxWidth) {
    ctx.font = `600 11px ${FONT}`;
    const chars = Array.from(name);
    let text = name;
    while (chars.length > 1 && ctx.measureText(text).width > maxWidth - 14) {
      chars.pop();
      text = `${chars.join('')}…`;
    }
    ctx.save();
    this._shadow(ctx);
    this._pill(ctx, x, y, Math.max(26, ctx.measureText(text).width + 14), 18, theme.surface);
    ctx.restore();
    this._text(ctx, text, x, y + 0.5, 11, theme.ink);
  }

  _badge(ctx, text, x, y) {
    const w = Math.max(20, 12 + text.length * 7);
    this._pill(ctx, x, y, w + 4, 24, theme.map.markerRing);
    this._pill(ctx, x, y, w, 20, theme.ink);
    this._text(ctx, text, x, y + 0.5, 12, theme.surface);
  }

  // 返回 { iconPath, width, height, anchor }；画失败返回 null，由页面跳过这个标记
  async _draw(key, size, paint) {
    if (!this.paths[key]) {
      this.queue = this.queue.then(() => this._export(key, size, paint));
      await this.queue;
    }
    return this.paths[key] ? { iconPath: this.paths[key], ...size } : null;
  }

  _export(key, { width, height }, paint) {
    if (this.paths[key]) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, EXPORT_TIMEOUT);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      try {
        const { canvas, dpr } = this;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        paint(ctx);
        wx.canvasToTempFilePath({
          canvas,
          destWidth: width * dpr,
          destHeight: height * dpr,
          success: (res) => {
            this.paths[key] = res.tempFilePath;
            done();
          },
          fail: (err) => {
            console.warn('导出地图标记失败:', err);
            done();
          },
        });
      } catch (err) {
        console.warn('绘制地图标记失败:', err);
        done();
      }
    });
  }
}

module.exports = { MarkerPainter };
