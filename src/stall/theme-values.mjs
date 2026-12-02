function themeText(value, name, limit, optional = false) {
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim())) {
    throw new Error(`${name} must be ${optional ? 'text' : 'filled in'} (at most ${limit} characters).`)
  }
  return value.trim()
}

function imageUrl(value, name) {
  const url = themeText(value, name, 2048, true)
  if (!url) return ''
  if (!/[\\\u0000-\u0020\u007f]/.test(url)) {
    if (/^\/(?!\/)/.test(url)) return url
    let parsed
    try { parsed = new URL(url) } catch { /* Use the field error below. */ }
    if (parsed?.protocol === 'https:' && !parsed.username && !parsed.password && parsed.href.length <= 2048) return parsed.href
  }
  throw new Error(`${name} must be a public HTTPS image URL or a path on this shop.`)
}

function color(value, name) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${name} must be a six-digit hex color.`)
  return value.toLowerCase()
}

export function validateTheme(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Enter a storefront theme.')
  const { starter, typography, logoUrl, accent, heroColor, heroTitle, heroText, heroImageUrl, ...extra } = value
  if (Object.keys(extra).length) throw new Error('The storefront theme contains unsupported fields.')
  if (starter !== 'classic' && starter !== 'studio') throw new Error('Choose a starter theme.')
  if (typography !== 'modern' && typography !== 'editorial') throw new Error('Choose a typography style.')
  return {
    starter, typography, logoUrl: imageUrl(logoUrl, 'Logo'), accent: color(accent, 'Accent color'),
    heroColor: color(heroColor, 'Hero background'), heroTitle: themeText(heroTitle, 'Hero heading', 100),
    heroText: themeText(heroText, 'Hero description', 300, true), heroImageUrl: imageUrl(heroImageUrl, 'Hero image'),
  }
}
