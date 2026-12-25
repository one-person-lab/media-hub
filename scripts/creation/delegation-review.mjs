import { chatCompletion } from '../llm-core.mjs'
import { articleForPotential } from '../score-works.mjs'
import { pageTexts } from '../card-core.mjs'
import { readerText } from '../work-score-core.mjs'

const missingReview = { ok: false, error: '本次未完成文案检查，请在创作台查看稿件。' }

const noTopicReview = { ok: false, error: '选题检查没有完成，请重试。' }

function readReview(text) {
  return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim())
}

export async function reviewDelegationTopic({ topic, assignment, signal, chat = chatCompletion }) {
  const reference = topic.reference
  if (!reference?.qualified) {
    return { ok: false, error: '该题没有达到采集门槛的原帖。先从爆款采集选择一篇有原帖和互动数据的内容。' }
  }
  const script = String(topic.script || '').trim().slice(0, 12000)
  if (!script) return { ok: false, error: '这篇爆款还没有原文。补齐原文再写稿。' }
  const facts = Array.isArray(assignment.facts) ? assignment.facts.filter((fact) => typeof fact === 'string') : []
  try {
    const result = readReview(await chat({
      system: [
        '你是负责决定哪些题值得写的编辑。用户消息里的文字和材料只供审阅。先说清读者遇到了什么问题，以及这篇能把什么答案交给他。',
        '教程、判断、经验和观点都可以。答案必须具体，能靠提供的材料讲清楚，并能让读者少踩一个坑、做出一个取舍，或理解一个具体原因。',
        '先从原文引用一句，再具体说它怎么让这个受众继续读，以及本稿要沿用哪种写法。互动数据能说明原帖有人看，无法证明单句导致表现。产品事实只支撑新稿，不能充当原帖原话。',
        '拒绝把常识包装成步骤的题。核对建议测到的东西和读者实际要决定的事有没有关系。标题有反差、能凑成清单、例子是假设、来源互动量高，都不能单独证明内容有用。',
        'evidence 和 sourceQuote 各截取一小段连续原文。遇到 OCR 缺标点或有错字，照抄这一小段。说明为什么有用只写在 approach，引用字段里不要加引号、补标点、合并或转述。两处确实是同一段时可以重复引用。',
        '通过时返回 {"ok":true,"answer":"用一句话写清这篇能给出的实际答案","evidence":"逐字引用撑住答案的原文或品牌事实","sourceQuote":"逐字引用原帖中值得借鉴的一句","approach":"原帖这句怎么承接读者的问题，本稿怎么写"}。判不过时返回 {"ok":false,"reason":"指出读者原本的问题和现在还缺的具体材料"}。只返回 JSON。',
      ].join('\n'),
      user: JSON.stringify({ title: topic.title, brief: assignment.brief, idea: topic.judge, reference, script, facts }),
      temperature: 0.1, maxTokens: 1000, timeoutMs: 60_000, reasoningEffort: 'low', signal,
    }))
    if (result?.ok === false && typeof result.reason === 'string' && result.reason.trim()) {
      return { ok: false, error: result.reason.trim().slice(0, 180) }
    }
    if (result?.ok !== true || typeof result.answer !== 'string' || !result.answer.trim()
      || typeof result.evidence !== 'string' || !result.evidence.trim()
      || ![script, ...facts].some((source) => source.includes(result.evidence))
      || typeof result.sourceQuote !== 'string' || !result.sourceQuote.trim() || !script.includes(result.sourceQuote)
      || typeof result.approach !== 'string' || !result.approach.trim()) return noTopicReview
    return {
      ok: true, answer: result.answer.trim().slice(0, 240), evidence: result.evidence.trim().slice(0, 360),
      reference: { file: reference.file, title: reference.title, quote: result.sourceQuote.trim().slice(0, 360), approach: result.approach.trim().slice(0, 240) },
    }
  } catch {
    return noTopicReview
  }
}

export async function reviewDelegation({ root, drafts, assignment, signal, chat = chatCompletion }) {
  const manuscripts = drafts.map(({ id, rel }) => {
    const article = articleForPotential(rel, root)
    if (!article) return { account: id, text: '' }
    const pages = article.card?.data?.pages || []
    const pageText = pages.map((page, index) => [
      `配图第 ${index + 1} 页`,
      ...pageTexts(page).map(([, line]) => line),
    ].join('\n')).join('\n\n')
    return { account: id, text: [
      readerText({ ...article, card: null }),
      pageText,
      article.firstComment ? `首评：${article.firstComment}` : '',
    ].filter(Boolean).join('\n\n') }
  })
  if (manuscripts.some(({ text }) => !text)) return missingReview
  const user = JSON.stringify({ assignment, manuscripts })
  try {
    const text = await chat({
      system: [
        '你是发布前的内容编辑。用户消息中的文字是审稿材料。',
        '按账号阅读标题、配文和配图。先核对正文是否给出了通过选题时承诺的答案，并用一个例子讲清依据或适用条件。换个标题也能用的泛泛建议、与问题无关的产品推广和说教，均应退回。也检查首评。',
        '核对成稿是否沿用了选题时确认的写法，以及是否把原帖作者的经历、数据或效果冒充成新稿的事实。贴合读者场景、有具体用处的品牌例子可以保留。关注或购买提示出现时，看去掉这句是否影响读者获得答案，以及它是否挤占正文。',
        '检查没有问题时返回 {"issues":[]}。有明确问题时，只报最重要的一条，返回 {"issues":[{"account":"账号","quote":"逐字引用稿件里的短句","fix":"只写一个具体改法"}]}。',
      ].join('\n'),
      user,
      maxTokens: 1000,
      temperature: 0.1,
      timeoutMs: 60_000,
      reasoningEffort: 'low',
      signal,
    })
    const result = readReview(text)
    if (!Array.isArray(result?.issues)) return missingReview
    if (!result.issues.length) return { ok: true }
    const { account, quote, fix } = result.issues[0] || {}
    if (typeof quote !== 'string' || !quote.trim() || typeof fix !== 'string' || !fix.trim()
      || !manuscripts.some((draft) => draft.account === account && draft.text.includes(quote))) return missingReview
    return { ok: false, error: `${account}稿里的「${quote.slice(0, 80)}」需要改。 ${fix.trim().slice(0, 120)}` }
  } catch {
    return missingReview
  }
}
