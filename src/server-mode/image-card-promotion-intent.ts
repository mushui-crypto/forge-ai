export type ImageCardPromotionBody = {name: string} | {assetId: string; expectedRevision: number}
export type ImageCardPromotionIntent = {key: string; body: ImageCardPromotionBody}

export function imageCardPromotionStorageKey(userId: string, path: string): string {
  return 'forge.image-card-promotion.v1:' + JSON.stringify([userId, path])
}

export function readImageCardPromotionIntent(storage: Pick<Storage, 'getItem'>, key: string): ImageCardPromotionIntent | null {
  const raw = storage.getItem(key)
  if (raw === null) return null
  const candidate: unknown = JSON.parse(raw)
  if (!candidate || typeof candidate !== 'object' || !('key' in candidate) ||
      typeof candidate.key !== 'string' || !candidate.key || !('body' in candidate)) {
    throw Error('Invalid image promotion intent')
  }
  const body = candidate.body
  if (body && typeof body === 'object') {
    if ('name' in body && typeof body.name === 'string' && body.name.trim()) {
      return {key: candidate.key, body: {name: body.name}}
    }
    if ('assetId' in body && typeof body.assetId === 'string' && body.assetId &&
        'expectedRevision' in body && typeof body.expectedRevision === 'number' &&
        Number.isSafeInteger(body.expectedRevision) && body.expectedRevision >= 0) {
      return {key: candidate.key, body: {assetId: body.assetId, expectedRevision: body.expectedRevision}}
    }
  }
  throw Error('Invalid image promotion payload')
}

export function retainImageCardPromotionIntent(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  scope: string,
  body: ImageCardPromotionBody,
): ImageCardPromotionIntent {
  const previous = readImageCardPromotionIntent(storage, scope)
  if (previous) return previous
  const intent = {key: crypto.randomUUID(), body}
  storage.setItem(scope, JSON.stringify(intent))
  return intent
}
