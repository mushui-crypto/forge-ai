export const reviewTools = ['production_brief.get', 'production_plan.get', 'production_workflow.list'] as const
export type ReviewStep = {
  id: string
  title: string
  description?: string
  tool: string
  input: Record<string, unknown>
  dependsOn: number[]
  expectedOutput: string
  completionCriteria: string
}
export type PlanReview = { parentRevision: number; actorId: string; validatedAt: string | null }
export type ReviewPlanDetail = { goal: string; steps: ReviewStep[]; runtimeMode: string; planRevision: number; review?: PlanReview }

export type ReviewValidation = { current: true } | { current: false; message: string }
