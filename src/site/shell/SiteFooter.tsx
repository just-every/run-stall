import { links } from './links'
import { Lockup } from './Lockup'

/** One line: the lockup, then Docs, Source, the licence and whose product this is. Only the run site has it, never an installed shop. */
export function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-wrap site-footer-row">
      <Lockup size={40} />
      <nav aria-label="Footer"><a href={links.docs}>Docs</a><a href={links.source}>Source</a><a href={links.licence}>MIT licensed</a><a href={links.company}>Part of JustEvery</a></nav>
    </div>
  </footer>
}
