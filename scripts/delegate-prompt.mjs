


export function slugOf(fileName) {
  return String(fileName || '')
    .split('/').pop().replace(/\.md$/, '')
    .replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'topic'
}


function stableHash(str) {
  let h = 5381
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0
  return h.toString(36)
}


export function cardSlug(fileName, title) {
  const base = String(fileName || '').split('/').pop().replace(/\.md$/, '')
  if (/[a-z]/i.test(base)) return slugOf(fileName)
  return `topic-${stableHash(`${String(fileName || '')}|${String(title || '')}`)}`
}


function targetLines(cardFile, targets) {
  const base = String(cardFile || '').split('/').pop()
  return (targets || []).map((t) => {
    const rel = t.rel || `content/Projects/发布排期/${t.account}/待发布/${base}（新建，段落按本次要求写）`
    return `  · ${t.account}：${rel}`
  })
}

export function writingChecks(form, { keepSource = false } = {}) {
  const opening = form === 'video' ? '开头几秒的画面、字幕和声音' : '封面和正文第一页'
  return [
    ...(keepSource ? [
      `先核对原帖的完整发布标题和封面大字。发布标题逐字沿用，封面沿用原帖主标题。标题疑似截断时优先核对原帖发布页；无法获取完整标题时，在创作信息里说明待核对。只有平台字数限制或无法核实的出处、数字和效果需要调整，保留原题的对象、范围和承诺。用${opening}核对，直到后文把原题承诺讲完整。`,
      '开头用原帖最能让人读下去的判断。逐页或逐段挑出最有分量的观点、使它成立的理由，以及改变读者理解的转折，按原顺序写。正文贴着原意精简表达。',
      '篇幅优先留给原帖的观点和论述。能用原文的判断说清就直接写判断。例子只保留原文中承载关键论证的部分。删除为制造代入感另编的场景、例子和经历。',
      '图文内页写简短的标题，从原文提炼当页的意思。双语稿的中英标题一一对应。连读所有标题，能顺着看懂原文怎么往下讲；再连读正文，检查相邻两页怎么接。标题点明当页的问题或判断，完整论述留在正文，原文收尾的完整问句留在正文最后。',
      '双语正文逐句核对中英：动词落到的对象要一致，压缩时不许把具体宾语收成悬空的「可能」「空间」「力量」。页标题为排版加的逗号断行可留；正文半截话要改。',
    ] : [
      '动笔前先答一句：读者为什么要把这篇转给同桌？答案里不许出现产品名、玩法数、功能。答不出就停，先别写。',
      '全篇只围绕这句答案。产品出现与否、出现多少，按选题自己判断；不要为了介绍产品改变这篇的内容，也不要按功能分节、拿「有几个玩法、多少道题」当卖点。',
      '用真实素材说话：具体的场景、原话、数据都可以直接引，不要用「很多」「各种各样」糊过去。不编聊天记录、用户反馈和使用体验；情景演绎必须在稿件和配图可见处标注「情景演绎」。',
      '参考爆款时，研究它为什么让人想转（情绪、身份、社交货币），不要只抄格式。找 3 篇让你有感觉的就够，写清机制，不必凑 10 篇同类清单。',
      `写完用${opening}核对标题。标题有数字、结果或出处，开头就交代对应的事，后文把它讲完整。素材撑不起原题就重写标题。`,
    ]),
    keepSource
      ? '删除通用开场、复述标题和拔高总结。保留原帖的推进和收尾，让读者读到原文真正落下来的那一层。'
      : '通读一遍，删除换个选题也能用的开场、重复观点和口号式总结。每页或每段推进一件事。可以用具体做法、例子或判断收尾。',
    '按账号的语气写。亲历、数据和引用都要有出处，缺少证据就缩小结论。读者看不到的写作分析留在稿外。',
  ]
}

export function cardTemplatePrompt(template) {
  const { key, label, layouts, theme, pick, brand } = template
  const pages = [
    layouts?.cover && `封面 ${layouts.cover}`,
    layouts?.body && `正文 ${layouts.body}`,
    layouts?.closing && `收尾 ${layouts.closing}`,
  ].filter(Boolean)
  return [
    `使用已选图文模板「${label || key}」${label ? `（${key}）` : ''}。封面插画位置、标题顺序与对齐、正文和收尾的排版均以模板为准，高度复刻时也一样。`,
    '每页只用模板已有的内容区块。词注栏、侧栏、标签和装饰以模板预览为准，模板里没有的区块省略。',
    pages.length ? `各页使用模板配置的版式：${pages.join('、')}。` : '',
    theme ? `配图 JSON 的 theme.id 使用 ${JSON.stringify(theme)}。` : '',
    brand ? `品牌视觉使用 ${brand.name}。配图 JSON 的 theme.brandStyle 写入 ${JSON.stringify({ colors: brand.colors, font: brand.font })}。` : '',
    brand?.tail ? '默认使用独立尾页。尾页写实际结论或行动，标记 pageType: "closing"。'
      : '正文版式可重复使用。独立尾页可省略，有独立尾页时标记 pageType: "closing"。',
    pick ? `模板说明：${pick}` : '',
  ].filter(Boolean).join('\n')
}

export function draftBrief({ cardFile, targets, form, assignment, sourceTitle }) {
  const list = targets && targets.length ? targets : [{ account: '小红书' }, { account: '抖音' }]
  const n = list.length
  return [
    `在当前工作区为创作者写稿。`,
    ``,
    `任务：把这一条作品写成 ${n} 个账号版本，每个发布账号一份同名稿。`,
    `同一套事实与观点，各平台按自己的规范重写——不是把一份稿复制 ${n} 遍。`,
    ``,
    `- 作品：content/${cardFile}`,
    ...(sourceTitle ? [`- 原帖标题：${sourceTitle}`, '按原帖的选题范围写，已有作品标题和选题自检以原帖为准。'] : []),
    `- 发布账号与目标稿（已有空稿直接往里写；没建的那几个账号按同名新建，别只写已有的一版）：`,
    ...targetLines(cardFile, list),
    ``,
    ...(assignment ? [
      ...(assignment.answer ? [`这篇要交付的答案：${assignment.answer}`, `可核对的原文：${assignment.evidence}`] : []),
      ...(assignment.scene ? [`这场戏的处境：${assignment.scene}`] : []),
      ...(assignment.truth ? [`这篇要让读者点头的那句话：${assignment.truth}`] : []),
      ...(assignment.reference ? [
        `参考爆款《${assignment.reference.title}》：${assignment.reference.file}`,
        `原帖原话：「${assignment.reference.quote}」`,
        `这篇沿用的写法：${assignment.reference.approach}`,
        '把参考稿出处和沿用的写法记在「创作信息」。新稿的经历、数据和效果必须各有出处。材料撑不住的内容删除。',
      ] : []),
      ...(assignment.brief ? [`本次创作要求：${assignment.brief}`] : []),
      ...(assignment.brand ? [`品牌：${assignment.brand}。产品资料只作参考，按选题需要自己判断用不用；不要求出现产品名、玩法数、功能或入口。品牌事实以本次提供的资料为准。`] : []),
      '选题先落到一个具体的人或一件具体的事上。开头、结构和收尾按这篇的内容定，不套固定三段；互动数据只能提示哪个写法值得研究。',
      '写完读一遍。删除给读者下命令或替他下结论的句子，尤其是结尾和首评。省掉与内容无关的品牌卖点和关注引导。读完要留下一个具体的东西——一个场景、一个做法或一个判断，不要只留一句正确的空话。',
      '',
    ] : []),
    `步骤：`,
    `1. 先读作品和选题自检。有参考作品时，读原文、图片或视频以及已有拆解。核对开头、内容结构、主要论点、情绪和可学习的表达方法。原创直接使用选题材料和已核实的事实。`,
    `2. 按本次任务提供的分组定位、受众和表达风格写稿。引用原帖的观点和事实时注明出处。整句整段用自己的话写。`,
    ...writingChecks(form, { keepSource: Boolean(sourceTitle) }).map((line) => `   - ${line}`),
    `4. 案例与事实：类比、机制、链条照原文的意思写；原帖里的数据、实测结果要用就注明出自原帖，数字和单位不许改；**原作者自己的经历／个人案例一律不许写成我们自己的**，换成账号自己的真实经历或明说是假设的场景，两样都没有就不写案例。`,
    `5. ${n} 版的事实与结论保持一致即可，不必每版都写产品；产品出现与否、出现多少，按选题判断。${form === 'video' ? '完整内容在这条作品的视频里' : '完整内容放在图片里'}，长正文写在小红书那一版；视频号文案与公众号贴图描述直接沿用这篇正文（可按字数上限略压，别另造一套说法）；抖音 / 快手只写各自发布页的短钩子。`,
    `6. 每版写进对应小节：小红书 = 正文 + ## 话题标签 + 首评；抖音 / 快手 / 视频号 = 各自文案段 + ## 话题标签（3–6 个 #，跟标题相关）；公众号 = ## 贴图描述（贴图不带话题，描述里不要写 #）。抖音 / 快手 / 视频号 / 公众号的正文段留空（段名照已有稿，## 备忘录正文 或 ## 正文 都行）——发出去的是各自那段文案，正文不会存草稿。`,
    `7. 标题写进每版 md 第一行的 H1（\`# …\`）。${sourceTitle
      ? '发布标题要让本账号读者知道点开能看到什么：可保留原题里最让人想点开的判断或封面主标题；删除来源账号的栏目名、系列名和编号（如「外刊精选」）。超过各平台上限时，只缩短超出的版本。'
      : '先写具体读者想知道的事。原题能被本稿兑现时，可以保留那句最让人想点开的内容；删除占字数的系列名和编号。各平台标题可以按各自的字数与受众调整，事实保持一致。'}字数上限：小红书／抖音／公众号 ≤20 字，视频号 ≤22 字符。标题只写在 H1，视频号文案段不要再写一遍标题。只改 H1，文件名和路径都不要动——工作台按同名稿把各版归到一条作品。`,
  ]
}

export function imageTail({ cardFile, slug, card, sourceTitle }) {
  const directive = card && card.layout
    ? `版式用 ${card.layout}、主题用 ${card.theme || '默认'}，页数 ${card.pages || 5}（封面 1 页、正文 ${Math.max(1, (card.pages || 5) - 1)} 页）。`
    : ''
  return [
    `8. 图片在写稿时就要备齐。有已选图文模板时，按它的封面、正文和尾页字段写内容，由渲染器排版。未选时按内容目标从程序目录中的 config/card-templates.json 选择可直接套用的公共模板，或选择适用品牌的品牌模板，跳过参考图和待确认项。写入 template、theme 和各页 layout，正文版式可以重复。品牌模板默认添加尾页时，写一页有实际结论或行动的尾页。使用独立尾页时写 pageType: "closing"。仅在现有模板都不适用时按以下原帖版式要求自行排版。逐页看笔记的 sourceImages（走本机 /__vision，视频看关键帧），每页的 layout 按这一页在干什么选（封面 cover／清单 items 或 checklist-mark／观点 points／步骤 steps／收尾 closing），别全篇一个版式；原帖封面的底色、字色、强调色写进配图 json 的 theme.colors（颜色项名只用 config/card-themes.json 配置过的）。然后写**一份**多页配图 json 到 content/Projects/配图/${slug}.json（{slug, brand, title, pages[]}，版式与字段参照程序目录里的 config/card-layouts.json）。封面构图照原帖：原帖就是一句大字，就只放那句大字，别硬凑副句和要点。${sourceTitle ? '封面大字沿用核对过的原帖封面主标题。' : '封面大字跟第 7 步定下的标题同一个说法，用让人想点开的那句或它的压缩版。'}插画封面的画面按本篇标题与主题另配（好看的扁平插画／漫画风，跟账号一贯画风）：走本机 /__stock-image 按英文检索词找可商用图片，插画封面传 imageType=illustration；禁止默认裁原帖插画；只有找图失败才裁原帖画面区或换同等素材顶上。这一份图片给各平台稿共用：每版本加独立的「## 素材」节，下一行写 配图数据：${slug}.json（全角冒号，文件名和声明同一行）。这行只用来关联图片，正文、发布文案、标题、话题和首评都只写读者能看到的内容。${directive}`,
    `9. 写完立刻生成图片：在 LOOP_PROGRAM_DIR 指定的程序目录运行 node scripts/run-ego.mjs scripts/render-cards.mjs --args --card content/Projects/配图/${slug}.json → public/cards/${slug}/NN.png。图片未生成不算创作完成——我要在创作台翻页预览、验收全部发布内容。图上文字要改就在创作台「编辑文字」里改，保存会自动重新生成那一页，不用回终端。`,
  ]
}

export function videoTail({ slug, videoReference }) {
  return [
    videoReference?.url ? `这条作品的来源：${videoReference.title || ''} ${videoReference.url}。先确认它是可播放的视频，并核对原帖的互动数据。` : '',
    `8. 先看同平台、同题材的爆款原片。作品的来源符合条件就用它，否则从爆款采集里选一条有可播放原片和互动数据的视频。记下链接、平台和可见互动数据。只有标题、逐字稿或静态封面时，先找可播放的参考片；找不到就停在这一阶段，说明缺哪条参考片。`,
    `9. 逐镜记下参考片的起止时间、构图、主体运动、切点、字幕位置和声音。先写本片分镜，列清每一镜参考的时间点、替换的画面和素材。开场形式、镜头节奏、转场和声音以参考片为依据。按分镜制作，使用有权使用的素材；配音只在该镜头需要时使用。禁止套用固定口播模板或按文案逐句生成字卡。`,
    `10. 导出后对照原片检查开头、主要切点和结尾，确认构图、节奏和声音符合分镜。检查目标比例、字幕可读性、音画同步。在主稿的「创作信息」写一行「参考视频：https://…」，下一行写沿用的做法。验证成片可播放后，把 MP4 放到 public/videos/${slug}.mp4，在主稿（优先小红书，否则第一版）加独立的「## 素材」节，下一行写 视频素材：public/videos/${slug}.mp4。交付成片供预览。`,
  ].filter(Boolean)
}


export function predictionTail() {
  return [
    `预测分不用你跑命令。交稿前逐页或逐段核对标题、开头和正文，再把缺少出处的事实单独列出来。`,
  ]
}

export function createPrompt({ cardFile, slug, targets, form, card, assignment, videoReference, sourceTitle }) {
  const s = slug || cardSlug(cardFile, '')
  return [...draftBrief({ cardFile, targets, form, assignment, sourceTitle }), ...(form === 'video' ? videoTail({ slug: s, videoReference }) : imageTail({ cardFile, slug: s, card, sourceTitle })), ...predictionTail()].join('\n')
}
