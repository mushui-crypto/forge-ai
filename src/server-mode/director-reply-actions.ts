export type ProductionPlanResult = {
  action: 'create' | 'patch'
  planId: string
}

const CONFIRMATION_REPLIES = new Set([
  '制作规划草稿已添加到画布。',
  '制作规划已更新。',
])

export function isProductionPlanConfirmationReply(input: {
  kind?: string | null
  text?: string | null
  intent?: string | null
  productionPlanResult?: ProductionPlanResult | null
}): boolean {
  if (input.kind && input.kind !== 'reply') return false
  if (input.productionPlanResult) return true
  if (
    input.intent === 'production_canvas_create' ||
    input.intent === 'production_canvas_patch'
  ) {
    return true
  }
  return Boolean(input.text && CONFIRMATION_REPLIES.has(input.text.trim()))
}

export function resolveConfirmationPlanId(input: {
  productionPlanResult?: ProductionPlanResult | null
  conversionSourceId?: string | null
  convertedPlans?: Record<string, string> | null
}): string | undefined {
  return (
    input.productionPlanResult?.planId ??
    (input.conversionSourceId
      ? input.convertedPlans?.[input.conversionSourceId]
      : undefined)
  )
}
