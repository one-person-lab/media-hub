
import { demoSeed, draftFromPublished, demoDraftFiles, publishedSeed } from './demo-seed.mjs'
import { CONTENT_ASSET_DIRS } from './guest-core.mjs'
import { hydrateCards } from './card-core.mjs'


export const ARTICLE_FIELDS = [
  'id', 'title', 'file', 'date', 'stage', 'account', 'status',
  'body', 'copy', 'copyLabel', 'voiceover', 'caption', 'tags', 'firstComment',
  'metrics', 'metricsFilled', 'dataState', 'publishedPlatforms', 'publishLinks', 'detected',
]


export const CARD_FIELDS = ['slug', 'title', 'data', 'pageCount', 'videoUrl', 'urls']


export const PROFILE_FIELDS = ['name', 'type', 'kind', 'status', 'oneLiner', 'entry', 'facts', 'screens']

const pick = (obj, fields) => {
  const out = {}
  for (const k of fields) if (obj?.[k] !== undefined) out[k] = obj[k]
  return out
}

const uniq = (xs) => [...new Set(xs.filter((v) => typeof v === 'string' && v.length >= 4))]


export const leakNeedles = (raw) => {
  const published = (raw.articles || []).filter((a) => a.status === 'published')
  const sharedTemplates = [
    ...((raw.cardTemplates?.templates || []).filter((t) => t.status !== 'candidate')),
    ...((raw.videoTemplates?.templates || []).filter((t) => t.status !== 'candidate')),
  ]
  const publicText = JSON.stringify([
    ...published.map((a) => [a.id, a.file, a.title, a.body, a.copy, a.tags, a.card?.data]),
    ...sharedTemplates,
  ])
  const notPublic = (v) => v && !publicText.includes(v)
  return [
    '/Users/', 'account-cookies', 'contentRoot', 'quickLogin', '"backend":', '"jsonRel":"', './scripts/publish',
    ...uniq((raw.accounts || [])
      .filter((a) => a.id !== a.platform)
      .flatMap((a) => [a.id, a.nickname])
      
      
      .filter(notPublic)),
    ...uniq([...(raw.viral || []), ...(raw.readings || [])].map((x) => x.author).filter(notPublic)),
    ...uniq((raw.benchmarks || []).map((b) => b.nickname).filter(notPublic)),
    ...uniq((raw.accounts || []).map((a) => a.note).filter(notPublic)),
    ...uniq([
      String(raw.target?.positioning || '').slice(0, 40),
      raw.site?.contentRoot, raw.site?.llm?.baseUrl, raw.site?.llm?.keyPath,
      
      ...(raw.knowledge || []).flatMap((k) => [
        String(k.intro?.[0]?.text || '').slice(0, 30),
        String(k.sections?.[0]?.blocks?.[0]?.text || '').slice(0, 30),
      ]),
    ]),
  ]
}


export function auditLeaks(raw, demo) {
  const body = JSON.stringify(demo)
  return leakNeedles(raw).filter((n) => n && body.includes(n))
}


function demoDrafts(published, seed) {
  const taken = new Set()
  
  const pickFor = (id) =>
    published.find((a) => a.account === id && a.card && !taken.has(a.title)) ||
    published.find((a) => a.account === id && !taken.has(a.title)) ||
    published.find((a) => a.account === id) || null
  return demoDraftFiles(seed.day, seed.ids, seed.iso).flatMap((spec, i) => {
    const draft = pickFor(spec.account)
    if (!draft) return []
    taken.add(draft.title)
    return [draftFromPublished(draft, { ...spec, id: `demo-draft-${i + 1}` })]
  })
}


function sampleOf(published, profiles) {
  const hit = published.find((a) => a.card?.urls?.length)
  return {
    slug: hit?.card.slug ?? '',
    urls: hit?.card.urls ?? [],
    product: profiles[0]?.name || '',
    texts: [],
  }
}



const ASSET_REF_RE = new RegExp(`"(?:/|public/)(${CONTENT_ASSET_DIRS.join('|')})/[^"]+"`, 'g')


export const assetRefs = (payload) =>
  new Set([...JSON.stringify(payload).matchAll(ASSET_REF_RE)].map((m) => {
    const rel = m[0].slice(1, -1)
    return rel.startsWith('public/') ? `/${rel.slice('public/'.length)}` : rel
  }))


export function demoProduct(raw, { downloadUrl = '', downloads = [], now = new Date(), seededArticles = false, hideBrands = false } = {}) {
  
  hydrateCards(raw)
  
  const accounts = []
  for (const a of raw.accounts || []) {
    if (accounts.some((x) => x.platform === a.platform)) continue
    accounts.push({ id: a.id, platform: a.platform, key: a.key, nickname: '示例号', group: 'default', hasScript: false })
  }

  const published = seededArticles
    ? publishedSeed(accounts.map((a) => a.id), now)
    : (raw.articles || [])
        .filter((a) => a.status === 'published')
        .map((a) => ({ ...pick(a, ARTICLE_FIELDS), ...(a.card ? { card: pick(a.card, CARD_FIELDS) } : {}) }))

  
  const snapshots = (raw.snapshots || []).map((s) => ({
    date: s.date,
    collectedAt: s.collectedAt,
    platforms: Object.fromEntries(Object.entries(s.platforms || {}).map(([k, p]) => [
      k, { ...p, ...(p.nickname ? { nickname: '示例号' } : {}) },
    ])),
  }))

  
  const profiles = hideBrands ? [] : (raw.productProfiles || []).map((p) => pick(p, PROFILE_FIELDS))
  const seed = demoSeed({ now, cardSample: sampleOf(published, profiles), ids: accounts.map((a) => a.id) })
  const drafts = demoDrafts(published, seed)

  const demo = {
    demo: true,
    generatedAt: now.toISOString(),
    
    clientDownloadUrl: downloadUrl,
    
    downloads,
    
    target: raw.target ? { ...raw.target, positioning: '' } : undefined,
    articles: [...published, ...drafts],
    accounts,
    
    accountGroups: [{ id: 'default', name: '默认分组' }],
    
    platformPublishModes: raw.platformPublishModes ?? {},
    snapshots,
    goals: raw.goals ?? [],
    revenue: raw.revenue ?? {},
    capabilities: raw.capabilities ?? null,
    cardThemes: raw.cardThemes ?? { themes: [], default: '', layouts: [] },
    
    cardTemplates: { ...raw.cardTemplates, default: raw.cardTemplates?.default || '', templates: (raw.cardTemplates?.templates || []).filter((t) => !t.brand) },
    cardPacks: raw.cardPacks ?? { version: 0, packs: [] },
    videoTemplates: raw.videoTemplates ?? { default: '', templates: [] },
    videoGenres: raw.videoGenres ?? [],
    videoCoverTemplates: raw.videoCoverTemplates ?? {},
    products: hideBrands ? [] : (raw.products ?? []),
    productProfiles: profiles,
    viralConfig: seed.viralConfig,
    loginState: seed.loginState,
    
    topics: seed.topics,
    quotes: seed.quotes,
    readings: seed.readings,
    viral: seed.viral,
    benchmarks: seed.benchmarks,
    knowledge: seed.knowledge,
    playbooks: seed.playbooks,
    collectRuns: seed.collectRuns,
    site: {},
  }

  
  const referenced = assetRefs(demo)

  const body = JSON.stringify(demo)
  return { demo, body, referenced, leaks: auditLeaks(raw, demo) }
}
