import { createApp } from 'vue'
import './style.css'
import { i18n } from './locales'
import { vDialog } from './lib/useDialog'
import { installLoginGuard } from './lib/useAuth'
import { installCreditGuard } from './lib/useCredits'
import { installMembershipDeepLink } from './lib/membershipDeepLink'



installLoginGuard()

installCreditGuard()

installMembershipDeepLink()

import('./App.vue')
  .then((m) => {
    const app = createApp(m.default)
    app.use(i18n)
    app.directive('dialog', vDialog)
    app.mount('#app')
    document.getElementById('app')!.dataset.bootHandled = '1'
  })
  .catch(() => (window as any).__bootError?.())
