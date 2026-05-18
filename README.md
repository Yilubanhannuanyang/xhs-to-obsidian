# 小红书 → Obsidian

Chrome 扩展（Manifest V3）：从小红书提取笔记（含搜索批量面经筛选），通过 [Obsidian Local REST API](https://github.com/coddingtonbear/obsidian-local-rest-api) 保存为 Markdown。

## 功能

- 单篇：打开笔记详情自动保存到 Obsidian
- 搜索批量：在搜索结果页筛选标题含「面经」且匹配岗位/公司关键词的帖子，自动点开并保存
- 去重、进度面板、风控页检测

## 环境要求

- Google Chrome 或 Microsoft Edge（Chromium）
- [Obsidian](https://obsidian.md)
- Obsidian 社区插件：**Local REST API**（建议启用 HTTP，`http://127.0.0.1:27123`）

## 安装（开发者模式）

1. 克隆本仓库：

   ```bash
   git clone https://github.com/Yilubanhannuanyang/xhs-to-obsidian.git
   ```

2. 打开 Chrome → `chrome://extensions/` → 开启 **开发者模式**

3. **加载已解压的扩展程序** → 选择克隆后的 `xhs-to-obsidian` 文件夹

4. 点击扩展图标，填写 **API 地址**、**API Key**、保存文件夹（默认 `Interviews/XHS`）

5. 在 Obsidian 库中创建对应文件夹；使用期间保持 Obsidian 打开

## 使用提示

- 搜索批量前请在小红书登录；建议每批 5～10 篇、间隔 4 秒以上，避免触发扫码风控
- 若出现「页面不可用 / 请 App 扫码」，需先在手机验证后再继续
- 高级设置在扩展详情页 → **扩展程序选项**

## 项目结构

```
manifest.json      # 扩展配置
content.js         # 笔记提取与单篇自动保存
batch-search.js    # 搜索页批量抓取
background.js      # Obsidian API、批量状态
popup.* / options.* # 弹窗与设置页
utils.js           # 公共工具
```

## 许可证

MIT
