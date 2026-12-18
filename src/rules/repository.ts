// Only public rule files are eligible for direct browser requests.
export function ruleURL(action: string, payload: unknown) {
  if (action !== 'catalog' && action !== 'plugin') return
  const { name, mirror } = (payload ?? {}) as { name?: unknown; mirror?: unknown }
  const file = action === 'catalog' ? 'index' : typeof name === 'string' ? name.trim() : ''
  if (!/^[\p{L}0-9_. -]{1,64}$/u.test(file)) return
  const base = mirror
    ? 'https://raw.gitcode.com/gh_mirrors/ka/KazumiRules/raw/main/'
    : 'https://raw.githubusercontent.com/Predidit/KazumiRules/main/'
  return base + encodeURIComponent(file) + '.json'
}
