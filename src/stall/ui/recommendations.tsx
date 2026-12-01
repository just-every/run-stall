import type { ReactNode } from 'react'
import type { Recommendation } from '../discover'
import { money } from './api'

export function RecommendationList({ suggestions, action }: { suggestions: Recommendation[]; action?: (suggestion: Recommendation) => ReactNode }) {
  return <ul className="st-lines">{suggestions.map(suggestion => {
    const control = action?.(suggestion)
    return <li key={suggestion.sku}>
      <span><a href={`/shop/${suggestion.handle}`}>{suggestion.name}</a>{control && <small className="st-line-detail">{control}</small>}</span>
      <strong>{suggestion.from ? 'From ' : ''}{money(suggestion.unitCents)}</strong>
    </li>
  })}</ul>
}
