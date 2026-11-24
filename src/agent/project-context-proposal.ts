export type ProjectContextField = 'description' | 'visualStyle' | 'constraints'
export type ProjectContextFieldValue = string | string[]
export type ProjectContextChange = {
  field: ProjectContextField
  before: ProjectContextFieldValue
  after: ProjectContextFieldValue
}

export type ProjectContextProposal = {
  version: 1
  proposalRunId: string
  baseProjectRevision: number
  changes: ProjectContextChange[]
}

export type ProjectContextProposalResolution = {
  version: 1
  proposalRunId: string
  status: 'applied' | 'cancelled' | 'stale'
  projectRevision?: number
}

export type ProjectContextProposalAction = 'confirm' | 'cancel'

export function requestedProjectContextProposalAction(input: string): ProjectContextProposalAction | null {
  const confirmation = input.trim().replace(/[。.!！?？]+$/u, '')
  if (confirmation === '确认' || confirmation === '确认替换') return 'confirm'
  if (confirmation === '取消' || confirmation === '取消替换') return 'cancel'
  return null
}

const proposalMarker = '\n[[FORGE_PROJECT_CONTEXT_PROPOSAL_V1]]'
const resolutionMarker = '\n[[FORGE_PROJECT_CONTEXT_PROPOSAL_RESOLUTION_V1]]'
const validField = (value: unknown): value is ProjectContextField =>
  value === 'description' || value === 'visualStyle' || value === 'constraints'

function validFieldValue(field: ProjectContextField, value: unknown): value is ProjectContextFieldValue {
  if (field === 'constraints') {
    return Array.isArray(value) && value.length <= 40 && value.every(item => typeof item === 'string' && item.length <= 200)
  }
  return typeof value === 'string' && value.length <= (field === 'description' ? 4000 : 500)
}

export function isProjectContextProposal(value: unknown): value is ProjectContextProposal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const proposal = value as Record<string, unknown>
  if (proposal.version !== 1 || typeof proposal.proposalRunId !== 'string' || !proposal.proposalRunId.trim() ||
      !Number.isSafeInteger(proposal.baseProjectRevision) || Number(proposal.baseProjectRevision) < 1 ||
      !Array.isArray(proposal.changes) || proposal.changes.length < 1 || proposal.changes.length > 3) return false
  const seen = new Set<ProjectContextField>()
  return proposal.changes.every(change => {
    if (!change || typeof change !== 'object' || Array.isArray(change)) return false
    const row = change as Record<string, unknown>
    if (!validField(row.field) || seen.has(row.field) || !validFieldValue(row.field, row.before) || !validFieldValue(row.field, row.after)) return false
    seen.add(row.field)
    return true
  })
}

export function serializeProjectContextProposal(message: string, proposal: ProjectContextProposal): string {
  return `${message.trim()}${proposalMarker}${JSON.stringify(proposal)}`
}

export function parseProjectContextProposal(content: string): { message: string; proposal: ProjectContextProposal } | null {
  const markerIndex = content.lastIndexOf(proposalMarker)
  if (markerIndex < 0) return null
  try {
    const proposal = JSON.parse(content.slice(markerIndex + proposalMarker.length).trim()) as unknown
    if (!isProjectContextProposal(proposal)) return null
    return { message: content.slice(0, markerIndex).trim(), proposal }
  } catch {
    return null
  }
}

export function serializeProjectContextProposalResolution(
  message: string,
  resolution: ProjectContextProposalResolution,
): string {
  return `${message.trim()}${resolutionMarker}${JSON.stringify(resolution)}`
}

export function parseProjectContextProposalResolution(content: string): {
  message: string
  resolution: ProjectContextProposalResolution
} | null {
  const markerIndex = content.lastIndexOf(resolutionMarker)
  if (markerIndex < 0) return null
  try {
    const value = JSON.parse(content.slice(markerIndex + resolutionMarker.length).trim()) as unknown
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    const resolution = value as Record<string, unknown>
    if (resolution.version !== 1 || typeof resolution.proposalRunId !== 'string' || !resolution.proposalRunId.trim() ||
        resolution.status !== 'applied' && resolution.status !== 'cancelled' && resolution.status !== 'stale' ||
        resolution.projectRevision !== undefined && (!Number.isSafeInteger(resolution.projectRevision) || Number(resolution.projectRevision) < 1)) return null
    return {
      message: content.slice(0, markerIndex).trim(),
      resolution: resolution as ProjectContextProposalResolution,
    }
  } catch {
    return null
  }
}
