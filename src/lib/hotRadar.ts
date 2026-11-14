/** 热点雷达的读数：把采集回来的全部内容放同一把尺子上量，看哪条明显比平常能打。
 *
 *  分母是全部内容互动分的中位数，不按采集关键词分组、也不按粉丝数：
 *  关键词只是采集时命中的定位词，拿它分组等于先把雷达框死在那几个词里；
 *  粉丝数又只有少数作者能对上对标账号，大半条算不出来。
 *  基线只按全量卡算一次，筛选只改显示、不改系数——换一次筛选同一条的倍数就变，
 *  读数就没法信了。 */
import type { ViralItem } from '../data/store'

export interface HotRow {
  item: ViralItem
  /** 爆款系数：这条的互动分 ÷ 全部内容的中位互动分 */
  factor: number
  /** 全部内容的中位互动分 */
  baseline: number
}

/** 达到这个倍数算黑马。默认只摆黑马，关掉「只看黑马」才看全部 */
export const DARK_HORSE = 2

function median(nums: number[]): number {
  if (!nums.length) return 0
  const a = [...nums].sort((x, y) => x - y)
  const m = a.length >> 1
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2
}

export function radarRows(items: ViralItem[]): HotRow[] {
  const baseline = median(items.map((v) => v.heat || 0))
  return items.map((item) => ({
    item,
    baseline,
    factor: baseline > 0 ? (item.heat || 0) / baseline : 0,
  }))
}

/** 互动分是数字（赞1/藏2/评3），折成列表里那一位读数 */
export function heatText(n: number): string {
  if (!n) return '—'
  return n >= 10000 ? `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万` : String(n)
}

export function factorText(f: number): string {
  if (!f) return '—'
  return `${f >= 10 ? f.toFixed(0) : f.toFixed(1)} 倍`
}

/** 时间比发布日期：内容新旧看这个，采集日只说明我们什么时候看见它 */
export function publishedWithin(v: ViralItem, n: number): boolean {
  const t = Date.parse(v.publishedAt || '')
  return Number.isFinite(t) && Date.now() - t <= n * 864e5
}
