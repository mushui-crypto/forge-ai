import {GAME_PARADIGMS} from '../../../../src/game/paradigms.ts'
export {GAME_PARADIGMS,matchParadigms,createThinkingFlow,confirmAnchor,isVagueBrief} from '../../../../src/game/paradigms.ts'
export type {GameParadigm,FlowTask,FlowStatus} from '../../../../src/game/paradigms.ts'
export function referenceFallback(paradigmId:string){const p=GAME_PARADIGMS.find(item=>item.id===paradigmId);return p?{source:'builtin',keywords:p.artKeywords,examples:p.representativeGames}:null}
