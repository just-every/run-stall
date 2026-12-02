import { useLocation } from '@tanstack/react-router'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { HydrationUnit } from '../../base/hydration/unit'
import type { StorefrontTheme } from '../theme'
import { errorMessage, request } from './api'
import { Chrome, Notice } from './primitives'

function contrastingText(color: string) {
  const [red, green, blue] = [1, 3, 5].map(offset => {
    const value = parseInt(color.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue > 0.179 ? '#000' : '#fff'
}

export function ThemedStorefront({ published, children }: { published: StorefrontTheme; children: (theme: StorefrontTheme, preview?: string) => ReactNode }) {
  const search = useLocation({ select: location => location.searchStr })
  const preview = new URLSearchParams(search).get('themePreview')
  const [loaded, setLoaded] = useState<{ theme: StorefrontTheme; preview: string }>()
  const [error, setError] = useState<{ message: string; preview: string }>()
  useEffect(() => {
    if (preview === null) return
    let active = true
    const path = '/api/stall/theme/preview?' + new URLSearchParams({ revision: preview })
    void request<StorefrontTheme>(path).then(
      theme => { if (active) setLoaded({ theme, preview }) },
      failure => { if (active) setError({ message: errorMessage(failure), preview }) },
    )
    return () => { active = false }
  }, [preview])

  // A private revision is rendered only after the native-session request succeeds.
  if (preview !== null && loaded?.preview !== preview) {
    return <div className="st-app st-store"><main id="main" className="st-store-main"><HydrationUnit>
      {error?.preview === preview
        ? <Notice error>{error.message} <a href="/shop">View the live shop</a>.</Notice>
        : <p role="status">Loading theme preview…</p>}
    </HydrationUnit></main></div>
  }

  const theme = loaded?.preview === preview ? loaded.theme : published
  const style = {
    '--st-theme-accent': theme.accent,
    '--st-theme-accent-text': contrastingText(theme.accent),
    '--st-theme-hero': theme.heroColor,
    '--st-theme-hero-text': contrastingText(theme.heroColor),
  } as CSSProperties
  return <div className={`st-app st-store st-theme-${theme.starter} st-type-${theme.typography}`} style={style}>
    <Chrome logoUrl={theme.logoUrl} preview={preview ?? undefined} />
    <main id="main" className="st-store-main">
      {preview !== null && <HydrationUnit><Notice>Staff theme preview · <a href="/app#storefront-theme">Back to theme settings</a></Notice></HydrationUnit>}
      {children(theme, preview ?? undefined)}
    </main>
  </div>
}
