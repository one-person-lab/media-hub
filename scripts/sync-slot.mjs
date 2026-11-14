/**
 * 浏览器只有一台、cookie 罐子只有一个，所以同一时刻只能有一趟在动它；这里只决定谁让路。
 * 人在场的那几趟（扫码、看后台、按发布）是人正盯着屏幕等的，机器自己排的任务得在平台边界收尾让位，
 * 不能反过来让人等它——「已有同步在跑，等它跑完再点」就是没这条规矩时长出来的。
 */
export const HAND_TASKS = new Set(['login', 'login-new', 'open-backend', 'press-publish'])

export const isHandTask = (task) => HAND_TASKS.has(task)

/** running / queued 是在跑与已排队的那一笔（{ task } 或 null）。
 *  yield = 叫在跑的那笔收尾、这一笔排队；busy = 拒掉，界面按老话报原因。 */
export function slotDecision({ task, running, queued }) {
  if (queued) return { action: 'busy' }
  if (!isHandTask(task)) return running ? { action: 'busy' } : { action: 'start' }
  if (running && isHandTask(running.task)) return { action: 'busy' }
  return running ? { action: 'yield' } : { action: 'start' }
}
