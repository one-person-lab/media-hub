export const CONTENT_ASSET_DIRS = ['cards', 'shots', 'videos', 'inspiration', 'viral', 'accounts', 'benchmarks']

const WORKSPACE_ASSET_DIRS = new Set([
  ...CONTENT_ASSET_DIRS,
  'benchmark-search', 'brand', 'cards-assets', 'chat-uploads', 'covers', 'materials', 'oss', 'viral-search',
])

export function guestStaticOk(pathname) {
  const path = pathname.replace(/^\/+/, '')
  return path !== 'generated.json' && !WORKSPACE_ASSET_DIRS.has(path.split('/')[0])
}
