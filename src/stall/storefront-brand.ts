import branding from '../branding.json'

type StorefrontCopy = { heading?: string; description?: string }
const brand: { name: string; primaryColor: string; storefront?: StorefrontCopy } = branding

export const shopName = brand.name
export const shopTitle = (page: string) => `${page} · ${shopName}`
export const storefrontCopy = {
  heading: brand.storefront?.heading ?? 'Choose something good.',
  description: brand.storefront?.description ?? 'Available products, current stock, and a clear total in US dollars.',
}

const accent = brand.primaryColor
// Keep Stall's original palette for the seed's default. Only a hex triplet can enter inline CSS.
export const shopBrandStyle = /^#[0-9a-f]{6}$/i.test(accent) && accent.toUpperCase() !== '#FF6A13' ? `
.st-app {
  --tangerine: ${accent};
  --tangerine-press: ${accent};
  --tangerine-hover: color-mix(in srgb, ${accent} 88%, black);
  --tangerine-text: ${accent};
  --tangerine-tint: color-mix(in srgb, ${accent} 10%, white);
  --tangerine-wash: color-mix(in srgb, ${accent} 5%, white);
  --tangerine-line: color-mix(in srgb, ${accent} 25%, white);
  --rer-focus: ${accent};
  --focus-ring: 0 0 0 3px color-mix(in srgb, ${accent} 22%, transparent);
}` : ''
