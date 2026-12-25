<p align="center">
  <img src="public/brand/loop-logo.png" alt="Loop 创作者增长平台" width="96" />
</p>

<h1 align="center">Loop 创作者增长平台</h1>

<p align="center">
  一个人的内容流水线：收集、创作、排期、发布、复盘。<br />
  机器干重复的活，你拍板发什么、什么时候发。
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-PolyForm%20Noncommercial%201.0.0-blue?style=flat-square" alt="License: PolyForm Noncommercial 1.0.0" /></a>
  <img src="https://img.shields.io/badge/Node-%E2%89%A520.19-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node ≥ 20.19" />
  <img src="https://img.shields.io/badge/Vue-3-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white" alt="Vue 3" />
  <a href="#交流群与联系我们"><img src="https://img.shields.io/badge/%E5%BE%AE%E4%BF%A1%E4%BA%A4%E6%B5%81%E7%BE%A4-%E6%89%AB%E7%A0%81%E5%8A%A0%E5%85%A5-07C160?style=flat-square&logo=wechat&logoColor=white" alt="微信交流群" /></a>
  <a href="https://github.com/one-person-lab/media-hub/pulls"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen?style=flat-square" alt="PRs Welcome" /></a>
</p>

<p align="center">
  <a href="#功能一览">功能一览</a> ·
  <a href="#交付方式">交付方式</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#发布的两种走法">发布方式</a> ·
  <a href="#交流群与联系我们">交流群</a> ·
  <a href="#商业许可">商业许可</a>
</p>

<p align="center">
  <img src="public/oss/board.png" alt="看板：总粉丝、近 7 日播放趋势、待处理与发布节奏" width="100%" />
</p>

Loop 面向**一个人做多个平台账号**的场景：收集、创作、排期、发布、复盘共用同一份数据和同一条队列，不用在文档、表格、各平台后台之间来回搬内容。

开源版供**学习与个人练习**，功能完整；商用请走云订阅或商业私有化，见[商业许可](#商业许可)与 [COMMERCIAL.md](COMMERCIAL.md)。

想先看长什么样：打开 [网页版](https://media.buildhub.cn/?utm_source=github&utm_campaign=readme) 登录试用，或 clone 下来本机跑（本机不设登录）。

---

## 交付方式

| 用法 | 适合谁 | 入口 |
|------|--------|------|
| **云订阅** | 个人创作者，马上用 | [media.buildhub.cn](https://media.buildhub.cn/?utm_source=github&utm_campaign=readme) · 会员中心微信扫码 |
| **商业私有化** | 公司 / 团队，数据自管 | [loop.buildhub.cn/#pricing](https://loop.buildhub.cn/#pricing) · 咨询私有化 |
| **开源个人版** | 学习、非商用自建 | 本仓库 · [PolyForm Noncommercial](LICENSE) |

云订阅价目（与线上一致）：免费版永久免费；Pro ¥39/月 或 ¥299/年；创始会员 ¥699 终身（限前 100 名）。细则见 [COMMERCIAL.md](COMMERCIAL.md) 与 [官网定价](https://loop.buildhub.cn/#pricing)。

---

## 功能一览

| 阶段 | 机器替你做的 | 你做的 |
|------|------------|--------|
| 收集 | 扩展一键收整篇笔记；按关键词搜爆款，OCR 提取完整脚本 | 星标认下值得做的 |
| 创作 | 按你的知识库与产品视角写正文、配文、标签、首评；配图按内置版式渲染 | 改稿、拍板 |
| 排期 | 草稿存进草稿箱后自动上日历 | 定日期 |
| 发布 | 到点直接发出去，或只推草稿箱 | 看过再发 |
| 复盘 | 按账号回填数据，比对不同结构的表现 | 看结论，喂给下一条 |

### 收集

<p align="center">
  <img src="public/oss/viral.png" alt="爆款采集：封面墙与拆解评分" width="100%" />
</p>

两条线。**灵感库**（手动）：刷到好内容，浏览器扩展一键入库（整篇笔记 + 逐页源图），或 `npm run capture -- '<url>'` 链接捕获。**爆款采集**（自动）：`npm run viral` 按 `config/viral.json` 里的关键词搜最热，取回封面、标题、作者、点赞与链接，最后在本机 OCR 提取完整脚本。两条线都没有封面的不收——封面是这条内容值不值得看的第一道判断。

### 创作

<p align="center">
  <img src="public/oss/studio.png" alt="创作台：多平台版本编辑与手机真机预览" width="100%" />
</p>

认下一条爆款，**一键同款**一次建齐作品与各平台稿。创作台按账号分组，图文与视频两条线：配图按内置版式直接渲染，视频走内置视频编辑器，右侧支持真机预览与多平台状态切换（已发布 / 已存草稿 / 跳过此平台）。写稿读你自己的知识库与产品视角，不抄原文（见 [AI 能力](#ai-能力)）。

### 发布的两种走法

<p align="center">
  <img src="public/oss/calendar.png" alt="发布日历：一篇内容一条，按平台泳道排期" width="100%" />
</p>

| 走法 | 机器做到哪 | 适合 |
|------|-----------|------|
| 直接发布 | 到点把稿子发出去 | 流程跑顺、信得过 |
| 只推草稿箱 | 稿子保存到平台草稿箱，你看过再发 | 规避风险，发之前百分百确定没问题 |

默认只推草稿箱；可以在账号上改默认，也可以逐条覆盖。平台验证码是风控，最后一下必须人点，所以没有「一键全自动发布」。

### 复盘

<p align="center">
  <img src="public/oss/analytics.png" alt="数据复盘：发布、粉丝、播放与互动按周期比对" width="100%" />
</p>

按账号回填播放、粉丝、互动，比对不同结构的表现，结论喂给下一条内容。转化数据（下载量 / Stars / 访问）填在文章 md 的「## 转化数据」段，与内容数据并列复盘。

---

## 快速开始

```bash
git clone https://github.com/one-person-lab/media-hub.git
cd media-hub
npm install
npm run dev
```

打开 `http://127.0.0.1:5173`，本机不设登录。先把 forge 里两份模板改成你自己的定位与写稿规范——`账号定位.md` 写你的定位，`创作规范.md` 写你的写稿规则。

界面、配图渲染、复盘开箱即用；采集、发布、授权这些平台侧动作要先把浏览器接上。

<details>
<summary><b>接上浏览器（采集 / 发布 / 授权）</b></summary>

所有平台侧动作走 ego-browser 里你已登录的会话，不做云授权 / OAuth。换一台机器要人工完成四步：

```bash
# 1) 装 ego-browser CLI，启动 Ego Lite，在它的界面里建一个干净 profile
#    （浏览器扩展自动建的那种 profile 会撞平台风控）

# 2) 登记你自己的号
cp config/accounts.example.json config/accounts.json   # 改 nickname，这文件不进 git
#    之后加号（包括同平台第二个号）都在工作台「授权」页点「新增账号」：选平台扫码，账号名由平台后台自动读出，
#    账号身份与独立浏览器 profile 由工作台按 config/platforms.json 补齐

# 3) 在 Ego Lite 里逐平台扫码登录（小红书 / 抖音 / …）
#    入口在工作台「账号」页：未登录的条目上是「去授权」，二维码直接摆在弹层里

# 4) 回认登录信息并采一次数，通了才算接上
npm run publish-check
```

`ffmpeg` / `ffprobe` 不用往机器上装：「设置 · 环境」页点「安装」装进包内 `bin/`（等价 `npm run fetch:bin`），同一页逐条报本机环境的已装 / 未装。

</details>

<details>
<summary><b>桌面客户端（macOS / Windows）</b></summary>

侧栏底部的下载图标打开「客户端下载」弹窗：macOS（Apple 芯片 / Intel）、Windows 10 及以上 64 位。包由 `scripts/build-app.mjs` / `scripts/build-app-win.mjs` 打出，放在 `release/`，服务端从 `/__download/` 直接发出。加平台或换版本改 `config/downloads.json` 一行。

- **Windows** 是便携包：解压双击 `MediaHub.exe` 即用，自带 Node 运行时。采集、存草稿另装 ego-browser，视频渲染另配 `ffmpeg.exe`。无代码签名，SmartScreen 首次提示点「更多信息 → 仍要运行」。
- **macOS** 默认本机临时签名，首次被拦时在访达按住 Control 点 App →「打开」。要正式签名需 Apple Developer 账号：

```bash
xcrun notarytool store-credentials "media-hub-notary" --apple-id <Apple ID> --team-id <Team ID> --password <App 专用密码>
WORKBENCH_SIGN_IDENTITY="Developer ID Application: <名字> (<Team ID>)" WORKBENCH_NOTARIZE=1 node scripts/build-app.mjs
```

</details>

<details>
<summary><b>部署到公网与登录（可选）</b></summary>

数据都在本机，本机不登也进得去。这道门是给部署到公网那份准备的：没会话的人打开只看得到空位。

```bash
cp .env.example .env      # .env 不进 git，也不进公开快照
```

- **邮箱验证码**：填 `SMTP_*` 五项。没配邮件服务也能登——验证码打进 dev server 日志，去日志里抄。
- **GitHub**：建 OAuth App，回调 `http://<你的域名>/__auth/github/callback`，Client ID 与 Secret 填进 `.env`。
- **Google**：建「Web 应用」型凭据，重定向 URI 填 `http://<你的域名>/__auth/google/callback`，同意屏幕只勾 openid / email / profile。换 token 由服务端发请求，机器要能连上 Google；`dev` / `serve` / `app` 会先读 macOS 系统代理，其余平台自己带 `HTTPS_PROXY`。境内云主机多半直连不通，那种机器别填这两行。
- **微信**：open.weixin.qq.com 建「网站应用」，要过人工审核（营业执照等），没批下来别填凭据。微信只回 openid/unionid，不回邮箱。
- **白名单**：公网那份填 `WORKBENCH_ALLOW_EMAILS`（逗号分隔），只有名单里的邮箱发得出验证码，GitHub / Google 回来也过同一道名单；没配就是一个都不放。微信走 `WORKBENCH_ALLOW_WECHAT`（`*` 全放），被挡用户的身份键会打进服务器日志。

四条都没配时本机照常进。同一邮箱不管验证码、GitHub 还是 Google 进来都并到同一个账号；微信扫码默认可单独成号（不必有邮箱）。已登录后可在账号菜单里绑定微信或绑定邮箱，绑完后两种登录进同一工作区。网页版（`WORKBENCH_REMOTE=1`）按登录用户隔离 content / metrics / 账号表。

</details>

---

## 接入你自己的产品

引擎不认品牌，只认 `config/` 里的一份配置。复制一份改字段：

```bash
cp config/targets/example.mjs config/targets/my-product.mjs
```

然后改 `config/active-target.mjs` 里的那一行 import，指向你的文件。

| 字段 | 作用 |
|------|------|
| `type` | `app` / `website` / `shop` / `course` / `service` |
| `brandName` | 品牌名，写稿时注入 |
| `productPerspective` | 产品视角要点，写作时的落点 |
| `signature` | 平台签名 |
| `brandTag` | 品牌话题标签 |
| `landing` | 转化落点：内容把人送到哪，自动拼 UTM，可按条归因 |

详见 `config/README.md`。

---

## AI 能力

创作脚本要调模型，key 放在仓库外：

```bash
mkdir -p ~/.config/media-hub
echo '你的KEY' > ~/.config/media-hub/dashscope.key
```

任何兼容 OpenAI Chat Completions 协议的服务都能接（默认指向阿里云百炼）：

```bash
LLM_BASE_URL=https://api.openai.com/v1 LLM_MODEL=gpt-4o-mini npm run dev
```

| 环节 | 做什么 | 依赖 |
|------|--------|------|
| 采集 | 从创作者后台抓数据，正则按「中文标签 + 数值」提取，不依赖 CSS 类名 | 浏览器自动化 + 已登录的创作者后台 |
| 拆解 | 读一篇爆款笔记，输出标题句式 / 钩子 / 版式 / 可借鉴手法 | LLM |
| 创作 | 按作品 + 知识库方法论 + 拆解结论，生成原创正文 / 配文 / 标签 / 首评 | LLM |
| 复盘 | 补齐数据，比对不同结构的表现 | 无 |

**原创铁律**：拆解只产出结构结论，创作只读结论、不读原文；具体内容必须结合你自己的产品视角和生活场景重写。

---

## 架构

```
content/**/*.md            内容（作品、创作稿、知识库）
      │  scripts/build-data.mjs 解析
      ▼
src/data/generated.json    构建时自动生成（.gitignore）
      │
      ▼
src/data/store.ts → 各视图渲染
```

改内容不用改代码，刷新即见；换数据底座只替换解析脚本，界面层不动。

```
├── config/          推广对象与平台配置（可插拔）
├── content/         内容库
├── src/             Vue 3 界面（views / components / data/store.ts）
├── scripts/         数据构建、采集、推草稿、开源导出
├── templates/       配图版式与示例配置
└── extension/       浏览器扩展（采集入口）
```

技术栈：Vue 3（`<script setup>`）+ TypeScript + Vite + Tailwind CSS 4，图标 Lucide，深浅两套主题。

---

## 这个仓库不包含什么

- **不包含原作者的方法论**。`forge/knowledge-base/` 两份是随导出注入的模板，运营方法属于个人 know-how。
- **不包含原作者的赛道关键词与目标值**。`config/viral.json`、`benchmarks.json`、`goals.json` 随导出换成中性示例（字段一致，脚本照跑）。
- **不包含采集到的第三方内容**（他人笔记原文、封面图、对标账号头像）——版权问题，且与「只取结构不抄原文」的原则冲突。
- **不包含任何真实账号数据**与账号登记（`config/accounts.json` 只出模板）。
- **不含一键全自动发布**。平台验证码是风控，必须人点最后一下。

---

## 路线图

| 接口 | 做什么 | 状态 |
|------|--------|------|
| 出口 | `landing` 生成带 UTM 的落地链接 | 已实现 |
| 获取方式 | 从产品侧取料（release / changelog）自动变成一条要做的内容 | 待做 |
| 回流 | 转化数据自动采集，与内容数据并列复盘 | 可手填，自动采集待做 |

---

## 交流群与联系我们

欢迎加入 Loop 专属创作者交流群，一起交流多平台工作流、部署配置与版本动态。

<table align="center">
  <tr>
    <td align="center" width="240">
      <img src="public/oss/wechat-qr.jpg" alt="微信扫码加入 Loop 专属交流群" width="200" />
      <br />
      <sub>扫码添加微信，备注 <b>Loop</b> 拉你入群</sub>
    </td>
    <td>
      <ul>
        <li><b>专属交流群</b>：扫码添加微信好友，备注 <code>Loop</code>，邀你进群交流使用技巧、工作流经验与新版本抢先体验。</li>
        <li><b>问题反馈与建议</b>：提交至 <a href="https://github.com/one-person-lab/media-hub/issues">GitHub Issues</a>，方便大家检索和跟进。</li>
        <li><b>商务合作 / 私有化部署</b>：发送邮件至 <a href="mailto:buildhub@163.com">buildhub@163.com</a>，或访问 <a href="https://loop.buildhub.cn/#pricing">官网定价</a>（微信备注「私有化」）。</li>
        <li><b>官方入口</b>：<a href="https://loop.buildhub.cn">loop.buildhub.cn</a> · <a href="https://media.buildhub.cn/?utm_source=github&utm_campaign=readme">网页版试用</a></li>
      </ul>
    </td>
  </tr>
</table>

---

## 商业许可

开源版按 [PolyForm Noncommercial](LICENSE) 授权：学习、个人练习、非商业组织使用免费；**任何商业用途需付费**——包括为公司运营账号、接单、并入付费服务。

| 路径 | 怎么买 |
|------|--------|
| 云订阅 | [media.buildhub.cn](https://media.buildhub.cn/?utm_source=github&utm_campaign=commercial) → 会员中心 → 微信扫码 |
| 商业私有化 | [官网定价](https://loop.buildhub.cn/#pricing) →「咨询私有化」（微信备注「私有化」） |

细则见 [COMMERCIAL.md](COMMERCIAL.md)。技术问题欢迎开 Issue；**商务与采购请走官网，不要用 Issue 谈。**

---

## 贡献

欢迎 issue / PR。两点请先对齐：

1. 不要把引擎和具体产品耦合起来，产品差异走 `config/`。
2. 不要提交真实运营数据和第三方内容。

贡献的代码按本仓库许可证授权。

---

## License

[PolyForm Noncommercial 1.0.0](LICENSE) —— 非商业许可证：学习与个人使用免费，商用见[商业许可](#商业许可)与 [COMMERCIAL.md](COMMERCIAL.md)。

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=one-person-lab/media-hub&type=Date)](https://star-history.com/#one-person-lab/media-hub&Date)