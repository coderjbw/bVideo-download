# B站视频下载助手

Chrome 浏览器扩展，在 B 站页面一键下载视频（支持多P、多清晰度）。

> ⚠️ 仅供个人学习与离线观看使用，请勿用于商业用途或分发。

---

## 功能

- 自动解析当前 B 站视频页面的可用清晰度
- 支持多 P 批量下载
- 使用 ffmpeg.wasm 在浏览器内合并音视频流
- 可视化下载进度条
- 下载历史记录

---

## 安装与构建

```bash
npm install         # 会自动把 ffmpeg-core 文件拷到 public/vendor/
npm run build       # 产物在 dist/
```

## 在 Chrome 中加载

1. 打开 `chrome://extensions`
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选择 `dist/` 目录

开发模式：

```bash
npm run dev         # 带 HMR，修改代码后自动热更
```

> background / manifest 改动需要在扩展页面手动点「刷新」。

---

## 目录结构

```
.
├── manifest.json
├── vite.config.ts
├── package.json
├── scripts/
│   └── copy-ffmpeg-core.mjs
├── public/
│   ├── _locales/
│   └── vendor/              # postinstall 生成，不入 git
├── src/
│   ├── background/index.ts  # Service Worker: 消息路由 + DNR 规则
│   ├── offscreen/           # ffmpeg.wasm 音视频合并
│   ├── popup/               # 弹窗 UI (React + Tailwind)
│   ├── resolvers/           # B站视频解析
│   └── shared/              # 跨上下文消息协议
```

---

## 技术栈

- Chrome MV3 (Service Worker + Offscreen Document)
- React + Tailwind CSS
- ffmpeg.wasm (音视频合并)
- Vite + @crxjs/vite-plugin
- declarativeNetRequest (CDN 鉴权头注入)

---

## License

MIT
