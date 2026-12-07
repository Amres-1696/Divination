# 天衍 · Telegram Mini App 上线手册

从零到能在真机上付钱，按这份顺序做。每一步都写了：**做什么 → 命令 → 正常输出长什么样 → 不对时看哪里**。

先看清顺序为什么是这样：`/newapp` 要填一个**已经能打开的 URL**，所以前端必须先上线；后端要在前端之前拿到地址，所以后端先上。别的教程把 BotFather 全放第一步，照做会在 `/newapp` 那卡住。

| 步 | 做什么 | 拿到什么 |
|---|---|---|
| 1 | BotFather `/newbot` | BOT_TOKEN |
| 2 | 打前端包 | `dist/` |
| 3 | 前端上线 | 页面域名 |
| 4 | 建 KV | namespace id |
| 5 | 改 `wrangler.toml` | — |
| 6 | 上密钥 + 部署 Worker | Worker 域名 |
| 7 | 验证后端 | — |
| 8 | 前端指向后端，重传 | — |
| 9 | `/newapp` 注册 | `t.me/bot/app` |
| 10 | 挂 webhook | 支付能回调 |
| 11 | 真机自测 | 能收钱 |

全程约 40 分钟，一半时间在等真机测试。要花的钱：Cloudflare 免费额度够用，域名可选，测试时自己买一单 60 星（约 $0.78）。

**前置条件**：Node 20 以上（`node -v` 确认）、Cloudflare 账号、Telegram 账号、一个模型 API Key。

---

## 1. 拿 Bot token

在 Telegram 里跟 `@BotFather` 对话：

```
/newbot
```

它依次问三件事：

| 它问 | 你答 | 注意 |
|---|---|---|
| `Alright, a new bot. How are we going to call it?` | `天衍` | 显示名，随时能改 |
| `Now let's choose a username for your bot.` | `tianyan_bot` | **必须以 `_bot` 结尾、全球唯一、不能改**。这里决定 `t.me/xxxx` |
| `Done! Congratulations...` | — | 回给你 `123456:AAE...`，这就是 BOT_TOKEN |

顺手设命令菜单（`/setcommands` → 选 bot → 贴这段）：

```
start - Open the app
status - Your credits and subscription
cancel - Stop subscription renewal
paysupport - Payment help
```

**到这儿就停。** `/newapp` 现在做不了，它要 URL。`/setdescription`、`/setuserpic` 晚点再说。

> token 泄露 = 别人能冒充你的 bot 收费。别贴进 issue，别提交进仓库。

---

## 2. 打前端包

**不要用 `wrangler pages deploy .`。** 仓库根目录有 `server/`（后端源码 + 部署说明）、`tests/`、`tools/`、`cloudfunctions/`、`README.md`，整目录上传等于把它们挂在公网上。

```bash
cd Divination
python tools/build-dist.py
```

正常输出：

```
dist/ 就绪：47 个文件，3.7 MB
确认 index.html 里的 <meta name="tg-api"> 指向你的 Worker 再上传。
```

脚本按白名单复制（`index.html`、`style.css`、`data.js`、`html2canvas.min.js`、`og.jpg`、图标、`js/`、`css/`、`fonts/`、`coins3d/`），一旦发现 `server/` 之类漏进 `dist/` 就直接报错退出。

**上传前改两行**（改源码 `index.html`，然后重跑脚本）：

```html
<!-- 现在写死的是 github.io，约第 11、12 行 -->
<meta property="og:url" content="https://你的域名/">
<meta property="og:image" content="https://你的域名/og.jpg?v=20261124">
```

不改的话，分享出去还是旧站点的卡片。

---

## 3. 前端上线

```bash
npx wrangler pages deploy dist --project-name tianyan
```

首次会问两件事：`Create a new project?` → `y`；`Production branch` → `main`。

最后一行会打印部署地址，形如：

```
✨ Deployment complete! Take a peek over at https://abc123def.tianyan.pages.dev
```

**记下 `https://tianyan.pages.dev` 这个生产域名**——不是带 hash 的预览地址，那个每次部署都变，配 CORS 会踩坑。

成功标志：浏览器打开生产域名，首页能掷钱、能出卦。点「请 AI 解读」会提示「还没配置 AI 接口」，正常，后端还没上。

---

## 4. 建 KV

```bash
cd server
npx wrangler login          # 弹浏览器，授权一次
npx wrangler kv namespace create KV
```

正常输出：

```
🌀 Creating namespace with title "tianyan-tg-KV"
✨ Success!
Add the following to your configuration file in your kv_namespaces array:
[[kv_namespaces]]
binding = "KV"
id = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"
```

**抄下这个 id**，下一步要填。

---

## 5. 改 `wrangler.toml`

`server/wrangler.toml` 现在是带占位符的样子，逐项替换：

```toml
name = "tianyan-tg"
main = "worker.js"
compatibility_date = "2026-01-01"

[[kv_namespaces]]
binding = "KV"
id = "把第 4 步的 id 填这里"

[vars]
AI_BASE_URL = "https://api.deepseek.com/v1"
AI_MODEL = "deepseek-chat"
APP_ORIGIN = "https://tianyan.pages.dev"
APP_URL = "https://tianyan.pages.dev"
BOT_USERNAME = "tianyan_bot"
APP_SHORT_NAME = "app"

[observability]
enabled = true
```

| 项 | 填什么 | 填错的后果 |
|---|---|---|
| `id` | 第 4 步的 KV id | 部署报错 `KV namespace not found` |
| `AI_BASE_URL` | 兼容 OpenAI 协议的地址，**结尾带 `/v1`** | 404 / 502，`worker.js` 自己接 `/chat/completions` |
| `AI_MODEL` | 模型名，要和服务商一致 | 上游 400 |
| `APP_ORIGIN` | **前端域名，带 `https://`，结尾不带 `/`** | 浏览器报 CORS，接口全 401 |
| `APP_URL` | 同上 | `/start` 回复里没有按钮 |
| `BOT_USERNAME` | 第 1 步的用户名，**不带 @** | 按钮链接 404 |
| `APP_SHORT_NAME` | 第 9 步 `/newapp` 填的短名 | 按钮链接 404 |

`APP_ORIGIN` 千万别留 `*`——留了等于任何人拿着你的接口地址就能烧你的 AI 额度。

---

## 6. 上密钥 + 部署

三个密钥不进 `wrangler.toml`，用 secret：

```bash
npx wrangler secret put BOT_TOKEN          # 粘贴 123456:AAE...
npx wrangler secret put AI_API_KEY         # 粘贴 sk-...
npx wrangler secret put WEBHOOK_SECRET     # 自己编一串随机字符，记下来，第 10 步要用
```

每条提示 `Enter a secret value:`，粘贴后回车，看到 `✨ Success!` 就对。

> Windows 上 Git Bash 粘贴偶尔会吃字符。稳妥写法：`echo -n "值" | npx wrangler secret put BOT_TOKEN`。用完清一下 shell 历史。

确认三个名字都在（只显示名字，不显示值）：

```bash
npx wrangler secret list
```

部署：

```bash
npx wrangler deploy
```

输出末尾会先列绑定（KV、变量名），再打印 Worker 地址：

```
Uploaded tianyan-tg (x.xx sec)
  https://tianyan-tg.your-name.workers.dev
```

**记下 Worker 域名**，第 8 步和 webhook 都要用。

---

## 7. 验证后端

三步都过才算部署成功。

**① 活着**

```bash
curl https://tianyan-tg.xxx.workers.dev/healthz
# {"ok":true}
```

**② 不认没签名的请求**（这条最重要，它失败说明鉴权形同虚设）

```bash
curl -i https://tianyan-tg.xxx.workers.dev/api/me
# HTTP/2 401
# {"error":"unauthorized"}
```

**③ CORS 只放行你的域名**

```bash
curl -i -X OPTIONS https://tianyan-tg.xxx.workers.dev/api/interpret \
  -H "Origin: https://tianyan.pages.dev" \
  -H "Access-Control-Request-Method: POST"
```

返回头应该是：

```
HTTP/2 204
access-control-allow-origin: https://tianyan.pages.dev
```

如果这里是 `null`，说明 `APP_ORIGIN` 和传进来的 `Origin` 不一致——检查是不是写成了 `http://`、多了结尾斜杠、或者用了带 hash 的预览域名。

---

## 8. 前端指向后端

改 `index.html` 这一行（源码里现在是空的）：

```html
<meta name="tg-api" content="https://tianyan-tg.xxx.workers.dev">
```

重打包重传：

```bash
python tools/build-dist.py
npx wrangler pages deploy dist --project-name tianyan
```

> 留空表示「与页面同域」，只有让 Worker 同时托管前端时才留空。

---

## 9. 注册 Mini App

回 BotFather：

```
/newapp
```

它依次问：

| 它问 | 你答 |
|---|---|
| `Choose a bot to create a Mini App for.` | 选你的 bot |
| `Provide a title` | `天衍` |
| `Provide a description` | 一句英文，如 `Cast six coins, read the hexagram.` |
| `Upload a photo` | 640×360 的图（PNG/JPG） |
| `Provide a Web App URL` | **第 3 步的 Pages 生产域名** |
| `Provide a short name` | `app`（只能小写字母数字下划线，1–30 字符） |
| `Provide a GIF`（可选） | 跳过 |

成功后给你 `t.me/tianyan_bot/app`。这是全部入口，但**现在还不能付钱**——webhook 没挂。

---

## 10. 挂 webhook

不挂的后果很隐蔽：用户付了钱，你收不到通知，额度永远不加，而 Telegram 不会报错，它只是把更新堆在自己那儿。

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -d "url=https://tianyan-tg.xxx.workers.dev/api/tg/webhook" \
  -d "secret_token=<第 6 步编的那串>"
```

正常返回：

```json
{"ok":true,"result":true,"description":"Webhook was set"}
```

验证：

```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```

看四个字段：

| 字段 | 应该是什么 | 不对说明 |
|---|---|---|
| `url` | 你的 webhook 地址 | 写成别的了 |
| `pending_update_count` | `0` | **一直涨 = 没通**，请求根本没到你 |
| `last_error_message` | 不存在 | 有内容就是它在报错，通常 401/403 |
| `has_custom_certificate` | `false` | — |

`403` 基本只有一个原因：`secret_token` 和 `WEBHOOK_SECRET` 不一致。注意 `secret put` 立即生效，但 `wrangler.toml` 里改了 `[vars]` 必须重新 `deploy`。

---

## 11. 真机自测

**iOS 和安卓各一台**，从 `t.me/tianyan_bot/app` 打开，逐条过：

- [ ] 页面没顶到刘海下面，标题完整可见
- [ ] 首页能滚到底，底部按钮不被系统手势条盖住
- [ ] 掷钱有震动，动画不掉帧（低端安卓重点看）
- [ ] 打开设置、牌册，左上角出现返回箭头，按它能关掉当前弹层
- [ ] 分享图能保存（iOS 长按会弹 Telegram 菜单，用「保存图片」按钮）
- [ ] 解一卦能出文字（这一步同时验证 initData 校验 + AI 代理 + 扣额度）
- [ ] 额度为 0 时点解卦 → 出现购买卡（三档按次 + 一行包月），能拉起原生支付窗
- [ ] **付 60 星买 1 次，付完自动接着解刚才那一卦**（不是又弹回购买卡）
- [ ] `/status` 能看到剩余次数；买包月后能看到到期日，`/cancel` 能关掉续费
- [ ] `/paysupport` 有回复
- [ ] 换成桌面版 Telegram 打开，布局不塌

「付完自动接着解」是整条链最容易断的地方，它一次验证 `openInvoice` 回调、webhook、KV 写、KV 读四件事。

---

## 12. 报错对照表

| 症状 | 原因 | 解法 |
|---|---|---|
| 白屏，Console 一堆 404 | `dist/` 没传全，或传了 `dist` 的父目录（多一层路径） | 重跑 `python tools/build-dist.py`，确认传的是 `dist` |
| 页面正常但点解卦说「还没配置 AI 接口」 | `TG.isMiniApp` 为 false | 必须从 `t.me/bot/app` 打开；普通浏览器里就是旧行为 |
| 所有接口 401 | `APP_ORIGIN` 与真实 `Origin` 不一致 | 见第 7 步③，返回头应是你的域名而不是 `null` |
| 付了钱额度没加 | webhook 没挂或 secret 不一致 | `getWebhookInfo` 看 `pending_update_count` / `last_error_message` |
| 付完立刻解卦还是 402 | KV 跨节点同步有几秒延迟 | 代码已处理：等 1.2 秒再解，一分钟内的 402 显示「点重试」而不是再弹购买卡 |
| 支付窗打不开 | 不在 Mini App 内，或桌面版客户端不支持 `openInvoice` | 桌面端自动降级为 `window.open`，手机端必须从 Mini App 进 |
| 改了代码线上没变 | 没跑 `stamp-versions.py`，浏览器还在用旧 `?v=` 的缓存 | 先 `stamp-versions.py`，再打包重传 |
| `wrangler deploy` 报 KV not found | `wrangler.toml` 里 id 还是占位符 | 填第 4 步的 id |
| `wrangler` 报 Node 版本错误 | Node < 20 | 升级 Node |

---

## 13. 以后改代码怎么更新

| 改了什么 | 要做什么 |
|---|---|
| 前端（`js/`、`css/`、`style.css`、`index.html`） | `python tools/stamp-versions.py` → `python tools/build-dist.py` → `pages deploy dist` |
| 后端（`server/worker.js`、定价 `PACKS`） | `cd server && npx wrangler deploy`，前端不用动 |
| `wrangler.toml` 的 `[vars]` | 重新 `wrangler deploy` |
| 密钥 | `wrangler secret put XXX`，立即生效 |

`stamp-versions.py` 不能省：它按文件内容重算 `?v=` 哈希，不跑的话用户手机上还是旧 JS，你会对着正确的代码调试一个不存在的 bug。

---

## 14. 费用

| 项 | 免费额度 | 什么时候开始花钱 |
|---|---|---|
| Cloudflare Pages | 无限带宽、每月 500 次构建 | 基本不会 |
| Workers | 10 万请求/天 | 日活上千以后 |
| KV | 10 万读/天、1000 写/天 | 每次解卦 1 写，约 800 次解卦/天见顶 |
| AI | — | 每次解卦约 $0.001 |
| 域名 | — | 可选，约 $10/年 |

Stars 提现约 $0.013/星，**21 天冻结、1000 星起提**。第一笔钱到账至少三周后，别按日结做现金流计划。

---

## 定价

改定价只需要动 `server/worker.js` 里的 `PACKS`，前端会自己拉价格。
`js/ai.js` 里的 `TG_FALLBACK_PACKS` 是联网取不到价格时的兜底，记得同步改。

| 商品 | key | Stars | 折美元 | 单价 | 你的成本 |
|---|---|---|---|---|---|
| 新用户试用 | — | 送 3 次 | — | — | ~$0.03 |
| 单次解卦 | `p1` | 60 | ~$0.78 | 60 ★ | ~$0.01 |
| 10 次 | `p10` | 450 | ~$5.85 | 45 ★ | ~$0.1 |
| 30 次 | `p30` | 1050 | ~$13.6 | 35 ★ | ~$0.3 |
| 包月随便问 | `sub` | 600/月 | ~$7.8 | — | 按用量 |

**新用户的 3 次免费**（`FREE_TRIAL`）是在**读取**额度时给的默认值，不落库。第一次真解完，`consume` 会把实际剩余写回 KV，此后再读就读不到那个默认值 —— 所以用完不会重置回 3 次。改动这一项只要改 `worker.js` 里的 `FREE_TRIAL`，前端不用动：它会先查 `/api/me`，没额度才弹购买卡。

成本按 `deepseek-v4-pro` 估算（推理模型，输出含思考 token）。如果换模型，这一列要重算。单次成本远低于售价，毛利 98% 以上，真正分走钱的是手机端买星时苹果/谷歌的抽成。

为什么把单价从 15 星提到 45–60 星：这个品类的用户在**情绪高峰**上付钱（分手、面试前夜、做决定之前），15 星折合三毛钱，反而显得不值钱。提价后单量会掉一点，但收入会涨。

包月的五个实现细节，改代码时别弄丢：

- `subscription_period` 只能是 **2592000**（30 天），写别的值 `createInvoiceLink` 直接报错。
- 不写这个字段就是一次性付款；写错位置会变成「按时长扣一次钱」，用户会来吵。
- **用户自己取消不了 Stars 订阅**，只能由 Bot 调 `editUserStarSubscription`。所以 `/cancel` 是功能，不是彩蛋。
- 续费时 webhook 会带 `subscription_expiration_date`，直接采信它，别自己算 `now + 30d`。
- 会员期内解卦**先扣订阅额度、再扣次数包**。

---

## 15. 两个要处理的尾巴

**ICP 备案号。** `index.html` 底部那个 `浙ICP备2024137182号-3` 是给国内域名用的，挂在海外域名上不合适。按 `location.hostname` 决定显示与否，国内域名显示、其他隐藏。

**牌册跨设备。** 现在存 `localStorage`，换设备就没了。免费用户无所谓，**付费用户买的本命卦报告不能丢**。下一步把付费用户的牌册同步到 KV。

---

## 合规

`server/worker.js` 里的 `SYSTEM_PROMPT` 已经把护栏写死了：不谈生死疾病、不给医疗法律投资建议、不做确定性预测、不提改运开光、遇到自伤倾向立刻转介。

**这段不要为了「解得更准」去放宽**——占卜类产品被封号，从来不是因为算错，而是因为对一个具体的人下了具体的断言。同理，前端文案里不要出现「保证复合」「改运」「消灾」这类词，那是从「卖内容」掉进「诈骗」的唯一开关。
