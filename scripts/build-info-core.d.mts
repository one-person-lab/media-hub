export const BUILD_INFO_FILE: string
export const BUILD_INFO_REL: string
export function markBuildInfo(root: string, opts?: Record<string, unknown>): { version: string; git: string; builtAt: string }
export function readBuildInfo(root: string): { version: string; git: string; builtAt: string }
export function pkgVersion(root: string): string
export function distBuiltAtMs(root: string): number
