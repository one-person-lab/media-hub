# 配置目录 config/

这里放两类东西：**推广什么**（PromotionTarget，可插拔）和**用哪些号发**（账号登记与采集口径）。

## 推广对象（PromotionTarget）

引擎不写死任何具体产品，推广什么由这里的配置决定。

- `promotion-target.mjs` —— 类型注册表 `TARGET_TYPES`（app / website / shop / store / service / course / other）+ `makeTarget()` 工厂 + `targetUi()` 界面投影。每种类型带默认「转化目标」「变现 / 复盘指标口径」，外加一组界面描述符（素材槽 `slots`、「那一行怎么问」`entryLabel`、状态词 `statuses`），品牌页与新建弹层只从 `targetUi()` 取。
- `targets/<名>.mjs` —— 一个具体的推广对象实例。目前只有 `example.mjs`（中性示例，APP 型）。
- `active-target.mjs` —— 当前激活的实例（切换点）。

## 如何新增一个推广对象（比如推广自己的店铺）

1. 复制 `targets/example.mjs` 为 `targets/my-shop.mjs`
2. 改字段：`type` 改 `'shop'`、`brandName` / `productPerspective` / `signature` / `brandTag` / `landing` 换成你自己的
3. 把 `active-target.mjs` 的 import 改成 `./targets/my-shop.mjs`

**引擎零改动** —— 拆解、创作、复盘指标口径会自动跟着类型走。

## 字段说明

| 字段 | 作用 |
|---|---|
| `type` | 内置类型之一，决定转化目标与指标口径 |
| `brandName` | 署名 / 品牌标签用的名字 |
| `productPerspective` | 产品视角（创作必须结合的视角），3 条左右 |
| `signature` | 正文署名（如 `— 你的品牌`） |
| `brandTag` | 品牌话题标签（如 `#你的品牌`） |
| `landing` | **转化落点**：内容最终把人送到哪（见下） |

## landing —— 内容把人送到哪

没有它，内容发出去就没有引流路径，转化全靠用户自己搜；也没法回答「这条内容有没有用」。

```js
landing: {
  primary: 'https://apps.apple.com/app/idXXXX',   // 主落地链接
  byPlatform: {
    // 小红书正文放外链会被限流 → 走主页 / 评论区
    小红书: { url: '...', placement: '主页 / 评论区' },
    公众号: { url: '...', placement: '阅读原文' },
  },
  utm: true,   // 默认开
}
```

工作台会自动给每条内容生成**带 UTM 的落地链接**（`utm_source=<平台>&utm_medium=social&utm_campaign=<活动标识>`），
在「创作台详情」和「发布日历」都能一键复制 —— 有了 UTM 才能在统计后台按条归因。

**campaign 想短一点**，就在文章 md 的「创作信息」里填一行 `- 活动标识：xxs-0901`；
留空则用文章文件名（中文会被 URL 编码成长串）。

> `TARGET_TYPES` 里每种类型声明的复盘指标（app 的 downloads / website 的 visits …）
> 目前是**口径说明**，数据靠手填在文章 md 的「## 转化数据」段，在「数据复盘」里看。

---

## 账号登记（accounts.json）

一条 = 一个号，**同一个平台可以挂多个号**。账号页、发布日历的泳道、创作台「能不能推」、数据复盘的分平台，全都读这一份。
它和 `favorites.json`、`capabilities.json` 一样说的是「这台机器上有哪些号、登没登录」，所以**不进 git**：`cp accounts.example.json accounts.json` 填自己的。

| 字段 | 作用 |
|---|---|
| `platform` | 平台中文名，决定发什么形态（图文 / 贴图 / 动态） |
| `key` | 平台机读名，图表配色按它取（`xiaohongshu` / `douyin` / …）；同时是本机存这个号登录信息的文件名，同平台两个号必须各有各的 `key` |
| `id` | 这个号在本仓的身份：**发布排期目录名**、md 里「草稿已推-x」的后缀、登录信息缓存的键。老登记不写 `id`，默认取 `platform` |
| `script` | 一键推草稿的脚本路径；文件不存在 = 这个号推不了（创作台会灰掉） |
| `backend` | 该平台创作者后台地址，「去授权」和登录信息检测直达这里 |
| `nickname` | 号主昵称，收藏搬运靠它滤掉「自己的笔记」 |
| `group` | 这个号属于哪个分组，存的是 `account-groups.json` 里的组 id；不写算默认分组。推送与发布以分组为单位，所以它是账号的属性，不是稿子的属性 |
| `quickLogin` | 登录页上那枚「不用扫码」的按钮名（公众号 / 视频号 = 微信快捷登录），授权弹层据此多给一个按钮 |
| `note` | 人话备忘（各平台的坑写这里） |

**加号走界面，不手改这份**：工作台「授权」页右上「新增账号」→ 选平台扫码，昵称由平台后台自动读出，读不出才补填一个显示名。
平台级的 `script` / `backend` / `quickLogin` / `note` 从 `platforms.json` 抄，`id` / `key` 现推，
落盘后自动接上扫码。改名在账号详情里做，只动 `nickname`（`id` 是目录名与登录信息键，动了会断链）。

**同平台多号怎么隔开**：扫完码那一次，这个号的登录信息单独存进 `metrics/account-cookies/<key>.json`（本机、不入库）。
采集、检测、推草稿替哪个号干活，就先把浏览器里的登录信息换成那个号那套，干完换回去。
一个平台只有一个号时整套流程都不碰登录信息。以前那种「去 Ego Lite 里再建一只浏览器 profile」已经不要了。

`platforms.json` 是**平台模板表**：一个平台一条，`platforms` 数组。加一个新平台要同时给 `scripts/publish-check.mjs` 的 `CHECKS` 补采集器，光在这里加一条是加不出来的。

**硬约束**：稿子必须躺在 `content/Projects/发布排期/<id>/待发布/` 或 `已排期/YYYY-MM/` 下，目录名要和这里登记的 `id` 对上，否则 `gen:data` 直接报 R4 违规停下。

## 账号分组（account-groups.json）

「一次要动哪几个号」的答案。授权页左栏一栏一个组，创作台的推送范围和发布都按组交排——不再一个号一个号点。

```json
[{ "id": "default", "name": "默认分组" }, { "id": "g1", "name": "母婴号矩阵" }]
```

- `id` 是号上 `group` 字段引用的键，改名只动 `name`（动了 `id`，组里那些号当场失联）。
- `default` 这条删不掉：没归组的号都落在它上面。删别的组时，组里的号先回默认分组，不留悬空引用。
- 和 `accounts.json` 一样说的是这台机器上有哪几批号，**不进 git**：`cp account-groups.example.json account-groups.json`。
- 建组、改名、删组、移组都走授权页，不手改这份。

## 其余三份口径文件

改口径只动这几个文件，脚本里不硬编码：

- `viral.json` —— 爆款采集：按哪些关键词搜最热、点赞门槛、时间窗口、每平台留几条、真人露脸的要采不要采
- `benchmarks.json` —— 对标账号：同样一批关键词去找「发过这个题材的作者」，再按 粉丝量 × 近期爆款 × 活跃度 打分建档
- `goals.json` —— 「今日」页的三读数（播放 / 涨粉 / 变现）：目标值、统计窗口、从哪个平台的哪个指标取
- `favorites.json` —— 收藏搬运：自己主页的 user id（用来判断哪些是「自己的笔记」）与翻页上限

## 桌面版定时（auto-run.json）

定时任务由装好的桌面版交给本机服务的任务队列执行，不往 macOS 加登录启动项——与界面上手动触发共用同一浏览器，同一时刻只干一件事。

| 字段 | 作用 |
|---|---|
| `name` | 运行记录里显示的名字 |
| `task` | 要跑哪项任务，只能填任务清单里的键：`viral` / `publish-check` / `benchmark` / `collect` / `favorites`（填错则每天到点报未登记） |
| `at` | 本机时刻 `HH:MM`；到点后加 0～`jitterMin` 分钟随机偏移，同一天不变 |
| `graceMin` | 浏览器被占用时最长等待多久，超时记「今天跳过」 |
| `cooldownMin` | 写在顶层：两项之间最短间隔（默认 12 分钟）。多项待补时不会连续开 |

- 成败记在 `metrics/auto-run.json`（本机、不入库）：每天每项一次；失败当天不自动重试，用户在界面上手动再跑。
- 应用没开着就不跑，错过的在下次启动时按当天执行时刻先后补。
- 删掉 `jobs` 里的一行 = 关掉该项；整份文件删掉 = 不定时。

## 桌面客户端下载（downloads.json）

`items` 里一条一个安装包，`file` 是 `release/` 下的文件名。打出来的包不进 git：服务端每次现扫 `release/`，文件大小与版本自动算好，没打出来的包不会在「客户端下载」弹窗里出现。

| 字段 | 作用 |
|---|---|
| `id` | 这一条的身份，界面按它排条目 |
| `os` / `arch` / `minOS` | 弹窗上的系统与芯片读数 |
| `file` | `release/` 下的文件名，下载路由只认这里登记过的名字 |
| `url` | 可选：包放在别处时写绝对地址；不写就走同源 `/__download/<file>` |
| `version` | 可选：不写就用 `package.json` 的版本 |

加一个平台（Intel Mac / Windows）：把包放进 `release/`，照上面加一行即可，界面、能力读数、演示站产物都读同一份清单。

静态托管的演示站没有 `/__download/` 路由，构建时默认把下载地址拼成 `https://media.buildhub.cn` 的绝对地址（换域名用 `WORKBENCH_PUBLIC_URL` 覆盖），这样静态那份也能直接下到主站上的包。


## 模型与出图（llm.json）

`llm.json` 分四路：文案（chat）、拆解（agent）、看图（vision）、出图（image），各配各的 `baseUrl` / `model`，Key 单独落 `~/.config/media-hub/` 不进 git。

出图有两条路，界面不用选：

- **HTTP 出图**：`image.baseUrl` + `image.model` 配好且 Key 在位就走它（如智谱 cogview）。
- **智能体出图（自动兜底）**：HTTP 缺 Key 或该服务被停用时，自动改走本机 codebuddy 智能体的内置文生图，对话模型由 `image.agentModel` 配（默认 `hy4std`），文生图模型由 `image.t2iModel` 配（空 = 智能体默认 `hy-image-3.5`，右下角带「AI生成 WORKBUDDY」水印；要无水印可配 `kling-image-v4`，已实测右下角干净）。agent 在 `~/.config/media-hub/img-agent/` 的一次性目录里跑，产物校验后才进素材目录，超过一小时的残留目录每单开工前自动清扫。

成本预期：智能体出图每张约 **5–10 credits**（codebuddy 额度），比 HTTP 直出贵；要省钱就把 HTTP 那路的 Key 配上。

## 图库配图（stock-image）

发布配图不生图，从 Pixabay 按英文检索词找可商用图片：`POST /__stock-image {"query":"english keywords","orientation":"horizontal","imageType":"photo","download":false}` 先拿候选（photoId、pageUrl、author、license、多尺寸 URL），挑中后带 `"photoId"` 或 `"pick"`（1 起序号）再下载；默认下载第 1 名。返回 `file` 是 `public/materials/` 下的仓库相对路径，直接填进配图 `pages[].img`。

- Pixabay key 写进 `~/.config/media-hub/pixabay.key`（权限 600，不进 git），在 Pixabay 官网免费申请一次；缺 key、网络失败、0 结果都返回可读错误，不产生半截文件。
- 每张下载图在 `public/materials/credits.jsonl` 追加一条出处：source、photoId、pageUrl、author、license（Pixabay Content License）、fetchedAt、query。图库图禁止热链，必须下载自托管。
- 创作/对话提示词已改指这个端点；`/__image-gen` 的 HTTP 生图保留但发布链路不再调用。
