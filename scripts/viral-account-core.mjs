export function nightlyAccountFor(platform, accounts, platformCn, hasBinding) {
  const cn = platformCn?.[platform]
  if (!cn) return null
  return (accounts || []).find((a) => a && a.platform === cn && hasBinding(a.key)) || null
}
