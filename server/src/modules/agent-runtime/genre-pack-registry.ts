export type GenrePack = {
  id: string
  version: string
  intents: readonly string[]
  requiredOutputFields: readonly string[]
  acceptanceRuleset: readonly string[]
}

const packs = new Map<string, GenrePack>()

export const registerGenrePack = (pack: GenrePack): GenrePack => {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(pack.id) || !/^v?[0-9]+(?:\.[0-9]+)*$/.test(pack.version)) throw new Error('INVALID_GENRE_PACK')
  if (!pack.intents.length || !pack.requiredOutputFields.length) throw new Error('INVALID_GENRE_PACK')
  const stored = Object.freeze({ ...pack, intents: Object.freeze([...pack.intents]), requiredOutputFields: Object.freeze([...pack.requiredOutputFields]), acceptanceRuleset: Object.freeze([...pack.acceptanceRuleset]) })
  packs.set(`${stored.id}@${stored.version}`, stored)
  return stored
}

export const getGenrePack = (id: string, version: string): GenrePack | null => packs.get(`${id}@${version}`) ?? null
export const listGenrePacks = (): readonly GenrePack[] => [...packs.values()]

registerGenrePack({ id: 'default', version: 'v1', intents: ['create', 'edit', 'review'], requiredOutputFields: ['target_artifact', 'resolved_target_payload'], acceptanceRuleset: ['RULE_STATE_CANCEL_REF_VALID'] })
registerGenrePack({ id: '2d_action_rpg', version: '1.0.0', intents: ['produce', 'revise', 'review'], requiredOutputFields: ['target_artifact', 'resolved_target_payload', 'commit_key'], acceptanceRuleset: ['RULE_WARRIOR_SPEED_RANGE', 'RULE_WARRIOR_HP_RANGE', 'RULE_STATE_CANCEL_REF_VALID'] })
