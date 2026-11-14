/** 创作提示词正文：创作台「复制提示词」与创作委托写稿段共用这一份。
 *  口径只在这里定——改一次，人和机器同时换，不会界面一套、委托一套。
 *  浏览器要 import，所以本文件零依赖：不许 import node: 任何东西。
 *  视频形态例外：创作台的视频档在应用内视频编辑器出片（人点），委托的机器按不了编辑器，
 *  videoTail 仍走可自动化的口播成片链——两条链各用各的尾巴，前七步口径还是同一份。 */

/** 视频工程名要 ascii 安全（npm package name 限制）：作品卡文件名可能是中文 */
export function slugOf(fileName) {
  return String(fileName || '')
    .split('/').pop().replace(/\.md$/, '')
    .replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'topic'
}

/** 只由文件名与标题决定的短散列（djb2），同一条作品天天算出来同一个值 */
function stableHash(str) {
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** 卡片 json 的名字：纯中文作品文件名会被 slugOf 压成 'topic'、只剩数字的压成 '20'，
 *  委托一天跑两集就会写进同一份卡面；只要不含字母就补一段只由文件名与标题决定的散列。 */
export function cardSlug(fileName, title) {
  const base = String(fileName || '').split('/').pop().replace(/\.md$/, '')
  if (/[a-z]/i.test(base)) return slugOf(fileName)
  return `topic-${stableHash(`${String(fileName || '')}|${String(title || '')}`)}`
}

/** 目标稿路径：骨架建好用真实 rel，没建就按账号 + 卡文件名推到 待发布/，并点名要新建 */
function targetLines(cardFile, targets) {
  const base = String(cardFile || '').split('/').pop()
  return (targets || []).map((t) => {
    const rel = t.rel || `content/Projects/发布排期/${t.account}/待发布/${base}（新建，段落格式照同目录已有稿）`
    return `  · ${t.account}：${rel}`
  })
}

export function draftBrief({ cardFile, targets, form }) {
  const list = targets && targets.length ? targets : [{ account: '小红书' }, { account: '抖音' }]
  const n = list.length
  return [
    `你是这个自媒体仓库的创作助手。当前工作目录 = media-hub 仓库根。`,
    ``,
    `任务：把这一条作品写成 ${n} 个账号版本，每个发布账号一份同名稿。`,
    `同一套事实与观点，各平台按自己的规范重写——不是把一份稿复制 ${n} 遍。`,
    ``,
    `- 作品卡：content/${cardFile}`,
    `- 发布账号与目标稿（已有空稿直接往里写；没建的那几个账号按同名新建，别只写已有的一版）：`,
    ...targetLines(cardFile, list),
    ``,
    `步骤：`,
    `1. 按作品卡的「来源文件」找到采集卡（没有这行就按「来源」的标题去 Inbox/ 找），把脚本、每一页原图和拆解结果一起读。采集卡没有「## 脚本」整段就先补取原文：视频要全程口播逐字稿，图文要把每一页图上的文字全部读出来按页序写进卡里——拆和写都只认这份脚本，不许凭标题猜内容。文件开头没有 analysis 块时，再按 content/Knowledge/爆款拆解.md 补上拆解（写进采集卡）。`,
    `2. 写稿按 content/Knowledge/创作规范.md 执行（标题与封面看它的第五节）${form === 'video' ? '，视频另读 content/Knowledge/视频创作.md' : ''}；账号视角与人群以 content/Knowledge/00-定位.md 为准。别的规范页与这次无关，不用读。图文文案的写法看 .agents/skills/。`,
    `2.1 读 metrics/lessons.md（复盘结论，从各篇「这篇教会了我们什么」段整理出来）。里面的结论和作品卡「参考经验」引的那一条必须照做：验证过的做法要沿用，踩过的同类问题要避开。复盘结论与作品卡冲突时以复盘结论为准；本篇确实不适用，就在稿的「创作信息」段后补一行说明为什么没照做，别默默改掉。`,
    `3. 写法：来源是爆款时，先读拆解的 why（爆款核心原因）——它火的那条机制要在这一稿里原样成立，观点与推进顺序照原帖。封面大字与开头钩子优先用 why 里引的那句原话（没有 why 就自己打开脚本找最狠的一句）；钩子短句和口语说法能留，其余整句整段用自己的话重写，读起来要和原帖一样顺，不为改而改。没有来源的原创题按规范自由写。不管哪种，语气都照 content/Knowledge/语气样本.md 校准：短句口语，不堆 emoji 和钩子词，不用书面套话；样本里的固定说法不许每篇照搬。`,
    `4. 案例与事实（见 content/Knowledge/创作规范.md）：类比、机制、链条照原文的意思写；原帖里的数据、实测结果要用就注明出自原帖，数字和单位不许改；**原作者的个人经历／个人案例一律不许搬成我们的亲历**，换成账号自己的真实经历或明说是假设的场景，两样都没有就不写案例。`,
    `5. ${n} 版用同一套产品事实（数字、出处、结论不许各说各话）；${form === 'video' ? '完整内容在这条作品的视频里' : '完整内容放在图片里'}，长正文写在小红书那一版，抖音 / 快手 / 视频号 / 公众号各写自己发布页要发的那段文案。`,
    `6. 每版写进对应小节：小红书 = 正文 + 话题；抖音 = ## 抖音文案；快手 = ## 快手文案；视频号 = ## 视频号文案；公众号 = ## 贴图描述（贴图不带话题，描述里不要写 # 话题）。抖音 / 快手 / 视频号 / 公众号的正文段留空（段名照已有稿，## 备忘录正文 或 ## 正文 都行）——发出去的是各自那段文案，正文不会存草稿。`,
    `7. 标题写进每版 md 第一行的 H1（\`# …\`）。来源是爆款时，标题直接沿用原标题，去掉对方的栏目名前缀（如「外刊精读 ：」），不要另换说法；各版标题保持一致。原标题撑不住正文时，按步骤 2 读的四种钩子（反常识断言 / 反常识提问 / 数字+信息差 / 人群点名）另起一条，回答"我为什么点进来"而不是"这篇讲什么"。标题要去掉 \`#话题\`，正文第一屏就得兑现它的承诺。字数上限：小红书 / 抖音 / 公众号 ≤20 字，视频号 ≤22 字符（视频号没有标题框，首行文案当标题用），超了会被发布脚本截成半句话。只改 H1，文件名和路径都不要动——工作台按同名稿把各版归到一条作品。`,
  ]
}

export function imageTail({ cardFile, slug, card }) {
  const directive = card && card.layout
    ? `版式用 ${card.layout}、主题用 ${card.theme || '默认'}，页数 ${card.pages || 5}（封面 1 页、正文 ${Math.max(1, (card.pages || 5) - 1)} 页）。`
    : ''
  return [
    `8. 图片在写稿时就要备齐：先按 content/Knowledge/创作规范.md §3.5 做视觉复刻——逐页看采集卡的 sourceImages（走本机 /__vision，视频看关键帧），每页的 layout 按原帖那一页的角色选（封面 cover／清单 items 或 checklist-mark／观点 points／步骤 steps／对照 split／金句 quote／收尾 closing），别全篇一个版式；原帖封面的底色、字色、强调色写进卡片 json 的 theme.colors（颜色项名只用 config/card-themes.json 添加过的）。然后写**一份**多页卡片 json 到 content/Projects/卡片/<slug>.json（{slug, brand, title, pages[]}，版式与字段见 .agents/skills/reverse-copy 和该目录既有 json）。封面构图照原帖：原帖就是一句大字，就只放那句大字，别硬凑 echo 和要点。封面大字跟第 7 步定下的标题同一个说法（不带 \`#话题\`），用那句钩子或它的压缩版。这一份图片给各平台稿共用：每版稿的最后一行都写 卡片数据：${slug}.json（冒号用全角，文件名同一行）。写成单独一节、或把文件名另起一行，工作台都读不到，成果预览会显示成纯文字稿。${directive}`,
    `9. 写完立刻生成图片：node scripts/run-ego.mjs scripts/render-cards.mjs --args --card content/Projects/卡片/${slug}.json → public/cards/${slug}/NN.png。图片没生成不算创作完成——我要在创作台翻页预览、验收全部发布内容。图上文字要改就在创作台「编辑文字」里改，保存会自动重新生成那一页，不用回终端。`,
  ]
}

/** 委托的视频形态专用：机器按不了应用内视频编辑器，仍走可自动化的口播成片链。
 *  创作台视频档的提示词不走这一段（那边在视频编辑器里出片），见 StudioView.videoPrompt。 */
export function videoTail({ slug }) {
  return [
    `8. 这条作品不写图卡 json、不渲图卡。视频按 content/Knowledge/视频创作.md 在平台外做：用 uni-workbench/skills/video-factory/scripts/init-video-project.mjs 起工程到 media-hub/videos/promo-video-${slug}/（9:16 竖屏、一条作品一条片），品牌与署名读 videos/brand-kit.json。`,
    `9. 成片复制一份到 media-hub/public/videos/${slug}.mp4，再在主稿（有小红书那版就小红书，否则第一版）末尾补一行，一字不差照抄（全角冒号、路径同行）：视频素材：public/videos/${slug}.mp4 。有这一行，创作台才把这条作品认成视频、左侧才播得起来。`,
  ]
}

/** 发前预测（评分体系 §二）：发布前留下不可改的盲预测，复盘才有对照物。
 *  机器跑盲评写段，动机由创作助手照拆解⑤当初判的互动动机填。 */
export function predictionTail() {
  return [
    `10. 推草稿/发布之前先留下不可改的发前预测：跑 npm run gen:data，再对每一版稿跑 node scripts/score-works.mjs --commit-predictions --file <该版稿 rel> --motive "<收藏型/讨论型/转发型：一句理由>"（动机照拆解⑤当初判的互动动机写，没有来源就照这一稿最想换来的动作写）。它只读稿件盲评一次、把「## 发前预测」段写进稿，写完不再改；已有该段的稿自动跳过。没跑这一步就发布，复盘时这篇只能算回溯、学不到东西。`,
  ]
}

export function createPrompt({ cardFile, slug, targets, form, card }) {
  const s = slug || cardSlug(cardFile, '')
  return [...draftBrief({ cardFile, targets, form }), ...(form === 'video' ? videoTail({ slug: s }) : imageTail({ cardFile, slug: s, card })), ...predictionTail()].join('\n')
}
