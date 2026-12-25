
export const HAND_TASKS = new Set(['login', 'login-new', 'open-backend', 'press-publish'])

export const isHandTask = (task) => HAND_TASKS.has(task)


export function slotDecision({ task, running, queued }) {
  if (queued) return { action: 'busy' }
  if (!isHandTask(task)) return running ? { action: 'busy' } : { action: 'start' }
  if (running && isHandTask(running.task)) return { action: 'busy' }
  return running ? { action: 'yield' } : { action: 'start' }
}
