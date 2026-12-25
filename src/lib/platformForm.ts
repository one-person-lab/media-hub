import { i18n } from '../locales'

const tt = (k: string) => i18n.global.t(k)


export type FormKey = 'images' | 'title' | 'body' | 'tags' | 'music' | 'weapp' | 'firstComment'

export type FormBlock = { key: FormKey; label: string; max?: number }

export type PlatformForm = {
  blocks: FormBlock[]
  
  preview: { shell: 'phone' | 'card'; tabs: string[] }
  
  actions: { save: string; publish: string; schedule: string }
}

const BODY_MAX = 1000

export const PLATFORM_FORM: Record<string, PlatformForm> = {
  小红书: {
    blocks: [
      { key: 'images', label: tt('pf.imgEdit'), max: 18 },
      { key: 'title', label: tt('pf.title'), max: 20 },
      { key: 'body', label: tt('pf.body'), max: BODY_MAX },
      { key: 'tags', label: tt('pf.tags') },
      { key: 'firstComment', label: tt('pf.firstComment') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabNote'), tt('pf.tabCover')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  },
  抖音: {
    blocks: [
      { key: 'images', label: tt('pf.editImages'), max: 35 },
      { key: 'title', label: tt('pf.workTitle'), max: 20 },
      { key: 'body', label: tt('pf.workDesc'), max: BODY_MAX },
      { key: 'tags', label: tt('pf.tags') },
      { key: 'music', label: tt('pf.pickMusic') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabImage')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  },
  公众号: {
    blocks: [
      { key: 'images', label: tt('pf.images'), max: 20 },
      { key: 'title', label: tt('pf.title'), max: 20 },
      { key: 'body', label: tt('pf.desc'), max: BODY_MAX },
      { key: 'weapp', label: tt('pf.weapp') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabArticle')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  },
  快手: {
    blocks: [
      { key: 'images', label: tt('pf.editImages'), max: 31 },
      { key: 'body', label: tt('pf.workDesc') },
      { key: 'tags', label: tt('pf.tags'), max: 4 },
      { key: 'music', label: tt('pf.addMusic') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabWork')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  },
  视频号: {
    blocks: [
      { key: 'images', label: tt('pf.images'), max: 20 },
      { key: 'title', label: tt('pf.title'), max: 22 },
      { key: 'body', label: tt('pf.desc'), max: BODY_MAX },
      { key: 'tags', label: tt('pf.tags') },
      { key: 'music', label: tt('pf.pickBgMusic') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabMoment')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  },
}


export function formOf(platform: string, account = ''): PlatformForm {
  return PLATFORM_FORM[platform] || PLATFORM_FORM[account] || {
    blocks: [
      { key: 'images', label: tt('pf.images') },
      { key: 'title', label: tt('pf.title') },
      { key: 'body', label: tt('pf.body') },
    ],
    preview: { shell: 'phone', tabs: [tt('pf.tabPreview')] },
    actions: { save: tt('pf.actSave'), publish: tt('pf.actPublish'), schedule: tt('pf.actSchedule') },
  }
}
