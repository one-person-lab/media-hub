import { createI18n } from 'vue-i18n'
import playbook from './zh-CN/playbook'
import cloneSkin from './zh-CN/cloneSkin'
import settings from './zh-CN/settings'
import common from './zh-CN/common'
import chat from './zh-CN/chat'
import publish from './zh-CN/publish'
import viral from './zh-CN/viral'
import history from './zh-CN/history'
import favorites from './zh-CN/favorites'
import analytics from './zh-CN/analytics'
import calendar from './zh-CN/calendar'
import delegation from './zh-CN/delegation'
import plugin from './zh-CN/plugin'
import board from './zh-CN/board'
import sync from './zh-CN/sync'
import admin from './zh-CN/admin'
import studio from './zh-CN/studio'
import credits from './zh-CN/credits'
import accounts from './zh-CN/accounts'
import products from './zh-CN/products'
import cloneViral from './zh-CN/cloneViral'
import inspiration from './zh-CN/inspiration'
import materialVideo from './zh-CN/materialVideo'
import materialImages from './zh-CN/materialImages'
import templatePicker from './zh-CN/templatePicker'
import authModal from './zh-CN/authModal'
import materialCover from './zh-CN/materialCover'
import benchmarks from './zh-CN/benchmarks'
import collectGuide from './zh-CN/collectGuide'
import topicDetail from './zh-CN/topicDetail'
import workDetail from './zh-CN/workDetail'
import skillDetail from './zh-CN/skillDetail'
import benchmarkSearch from './zh-CN/benchmarkSearch'
import intentModal from './zh-CN/intentModal'
import assetPreview from './zh-CN/assetPreview'
import reviewModal from './zh-CN/reviewModal'
import creationSettings from './zh-CN/creation-settings'
import knowledge from './zh-CN/knowledge'
import pushDraft from './zh-CN/pushDraft'
import topBar from './zh-CN/topBar'
import skills from './zh-CN/skills'
import addSkill from './zh-CN/addSkill'
import favoritesConfig from './zh-CN/favoritesConfig'
import harvest from './zh-CN/harvest'
import agentSelect from './zh-CN/agentSelect'
import nav from './zh-CN/nav'
import store from './zh-CN/store'
import lib from './zh-CN/lib'
import components from './zh-CN/components'
import onboarding from './zh-CN/onboarding'

const messages = {
  'zh-CN': {
    ...playbook,
    ...cloneSkin,
    ...settings,
    ...common,
    ...chat,
    ...publish,
    ...viral,
    ...history,
    ...favorites,
    ...analytics,
    ...calendar,
    ...delegation,
    ...plugin,
    ...board,
    ...sync,
    ...admin,
    ...studio,
    ...credits,
    ...accounts,
    ...products,
    ...cloneViral,
    ...inspiration,
    ...materialVideo,
    ...materialImages,
    ...templatePicker,
    ...authModal,
    ...materialCover,
    ...benchmarks,
    ...collectGuide,
    ...topicDetail,
    ...workDetail,
    ...skillDetail,
    ...benchmarkSearch,
    ...intentModal,
    ...assetPreview,
    ...reviewModal,
    ...knowledge,
    ...creationSettings,
    ...pushDraft,
    ...topBar,
    ...skills,
    ...addSkill,
    ...favoritesConfig,
    ...harvest,
    ...agentSelect,
    ...nav,
    ...store,
    ...lib,
    ...components,
    ...onboarding,
  },
}

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages,
  missingWarn: true,
  fallbackWarn: false,
})
