import type { PolicyContent } from '../policy-content'

export function PolicyArticle({ content, preview = false }: { content: PolicyContent; preview?: boolean }) {
 const Heading = preview ? 'h4' : 'h1'
 return <article className="st-stack"><Heading>{content.title}</Heading><p className="st-policy-copy">{content.body}</p></article>
}
