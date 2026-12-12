<div align="center">

# 天衍 · DESTINY

**心有所惑，掷钱一问。六爻既成，卦自有言。**

一个以蓝晒图纸为视觉基调、把《周易》六十四卦做成交互式占卜体验的纯前端网页应用。

[![在线体验](https://img.shields.io/badge/在线体验-guashen.xyz-1A3D72?style=flat-square)](https://guashen.xyz/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=flat-square)](LICENSE)
[![技术栈](https://img.shields.io/badge/Vanilla-HTML%20%2F%20CSS%20%2F%20JS-2B5B84?style=flat-square)](#项目结构)
[![回归测试](https://img.shields.io/badge/Tests-83%20Passing-2E7D32?style=flat-square)](#测试)
[![零构建](https://img.shields.io/badge/Build-Zero%20Dependency-5C6BC0?style=flat-square)](#本地运行与部署)

[在线体验](https://guashen.xyz/) · [界面预览](#界面预览) · [核心特性](#核心特性) · [断卦规则](#卦是怎么算的) · [AI 解读](#ai-解读与接口配置) · [本地运行与部署](#本地运行与部署)

<br>

<img src="docs/screenshots/home.png" alt="天衍首页与伏羲六十四卦圆图" width="100%">

</div>

---

## 设计缘起

六爻本质上是六次二选一。首页环绕的**伏羲六十四卦先天圆图**本来就按二进制排列，因此起卦时它无需切换成别的隐喻：

> 每掷出一爻，圆图上不符合的那一半悄然暗去，剩下的恰是一段连续的弧；圆图将这段弧旋至正上方，以两条标线夹住。从六十四卦到三十二、十六、八、四、二，六爻既定，只余一卦。

整个站点采用原生 HTML、CSS 与 JavaScript 编写，**无账号体系、无构建步骤、无外部字体依赖**。唯一的后端是可选的统计云函数，断开或离线都不影响任何核心功能；不配置 AI 接口也能完整起卦、查阅卦辞爻辞、复制提示词或生成分享签。

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/ritual.png" alt="铜钱起卦仪式" width="100%">
      <br><sub><b>起卦仪式</b> · Three.js 3D 立体黄铜钱与伏羲圆图逐爻去半</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/result.png" alt="卦象结果页" width="100%">
      <br><sub><b>卦象结果</b> · 本卦 / 之卦原地互变、主断、象传原文与白话</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/archive.png" alt="牌册总览" width="100%">
      <br><sub><b>牌册总览</b> · 先天六十四卦方图热力索引与日期时间线</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/settings.png" alt="设置与生辰器具" width="100%">
      <br><sub><b>设置与器具</b> · 五种起卦方式、公历转农历生辰签与十二时辰钟</sub>
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <img src="docs/screenshots/admin.png" alt="后台统计看板" width="88%">
      <br><sub><b>后台统计（背面）</b> · <code>admin.html?mock</code> 演示视图，以六爻走势呈现访问与起卦数据</sub>
    </td>
  </tr>
</table>

---

## 核心特性

### 1. 五种起卦方式

在首页点击当前起卦方式就能切换。右上角「设置」也提供五种起法，点击各项旁的「?」可查看出处、算法与注意事项。

| 起卦方式 | 来源 / 原理 | 交互与特点 |
| --- | --- | --- |
| **铜钱起卦** | 传统金钱卦（三枚铜钱连掷六次） | 实时渲染的 3D 黄铜钱撒落与落地音效（可静音），区分老阴、少阳、少阴、老阳；不支持 WebGL 时平滑回退平面铜钱 |
| **占时起卦** | 《梅花易数》时间起卦原法 | 按点击「起卦」瞬间的农历年支、月、日、时辰取数，无需额外输入；原书「观梅占」算例已纳入回归测试 |
| **报数起卦** | 《梅花易数》数占法 | 点击「下一步」，输入两个 1 至 9999 的整数。首数定上卦、次数定下卦，两数之和加时辰数定动爻 |
| **生辰起卦** | 农历生辰 + 所问折数 | 公历自动换算农历，结合所问取数；同一生辰与同一问题（忽略空格、标点及全半角差异）结果保持稳定 |
| **本命卦** | 民间「终身卦」做法 | 保存生辰后直接点击「查看本命卦」。此模式只用生辰，不会把其他起法中写下的问题带入结果 |

> **可调节的起卦节奏**：设置中提供三档速度——「完整」逐爻推演；「快掷 / 加快」提速或一次连掷六爻；「直出」跳过过程直接出卦。铜钱起卦与其余推演起卦的节奏各自独立保存。

### 2. 沉浸式交互与器具

- **中途返回**：起卦过程中点击左上角「天衍」，确认结束后会保留所问，不生成牌册记录。想直接查看并保存结果时，可点「跳过，直接看结果」。
- **立体黄铜钱与音效**：基于 Three.js 烘培贴图与环境光，辅以落地与转停音效；页面加载完成后即在后台预取并预热着色器（省流量模式除外），首掷不卡顿。
- **生辰输入器具**：支持直接键入公历年月日时，也可点开「生辰签」拨动**年份刻度尺**、**农历月历**与**十二时辰钟**（不详时辰可一键按子时计）。
- **每日一卦**：首页每日展示一卦及《象曰》箴言，点击可展开详情（可在设置中关闭）。填写生辰后由生辰与当日农历决定；未填则在本地当日内固定。

### 3. 完整解卦、牌册与分享

- **本卦与之卦**：有动爻时可切换卦画，对照变化前后的阴阳爻。主断始终依这次起卦的变爻取辞规则展示。点击任意一爻可展开白话。
- **牌册（本地历史）**：浏览器本地保存最近 50 条记录，按日期组织，支持回看、单条删除与清空。手机上先显示记录，点「展开方图」可查看伏羲先天方图。抽到过的卦依次点亮，次数越多越亮，点击单格可筛选该卦。
- **起卦签（分享图）**：生成纸质书签风格的分享图，支持下载、复制，移动端可长按保存。每次打开预览时默认隐藏所问，需要时可勾选附上。图片和链接的选项相互独立。
- **分享链接**：生成带卦象状态的只读链接，接收者打开可见同一卦（标注来自朋友分享，不写入对方牌册）；默认不携带所问，勾选后才附带。社交平台转发自带 Open Graph 封面卡片（底稿见 `tools/og.html`）。

---

## 卦是怎么算的

- **主断取辞**：严格遵循朱熹《易学启蒙》变爻取辞法：
  - 无变爻 → 看本卦卦辞
  - 一爻变 → 看本卦该动爻爻辞
  - 二爻变 → 以上位动爻为主
  - 三爻变 → 本卦与之卦卦辞并参
  - 四、五爻变 → 看之卦不变之爻
  - 六爻全变 → 看之卦卦辞（乾、坤二卦用「用九」「用六」）
- **卦序标注**：采用通行本（文王序），如山风蛊为第十八卦。
- **生辰与本命卦**：借用《梅花易数》取数规则（年取地支数，月、日取农历，加时辰定上卦、下卦与唯一动爻）；将问题折算入数为本项目自有设计。不包含四柱排盘、大运、流年，非传统命理排盘工具。
- **吉 / 平 / 凶印章**：每卦固定的粗略标注，不随变爻变化。

---

## AI 解读与接口配置

结果页常驻「AI 解读」一栏，提供两种使用方式：

1. **零配置复制提示词**：无需填写任何 API Key，点击「复制提示词」即可一键复制包含所问、起卦方式、本卦/之卦、六爻原文、动爻与主断的完整提示词，直接粘贴到 DeepSeek、豆包、Kimi、ChatGPT 等任意对话工具中解卦。
2. **站内直连接口**：在右上角「设置」中开启「AI 解读」，填入兼容 OpenAI Chat Completions 格式的接口地址（通常填至 `/v1`，程序自动拼接 `/chat/completions`）、API Key 与模型名称，支持保存最多 **5 套配置**、自定义提示词模板、测试连接及开启「起卦后自动解读」，解读结果可随记录存入牌册。

> **跨域提示**：站内请求由浏览器直接发出。若遇到 CORS 跨域拦截，需目标服务支持跨域或使用你信任的反向代理；更换模型名称无法解决跨域问题。

---

## 数据与隐私

- **完全本地存储**：生辰、设置、牌册记录与 AI 密钥均保存在当前浏览器的 `localStorage` 中，无云端同步；清除浏览器站点数据会一并清空，重要记录建议及时保存起卦签。
- **密钥安全**：请求站内 AI 时，密钥会作为认证头直接发往你填写的接口地址，所问与卦象一并发送。请只填写可信服务，切勿将真实密钥写入源码或提交到仓库。
- **匿名访问统计（仅正式部署环境）**：在正式域名（CloudBase / GitHub Pages）上，页面会向云函数 `logReading` 上报基础访问（`visits`，仅留来路域名）与起卦事件（`readings`，仅记录本卦、之卦、变爻与起卦方式），附带 `?from=` 来源参数、本地随机匿名 ID 与 User-Agent。**不记录所问内容、IP、生辰、设置、牌册与密钥**；本地打开不会上报，被拦截或断网时静默跳过。
- **后台数据看板**：通过 `admin.html` 输入密码后由云函数 `adminStats` 拉取统计视图（每日走势、来源、热门卦、时段分布）。本地可用 `admin.html?mock`（或 `?mock=empty`）以模拟数据预览界面，密码任意输入即可进入（输入「错」可演示鉴权失败态）。

---

## 本地运行与部署

### 本地启动

下载仓库后直接双击 `index.html` 即可体验；如需调试 AI 接口或图片复制功能，建议通过本地 HTTP 服务访问以避开 `file://` 限制：

```sh
python -m http.server 8000 --bind 127.0.0.1
```

随后在浏览器打开 <http://localhost:8000>。

### 静态托管部署

无需构建，将以下静态文件与目录保持原有相对路径上传至任意静态托管平台（GitHub Pages、CloudBase 静态托管、Cloudflare Pages、Vercel 等）即可：

- **需要部署**：`index.html`、`admin.html`、`style.css`、`data.js`、`html2canvas.min.js`、`og.jpg`、`apple-touch-icon.png`、`beian-police.png`，以及 `js/`、`fonts/`、`coins3d/` 目录
- **无需上传**：`tests/`、`tools/`、`cloudfunctions/`、`docs/`

<details>
<summary><b>进阶部署：CloudBase 统计云函数、缓存版本号与字体子集裁剪</b></summary>

#### 1. 部署统计云函数（可选）

统计相关代码位于 `cloudfunctions/`，环境配置在 `cloudbaserc.json`：

1. 在 CloudBase 文档型数据库中创建 `visits` 和 `readings` 两个集合，权限均设为「仅管理端可读写」，并各为 `created_at` 建立索引。
2. 安装依赖并部署云函数：

```sh
(cd cloudfunctions/logReading && npm i --omit=dev)
(cd cloudfunctions/adminStats && npm i --omit=dev)
tcb fn deploy logReading --path /api/reading --install-dependency false --force
tcb fn deploy adminStats --path /api/admin-stats --install-dependency false --force
```

3. 在控制台为 `adminStats` 配置环境变量 `ADMIN_PASSWORD`（不要写入仓库）。若更换部署域名或环境，请同步修改 `js/track.js` 的 `TRACK_ENDPOINT` 与 `TRACK_SITES`、`admin.html` 的 `API`、两个云函数中的 `ALLOWED_ORIGINS` 以及 `cloudbaserc.json` 的 `envId`。

#### 2. 更新静态资源缓存版本号

`index.html` 引用的样式和脚本均带有基于文件内容哈希生成的 `?v=` 参数。修改代码后运行：

```sh
python tools/stamp-versions.py
```

忘记更新时，回归测试会自动提醒。

#### 3. 重新裁剪内置字体子集

站内标题使用**站酷小薇**、正文使用**思源宋体**，均已裁剪为本地子集放在 `fonts/`（含按 `unicode-range` 按需加载的 GB2312 一级常用字扩展包 `fonts/NotoSerifSC-ext.css`），不依赖外网。若新增了卦辞、爻辞或界面文案导致出现字集外的汉字（回归测试会检测提示），下载原字体后重新裁剪：

```sh
pip install fonttools brotli
python tools/subset-font.py /path/to/ZCOOLXiaoWei-Regular.ttf
python tools/subset-text-font.py "/path/to/NotoSerifSC[wght].ttf"
# 若修改了 admin.html 文案，同步更新后台字体子集：
python tools/subset-admin-font.py /path/to/ZCOOLXiaoWei-Regular.ttf
# 完成后刷新资源版本号：
python tools/stamp-versions.py
```

</details>

---

## 项目结构

> 脚本间未使用模块打包工具，依赖顺序由 `index.html` 中的 `<script>` 声明顺序决定，调整时请留意先后关系。

| 路径 | 说明 |
| --- | --- |
| `index.html` / `style.css` | 主页面结构、全部样式与蓝晒图纸动效 |
| `data.js` | 六十四卦原文、爻辞、象传、白话解读、吉凶标注与箴言 |
| `js/core.js` | 五种起卦算法、变卦计算、文王卦序、提示框与通用工具 |
| `js/lunar.js` | 公历转农历（1900–2100）与干支纪年 |
| `js/zodiac.js` | 十二生肖线稿（源自 OpenMoji，CC BY-SA 4.0） |
| `js/glyphs.js` | 卦画 SVG、可动画爻条、先天序数与平面铜钱 |
| `js/cosmos.js` | 伏羲六十四卦图层：首页圆图、刻度盘转动、逐爻去半与转场飞入（Web Animations 合成线程驱动） |
| `js/coins3d.js` | 3D 立体黄铜钱（Three.js）：预热、撒落物理动画、运动模糊与落地音效 |
| `js/ritual.js` | 起卦仪式编排：掷钱与逐爻揭卦 |
| `js/divination.js` | 起卦主流程、生辰/梅花取数、主断计算与结果页渲染 |
| `js/daily.js` | 每日一卦与箴言逻辑 |
| `js/history.js` / `js/settings.js` | 牌册（先天方图与时间线）、设置面板状态管理 |
| `js/instruments.js` | 生辰交互器具（年份刻度尺、农历月历、十二时辰钟）与 AI 配置页签 |
| `js/ai.js` / `js/share.js` | AI 接口请求、多配置档案、提示词复制、起卦签与分享链接 |
| `js/theme.js` / `js/track.js` / `js/main.js` | 视图转场、匿名访问上报、应用初始化与事件绑定 |
| `admin.html` / `cloudfunctions/` | 后台统计看板与 CloudBase 云函数（`logReading`、`adminStats`） |
| `fonts/` / `coins3d/` | 本地字体子集（SIL OFL 授权）、Three.js 与铜钱贴图/音效素材 |
| `tools/` | 封面底稿（`og.html`）、字体裁剪脚本与资源版本戳工具 |
| `tests/` | 自动化回归测试套件 |
| `docs/screenshots/` | README 页面展示截图 |

---

## 测试

环境安装 Node.js 即可直接运行，无需额外依赖：

```sh
node --test
```

当前包含 **83 项回归测试**，覆盖以下场景。
- 全部 4,096 种六爻组合的变卦与朱熹主断一致性校验
- 伏羲圆图逐爻去半（64 → 1 每次剩余均为连续弧段）与文王卦序编号
- 梅花易数「观梅占」算例、报数校验、生辰晚子时边界与每日一卦分布
- 标题与正文字体子集缺字检测、静态资源 `?v=` 版本号一致性
- 牌册重绘缓存、分享链接、起卦签内容以及设置/AI 请求异常分支处理
- 弹层焦点、牌册存储失败、掷钱动画回退和后台统计分页边界
- 起卦中途取消与继续、本命卦忽略旧问题、返回时仅关闭最上层弹窗

> 测试完全基于模拟的存储、时钟、DOM 与接口运行，不会读取本地浏览器数据或调用真实 AI 服务。卦辞爻辞对照通行本整理并加标点，测试确保六爻齐全且九/六与卦画一致。

---

## 开源协议与素材致谢

本项目主代码基于 [MIT License](LICENSE) 开源；引用的第三方素材各自遵循其原协议：

- 标题与正文字体：**站酷小薇**、**思源宋体**（SIL OFL 授权，详见 `fonts/OFL.txt` 与 `fonts/OFL-NotoSerifSC.txt`）
- 十二生肖线稿：[OpenMoji](https://openmoji.org)（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)，`js/zodiac.js` 沿用同协议）
- 3D 渲染引擎：[three.js](https://threejs.org)（MIT 授权）
- 铜钱落地音效底稿：[BigSoundBank #0193](https://bigsoundbank.com)（CC0 授权，经降调并与合成闷响/转停声叠加处理）

---

## 反馈与说明

- 遇到问题或有改进建议，欢迎提交 [Issue](https://github.com/Amres-1696/Divination/issues)，尽量附上操作步骤、浏览器环境与截图（涉及 AI 接口请遮挡密钥）。
- **免责声明**：卦可以看，事情还是得自己拿主意。本项目按《周易》文化体验与占卜游戏设计，不保证任何预测结果。
