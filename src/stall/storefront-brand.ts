import { ink } from '../base/theme-frame'
import { currencyWords, shopCurrency } from './market'
import branding from '../branding.json'

const brand: { name: string; primaryColor: string; storefront?: { heading?: string; description?: string } } = branding

export const shopName = brand.name
export const shopTitle = (page: string) => `${page} · ${shopName}`
export const storefrontCopy = {
  heading: brand.storefront?.heading ?? 'Choose something good.',
  description: brand.storefront?.description ?? `Available products, current stock, and a clear total in ${currencyWords[shopCurrency]}.`,
}

const accent = brand.primaryColor
// The default keeps Stall's palette. Only a six-digit hex color enters inline CSS.
export const shopAccent = /^#[0-9a-f]{6}$/i.test(accent) && accent.toUpperCase() !== '#FF6A13' ? accent : undefined
export const shopBrandStyle = shopAccent ? accentStyle(shopAccent) : ''

function accentStyle(color: string) {
  const text = ink(color)
  const light = text === '#000000'
  const accentText = light ? `color-mix(in srgb, ${color} 44%, black)` : color
  return `.st-app {
    --tangerine: ${color};
    --tangerine-press: ${color};
    --tangerine-hover: color-mix(in srgb, ${color} 88%, ${light ? 'white' : 'black'});
    --st-accent-text: ${text};
    --tangerine-text: ${accentText};
    --tangerine-tint: color-mix(in srgb, ${color} 10%, white);
    --tangerine-wash: color-mix(in srgb, ${color} 5%, white);
    --tangerine-line: color-mix(in srgb, ${color} 25%, white);
    --rer-focus: ${accentText};
    --focus-ring: 0 0 0 3px color-mix(in srgb, ${accentText} 22%, transparent);
  }`
}
