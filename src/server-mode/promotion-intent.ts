type TextPromotionIntent = { key: string; name: string; assetId?: string }

export function textPromotionStorageKey(userId: string, route: string): string {
  return 'forge.text-promotion.v1:' + JSON.stringify([userId, route])
}

export function readTextPromotionIntent(storage: Pick<Storage, 'getItem'>, key: string): TextPromotionIntent | null {
  const raw = storage.getItem(key)
  if (raw === null) return null
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== 'object' || !('key' in value) || typeof value.key !== 'string' || !value.key ||
    !('name' in value) || typeof value.name !== 'string' || !value.name.trim() ||
    ('assetId' in value && (typeof value.assetId !== 'string' || !value.assetId))) {
    throw new Error('Invalid Text Promotion intent')
  }
  return {key:value.key,name:value.name,...('assetId' in value && typeof value.assetId === 'string' ? {assetId:value.assetId} : {})}
}

export function writeTextPromotionIntent(storage: Pick<Storage, 'setItem'>, key: string, intent: TextPromotionIntent): void {
  storage.setItem(key, JSON.stringify(intent))
}
