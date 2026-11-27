import { readArtifactMetadata, type ArtifactMetadata } from '../../../../src/agent/artifact.ts'

export const MAX_BOARD_SOURCE_CHARS = 48_000
const MAX_INTERMEDIATE_OVERRIDE_CHARS = 8_000
const MAX_FOLLOWUP_CLARIFICATION_CHARS = 2_000
const MIN_PRIMARY_SOURCE_CHARS = 24_000
const BOILERPLATE_CONVERSION_PROMPT = '将引用的完整策划转换为制作画布。'
const CONFIRMATION_REPLIES = new Set(['制作规划草稿已添加到画布。', '制作规划已更新。'])

export type ConversationPlanMessage = {
  id: string
  role: 'user' | 'assistant'
  kind: 'prompt' | 'clarification' | 'reply' | 'partial'
  content: string
  artifact?: ArtifactMetadata | null
}

export type ProductionCanvasSourceKind =
  | 'attachment'
  | 'quoted_reply'
  | 'canvas_object'
  | 'conversation_artifact'
  | 'conversation_reply'
  | 'request'

export type ProductionCanvasCreateContext = {
  sourceKind: ProductionCanvasSourceKind
  sourceMetadata?: ArtifactMetadata
  persistedSource: string
  modelContext: Record<string, unknown>
}

export function isProductionPlanConfirmationText(text: string): boolean {
  return CONFIRMATION_REPLIES.has(text.trim())
}

export function truncateWithHeadAndTail(
  text: string,
  limit: number,
): { text: string; truncated: boolean } {
  if (limit <= 0) return { text: '', truncated: text.length > 0 }
  if (text.length <= limit) return { text, truncated: false }
  const marker = '\n\n[… 中间部分因长度预算省略 …]\n\n'
  if (limit <= marker.length + 20) {
    return {
      text: text.slice(0, limit).replace(/[\uD800-\uDBFF]$/u, ''),
      truncated: true,
    }
  }
  const budget = limit - marker.length
  const headBudget = Math.floor(budget * 0.7)
  const tailBudget = budget - headBudget
  const head = text.slice(0, headBudget).replace(/[\uD800-\uDBFF]$/u, '')
  const tail = text.slice(text.length - tailBudget).replace(/^[\uDC00-\uDFFF]/u, '')
  return { text: `${head}${marker}${tail}`, truncated: true }
}

function isSubstantivePlanningReply(content: string): boolean {
  const trimmed = content.trim()
  if (trimmed.length < 120) return false
  return (
    /^\s*(?:#{1,6} |第.{1,8}[章节]|[-*] |\d+[.)、] |\|)/m.test(trimmed) ||
    trimmed.length >= 300
  )
}

function findPriorPlanningAnchor(
  history: ConversationPlanMessage[],
): { index: number; message: ConversationPlanMessage } | undefined {
  const isCandidate = (message: ConversationPlanMessage) =>
    message.role === 'assistant' &&
    message.kind === 'reply' &&
    message.content.trim().length > 0 &&
    !isProductionPlanConfirmationText(message.content)

  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index]!
    if (isCandidate(message) && readArtifactMetadata(message.artifact)) {
      return { index, message }
    }
  }
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index]!
    if (isCandidate(message) && isSubstantivePlanningReply(message.content)) {
      return { index, message }
    }
  }
  return undefined
}

export function findPriorPlanningMessage(
  history: ConversationPlanMessage[],
): ConversationPlanMessage | undefined {
  return findPriorPlanningAnchor(history)?.message
}

function budgetNewestStrings(items: string[], budget: number): string[] {
  if (budget <= 0 || !items.length) return []
  const kept: string[] = []
  let used = 0
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!.trim()
    if (!item) continue
    const separator = kept.length ? 2 : 0
    if (used + separator + item.length <= budget) {
      kept.push(item)
      used += separator + item.length
      continue
    }
    if (!kept.length) {
      const { text } = truncateWithHeadAndTail(item, budget)
      if (text) kept.push(text)
    }
    break
  }
  return kept.reverse()
}

export function buildProductionCanvasCreateContext(input: {
  requestText: string
  productionSource?: string
  quotedReply?: string
  quotedReplyId?: string
  selectedSource?: string
  history: ConversationPlanMessage[]
}): ProductionCanvasCreateContext {
  const request = input.requestText.trim()
  const isBoilerplateConversion = request === BOILERPLATE_CONVERSION_PROMPT

  let sourceKind: ProductionCanvasSourceKind
  let rawPrimary: string
  let sourceMetadata: ArtifactMetadata | undefined
  let anchorIndex = -1

  if (input.productionSource?.trim()) {
    sourceKind = 'attachment'
    rawPrimary = input.productionSource.trim()
  } else if (input.quotedReply?.trim()) {
    sourceKind = 'quoted_reply'
    rawPrimary = input.quotedReply.trim()
    if (input.quotedReplyId) {
      const index = input.history.findIndex((message) => message.id === input.quotedReplyId)
      if (index >= 0) {
        anchorIndex = index
        sourceMetadata = readArtifactMetadata(input.history[index]!.artifact)
      }
    }
  } else if (input.selectedSource?.trim()) {
    sourceKind = 'canvas_object'
    rawPrimary = input.selectedSource.trim()
  } else {
    const anchor = findPriorPlanningAnchor(input.history)
    if (anchor) {
      anchorIndex = anchor.index
      sourceMetadata = readArtifactMetadata(anchor.message.artifact)
      sourceKind = sourceMetadata ? 'conversation_artifact' : 'conversation_reply'
      rawPrimary = anchor.message.content.trim()
    } else {
      const hasClarification = input.history.some(
        (message) => message.role === 'assistant' && message.kind === 'clarification',
      )
      const briefIndex = input.history.findIndex(
        (message) => message.role === 'user' && message.content.trim().length >= 200,
      )
      const fallbackUserIndex =
        briefIndex >= 0
          ? briefIndex
          : hasClarification
            ? input.history.findIndex(
                (message) => message.role === 'user' && message.content.trim().length > 0,
              )
            : -1
      if (fallbackUserIndex >= 0) {
        anchorIndex = fallbackUserIndex
        sourceKind = 'conversation_reply'
        rawPrimary = input.history[fallbackUserIndex]!.content.trim()
      } else {
        sourceKind = 'request'
        rawPrimary = request
      }
    }
  }

  const rawUserOverrides: string[] = []
  const rawClarifications: string[] = []
  if (anchorIndex >= 0) {
    for (const message of input.history.slice(anchorIndex + 1)) {
      const text = message.content.trim()
      if (!text) continue
      if (message.role === 'user') {
        if (text !== BOILERPLATE_CONVERSION_PROMPT) rawUserOverrides.push(text)
      } else if (!isProductionPlanConfirmationText(text)) {
        rawClarifications.push(text)
      }
    }
  }

  const subsequentUserOverrides = budgetNewestStrings(
    rawUserOverrides,
    MAX_INTERMEDIATE_OVERRIDE_CHARS,
  )
  const followUpClarifications = budgetNewestStrings(
    rawClarifications,
    MAX_FOLLOWUP_CLARIFICATION_CHARS,
  )
  const latestRequestOverride =
    sourceKind !== 'request' && request.length > 0 && !isBoilerplateConversion
      ? request
      : undefined

  const overrideItems = [
    ...subsequentUserOverrides,
    ...(latestRequestOverride ? [latestRequestOverride] : []),
  ]
  const includeOverridesInPersisted =
    overrideItems.length > 0 &&
    (sourceKind === 'conversation_artifact' ||
      sourceKind === 'conversation_reply' ||
      subsequentUserOverrides.length > 0 ||
      (sourceKind === 'quoted_reply' && Boolean(latestRequestOverride)))

  const titleHeader =
    includeOverridesInPersisted && sourceMetadata?.title
      ? `# 基准方案：${sourceMetadata.title}\n\n`
      : ''
  const overrideHeader = '\n\n---\n\n# 后续用户决策与覆盖要求（优先生效）\n\n'
  const maxOverrideChars = Math.max(
    0,
    MAX_BOARD_SOURCE_CHARS -
      MIN_PRIMARY_SOURCE_CHARS -
      titleHeader.length -
      overrideHeader.length,
  )
  const budgetedOverrides = includeOverridesInPersisted
    ? budgetNewestStrings(overrideItems, maxOverrideChars)
    : []
  const overrideSection = budgetedOverrides.length
    ? `${overrideHeader}${budgetedOverrides.join('\n\n')}`
    : ''
  const primaryBudget = Math.max(
    0,
    MAX_BOARD_SOURCE_CHARS - titleHeader.length - overrideSection.length,
  )
  const { text: budgetedPrimary, truncated: sourceTruncated } = truncateWithHeadAndTail(
    rawPrimary,
    primaryBudget,
  )
  const persistedSource = includeOverridesInPersisted
    ? `${titleHeader}${budgetedPrimary}${overrideSection}`
    : budgetedPrimary

  const hasOverrides = subsequentUserOverrides.length > 0 || Boolean(latestRequestOverride)
  const modelContext: Record<string, unknown> = {
    request,
    sourceKind,
    ...(sourceMetadata ? { sourceMetadata } : {}),
    ...(sourceTruncated ? { sourceTruncated: true } : {}),
    source: budgetedPrimary,
    ...(subsequentUserOverrides.length ? { subsequentUserOverrides } : {}),
    ...(followUpClarifications.length ? { followUpClarifications } : {}),
    ...(hasOverrides
      ? {
          overridePrecedence:
            'Subsequent user overrides (`subsequentUserOverrides`) and the latest `request` are authoritative user confirmations and corrections made after the baseline `source`. Wherever they confirm, narrow, add, or override details, treat them as binding over conflicting baseline text while preserving the baseline `source` scope, stage order, deliverables, and quantitative targets.',
        }
      : {}),
    plans: [],
    capabilities:
      'Planning only. Tasks start manual and unbound. Existing Workflow revisions can be explicitly linked later. Do not claim unavailable generation, runtime playback, automated combat tests, generated assets or scheduled execution.',
  }

  return {
    sourceKind,
    ...(sourceMetadata ? { sourceMetadata } : {}),
    persistedSource,
    modelContext,
  }
}
