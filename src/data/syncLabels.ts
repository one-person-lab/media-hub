import { i18n } from '../locales'

const tt = (k: string, p?: Record<string, unknown>) => i18n.global.t(k, p ?? {})



export type CollectTask = 'collect' | 'viral' | 'favorites' | 'benchmark' | 'publish-check'

export const SYNC_TASK_LABEL: Record<string, string> = {
  collect: tt('syncTask.collect'), viral: tt('syncTask.viral'), 'viral-search': tt('syncTask.viralSearch'), 'viral-capture': tt('syncTask.viralCapture'),
  favorites: tt('syncTask.favorites'), 'favorites-source': tt('syncTask.favoritesSource'), benchmark: tt('syncTask.benchmark'), 'benchmark-one': tt('syncTask.benchmark'),
  'benchmark-search': tt('syncTask.benchmarkSearch'), 'benchmark-capture': tt('syncTask.benchmarkSearch'),
  'publish-check': tt('syncTask.publishCheck'), 'login-probe': tt('syncTask.loginProbe'), login: tt('syncTask.login'), 'login-new': tt('syncTask.login'),
  'open-backend': tt('syncTask.openBackend'), 'press-publish': tt('syncTask.pressPublish'),
  note: tt('syncTask.note'), 'fetch-bin': tt('syncTask.fetchBin'), backup: tt('syncTask.backup'),
}
