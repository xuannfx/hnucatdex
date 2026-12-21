import api from "./cloudApi";
import { signCosUrl } from "./common";

// 档案保留原始地址，展示或绘制时再签名。
async function generateMpCode(cat) {
    if (!cat.mpcode) {
        cat.mpcode = await api.getMpCode({
            _id: cat._id,
            scene: 'toC=' + cat._no,
            page: 'pages/genealogy/genealogy',
            width: 500,
        });
    }
    return signCosUrl(cat.mpcode);
}

async function showMpcode(cat) {
    try {
        const url = await generateMpCode(cat);
        wx.previewImage({ urls: [url] });
    } catch (err) {
        wx.showToast({ title: '小程序码加载失败', icon: 'none' });
        console.error('[小程序码]', err);
    }
}

export {
    generateMpCode, showMpcode
}
