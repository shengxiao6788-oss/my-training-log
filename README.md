# 推拉腿 3D 训练日志 · Vercel 云端同步版

零第三方依赖，直接复用原版 3D 渲染与冲突合并同步引擎，支持 iPhone 17 Pro Max（PWA 添加到主屏幕）与 Mac 双向自动同步。

## 5 分钟部署步骤

1. **上传到 GitHub**：在 GitHub 新建一个私有仓库（例如 `my-training-log`），把本文件夹里的全部文件（`public/`、`api/`、`vercel.json`、`package.json`）上传进去。
2. **导入 Vercel**：在 Vercel 控制台点「+ 创建新（Add New Project）」→ 导入这个 GitHub 仓库 → 直接点击「Deploy」完成首次部署。
3. **接入免费云数据库**：进入刚建好的 Vercel 项目 → 顶部「Storage（存储）」→ 选择免费版的 **Upstash Redis** 创建并关联到该项目（Vercel 会自动注入 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN`）。
4. **设置个人访问密码**：进入项目「Settings → Environment Variables（环境变量）」，新增一条：
   - Key: `ACCESS_PASSWORD`
   - Value: 你自己设的登录密码（例如 `Gym2026!`）
   设置完后到「Deployments」点一次 **Redeploy** 让环境变量生效。
5. **绑定独立域名（国内手机无 VPN 访问关键步骤）**：
   - Vercel 默认的 `*.vercel.app` 在国内无 VPN 环境下无法直连。
   - 进入项目「Settings → Domains」，绑定你自己的独立域名（按页面提示在域名服务商添加一条 CNAME 或 A 记录）。
6. **iPhone 添加到桌面**：在 iPhone Safari 打开你的独立域名，输入一次密码后，点底部分享按钮 →「添加到主屏幕」，即可全屏像原生 App 一样使用，与 Mac 实时双向同步。
