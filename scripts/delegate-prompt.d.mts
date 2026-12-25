type Assignment = { brief?: string; brand?: string; facts?: string[]; answer?: string; evidence?: string; reference?: { file: string; title: string; quote: string; approach: string } }
export function writingChecks(form: 'image' | 'video', options?: { keepSource?: boolean }): string[]
export type PromptCardTemplate = {
  key: string
  label?: string
  layouts?: { cover?: string; body?: string; closing?: string }
  theme?: string
  brand?: { name: string; colors: Record<string, string>; font: string; tail: boolean }
  pick?: string
}
export function cardTemplatePrompt(template: PromptCardTemplate): string
export function slugOf(fileName: string): string
export function cardSlug(fileName: string, title?: string): string
export function draftBrief(o: {
  cardFile: string
  sourceTitle?: string
  targets?: { account: string; rel?: string }[]
  form: 'image' | 'video'
  assignment?: Assignment
}): string[]
export function imageTail(o: {
  cardFile: string
  slug: string
  sourceTitle?: string
  card?: { layout?: string; theme?: string; pages?: number }
}): string[]
type VideoReference = { url: string; title?: string }
export function videoTail(o: { slug: string; videoReference?: VideoReference }): string[]
export function createPrompt(o: {
  cardFile: string
  sourceTitle?: string
  slug?: string
  videoReference?: VideoReference
  targets?: { account: string; rel?: string }[]
  form: 'image' | 'video'
  assignment?: Assignment
  card?: { layout?: string; theme?: string; pages?: number }
}): string
