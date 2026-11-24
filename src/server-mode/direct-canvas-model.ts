import type { ConnectionCanvas } from '@/services/workflow/canvas-connections'

export function emptyDirectCanvas(id: string): ConnectionCanvas {
  return {
    document: { id, projectId: id, revision: 0, objectIds: [], createdAt: '', updatedAt: '' },
    objects: [],
  }
}
