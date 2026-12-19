# AI Daily Brief

Google Apps Script 从 [AIHOT](https://aihot.news/agent?tab=api) 获取日报与热点榜，通过 Gmail 发送中文日报。

## 选稿与投递

兼容 Responses API 的模型只读取日报各栏目中的重点新闻，按事件选稿并排序。脚本校验编号，按返回顺序排版，保留已有摘要、来源、原文和 AIHOT 链接。日报快讯不参与选稿或展示。

邮件末尾附上 AIHOT 实时热点榜前十名。榜单直接按接口顺序展示，独立于模型选稿，与重点新闻重合的事件仍保留在榜中。HTML 和纯文本使用相同的内容和顺序。

模型需要查证时，可一次指定若干原稿编号。脚本并行读取对应的 HTTPS 页面，每篇提取最多 5,000 个字符供第二次决策。跳转、登录墙和动态页面可能无法获取正文。外部网页不会收到模型密钥或邮箱配置。

没有重点新闻时跳过模型请求。没有重点入选时仍展示热点榜。旧刊、两个来源均为空、接口错误或无效选稿结果会中止本次执行。发送时按北京时间检查刊期，使用脚本锁和发送记录避免重复提交。

## 配置

1. 创建独立的 Apps Script 项目。将 `src/` 内的脚本和清单同步到项目，清单启用 Gmail 高级服务，只申请发信和外部请求权限。
2. 在项目设置的[脚本属性](https://developers.google.com/apps-script/guides/properties)中配置下表。仅授予可信人员项目编辑权限。
3. 在编辑器运行 `previewToday`，通过执行日志查看预览。此操作会调用模型，不会发信或写入发送记录。
4. 运行 `sendToday` 将真实发送。需要自动发送时，在触发器页面添加一个每日时间驱动触发器，选择北京时间上午 9 点所在时段。同步代码不会创建触发器。

| 脚本属性 | 用途 |
| --- | --- |
| `AI_BASE_URL` | HTTPS 接口根地址，含版本路径，例如 `https://api.openai.com/v1` |
| `AI_MODEL` | 支持 Responses API 与 JSON Schema 输出的模型 |
| `AI_REASONING_EFFORT` | 可选的[推理强度](https://developers.openai.com/api/docs/guides/reasoning)，留空时使用模型默认值 |
| `AI_API_KEY` | 服务密钥 |
| `GMAIL_FROM` | 已在 Gmail 中验证的发件地址 |
| `GMAIL_TO` | 收件地址 |

## 本地开发

使用 Node.js 22 或更高版本。测试使用模拟接口，无需凭据。

```sh
node --test
```

将上表中的 `AI_*` 配置放入环境变量或已忽略的 `.env` 文件后，可调用模型预览。省略输出路径时只打印纯文本。请遵守 [AIHOT 公开使用规则](https://aihot.news/terms)，避免频繁拉取同一期。

```sh
node --env-file=.env tools/preview.mjs .private/preview.html
```

使用 [clasp](https://developers.google.com/apps-script/guides/clasp) 同步已有项目时，先开启 Apps Script API 并完成 `clasp login`。在仓库根目录创建仅本地使用的 `.clasp.json`，将 `scriptId` 设为目标项目 ID，`rootDir` 设为 `src`。同步会替换目标项目的脚本文件，请在首次同步前备份线上改动。脚本属性会保留。

```sh
clasp status
sh tools/sync.sh
```
