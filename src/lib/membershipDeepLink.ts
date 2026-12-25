import { watch } from 'vue'
import { authOpen, authReady, useAuth } from './useAuth'
import {
  captureMembershipIntent, creditsOpen, membershipFocus,
  peekMembershipIntent, clearMembershipIntent,
} from './useCredits'


function resumeMembershipIntent(loggedIn: boolean) {
  const intent = peekMembershipIntent()
  if (!intent) return
  if (!loggedIn) {
    authOpen.value = true
    return
  }
  clearMembershipIntent()
  membershipFocus.value = intent === 'founding' ? 'founding' : null
  creditsOpen.value = true
}


export function installMembershipDeepLink() {
  captureMembershipIntent()
  const { me } = useAuth()
  watch(creditsOpen, (open) => {
    if (!open) membershipFocus.value = null
  })
  void authReady.then(() => resumeMembershipIntent(!!me.value))
}
