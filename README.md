# WTab Chrome 扩展精确数据追踪（API v2 + GitHub Actions + 可视化看板）

本套件基于 **Chrome Web Store API v2**（`publishers.items.queryMetrics` 与 `publishers.items.getRatingSummary`）实现每日自动采集精确用户数、安装量、卸载量、商店展示量与评分数据。

## 一、准备 OAuth 凭证（仅需一次）

1. 在 [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/) 的 `Publisher > Settings` 复制 **Publisher ID**。
2. 前往 Google Cloud Console：
   - 启用 **Chrome Web Store API**。
   - 创建 **OAuth 2.0 客户端 ID**（类型选“桌面应用”或“Web 应用”）。
   - 使用只读权限 Scope `https://www.googleapis.com/auth/chromewebstore.readonly` 获取 **Refresh Token**（可用 Google OAuth 2.0 Playground 填入你自己的 Client ID/Secret 快速兑换）。

## 二、方案 A：Google Apps Script（直接同步至现有表格）

1. 打开「WTab 插件每日数据跟踪看板」→ 顶部菜单 `扩展程序` → `Apps Script`。
2. 把 `Code.gs` 内容粘贴进去保存。
3. 进入 `项目设置` → `脚本属性`，添加：
   - `CWS_PUBLISHER_ID`
   - `CWS_ITEM_ID`（`iiaeekafioihefkcpadipdlkbogcacll`）
   - `CWS_CLIENT_ID`
   - `CWS_CLIENT_SECRET`
   - `CWS_REFRESH_TOKEN`
4. 刷新表格，在顶部菜单 `WTab 统计` 中先点「立即同步最近 30 天数据」，确认 `API_精确数据` 工作表生成后，再点「安装每日定时触发器」。

## 三、方案 B：GitHub Actions + GitHub Pages 可视化看板

1. 把本目录所有文件推送到一个 GitHub 仓库（公开或私有均可）。
2. 在仓库 `Settings > Secrets and variables > Actions` 添加以下 Secrets：
   - `CWS_PUBLISHER_ID`
   - `CWS_ITEM_ID`（可选，默认 `iiaeekafioihefkcpadipdlkbogcacll`）
   - `CWS_CLIENT_ID`
   - `CWS_CLIENT_SECRET`
   - `CWS_REFRESH_TOKEN`
3. 在 `Actions` 页面手动触发一次 `Sync WTab CWS Metrics` 验证写入 `data/metrics.json` 与 `data/metrics.csv`；之后每天 `01:00 UTC`（东京时间 `10:00`）会自动运行。
4. 在 `Settings > Pages` 选择 `Deploy from a branch` → `main` / `/ (root)`，即可获得在线可视化看板，页面会自动读取 `./data/metrics.json`。
