export function classify(text: unknown): string | null
export function labelOf(code: string): string
export function nextOf(code: string): string
export function requiresBrowserAction(code?: string): boolean
export function loginEvidenceOf(code: string): string
export function failLine(task?: string): string
export function stepHint(raw: unknown, task?: string): { note: string; code: string; action: string }
export function hintFor(raw: unknown): { note: string; code: string; action: string }
export function humanize<T extends { ok?: boolean; error?: string; code?: string }>(obj: T): T & { code?: string; action?: string }
export function humanError(err: unknown, extra?: Record<string, unknown>): { ok: false; error: string; code?: string; action?: string }
export function egoCrash(out: unknown): { error: string; code: string }
export function egoResult(out: unknown): { ok: boolean; error?: string; code?: string }