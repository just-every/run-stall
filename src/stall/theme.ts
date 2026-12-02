import { shopAccent, storefrontCopy } from './storefront-brand'

export const typography = {
  modern: 'Modern sans serif',
  editorial: 'Editorial serif',
} as const

export interface StorefrontTheme {
  starter: 'classic' | 'studio'
  logoUrl: string
  accent: string
  heroColor: string
  typography: keyof typeof typography
  heroTitle: string
  heroText: string
  heroImageUrl: string
}

export const starters = {
  classic: {
    label: 'Classic',
    theme: {
      starter: 'classic', logoUrl: '', accent: shopAccent ?? '#c2410c', heroColor: '#ffffff',
      typography: 'modern', heroTitle: storefrontCopy.heading,
      heroText: storefrontCopy.description, heroImageUrl: '',
    },
  },
  studio: {
    label: 'Studio',
    theme: {
      starter: 'studio', logoUrl: '', accent: '#245c4f', heroColor: '#e8f0e9',
      typography: 'editorial', heroTitle: 'Goods worth keeping.',
      heroText: 'Explore the collection and find something to make your own.', heroImageUrl: '',
    },
  },
} satisfies Record<StorefrontTheme['starter'], { label: string; theme: StorefrontTheme }>

export const originalThemeId = 'original'
export const defaultTheme: StorefrontTheme = starters.classic.theme

export interface ThemeRevision {
  id: string
  theme: StorefrontTheme
}

export interface ThemeEditorState {
  draft: ThemeRevision | null
  published: ThemeRevision
  history: { id: string; title: string; publishedAt: string | null }[]
}

export function previewHref(href: string, revision?: string) {
  if (!revision || !/^\/shop(?:[/?#]|$)/.test(href)) return href
  const url = new URL(href, 'https://shop.invalid')
  url.searchParams.set('themePreview', revision)
  return url.pathname + url.search + url.hash
}
