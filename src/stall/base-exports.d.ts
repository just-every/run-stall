declare module '@runeditrun/rer/modules/portability/http' {
 export { createPortabilityHandler } from '@runeditrun/rer/modules/portability'
 export function boundedJson(request: Request, limit: number): Promise<any>
}
declare module 'virtual:rer-legacy-migration-evidence' {
 const evidence: import('@runeditrun/rer/modules/portability/worker-history').MigrationEvidence
 export default evidence
}
declare module 'virtual:stall-first-run' {
  const firstRun: { content?: import('@runeditrun/rer/modules/first-run').FirstRunContent }
  export default firstRun
}
