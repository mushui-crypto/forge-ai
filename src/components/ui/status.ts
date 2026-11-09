export type StatusTone = 'neutral' | 'planning' | 'running' | 'paused' | 'approval' | 'success' | 'warning' | 'danger' | 'info'

const statusLabels: Record<string, { label: string; tone: StatusTone }> = {
  draft: { label: '草稿', tone: 'neutral' }, planning: { label: '规划中', tone: 'planning' },
  awaiting_approval: { label: '待审核', tone: 'approval' }, queued: { label: '排队中', tone: 'neutral' },
  running: { label: '执行中', tone: 'running' }, paused: { label: '已暂停', tone: 'paused' },
  completed: { label: '已完成', tone: 'success' }, succeeded: { label: '已完成', tone: 'success' },
  failed: { label: '失败', tone: 'danger' }, cancelled: { label: '已取消', tone: 'neutral' },
}

export function getStatusPresentation(status: string) {
  return statusLabels[status] ?? { label: status || '状态未知', tone: 'neutral' as const }
}
