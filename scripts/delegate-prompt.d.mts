export function slugOf(fileName: string): string
export function cardSlug(fileName: string, title?: string): string
export function draftBrief(o: {
  cardFile: string
  targets?: { account: string; rel?: string }[]
  form: 'image' | 'video'
}): string[]
export function imageTail(o: {
  cardFile: string
  slug: string
  card?: { layout?: string; theme?: string; pages?: number }
}): string[]
export function videoTail(o: { slug: string }): string[]
export function createPrompt(o: {
  cardFile: string
  slug?: string
  targets?: { account: string; rel?: string }[]
  form: 'image' | 'video'
  card?: { layout?: string; theme?: string; pages?: number }
}): string
