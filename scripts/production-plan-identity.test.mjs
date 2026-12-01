import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {test} from 'node:test'
import {fingerprint} from '../server/src/modules/production-plans/lineage.ts'
import {ProductionPlans} from '../server/src/modules/production-plans/service.ts'

const sha256 = text => createHash('sha256').update(text).digest('hex')

test('plan lineage fingerprints preserve JSON number keys, optional fields and array order', () => {
  const value = {z: undefined, items: [null, undefined, {é: 3, a: 1, '10': 10, '2': 2}]}
  assert.equal(fingerprint(value), sha256('{"items":[null,null,{"2":2,"10":10,"a":1,"é":3}]}'))
})

test('plan commands replay a receipt written with the historical lock and payload bytes', async () => {
  const receiptKey = sha256('["actor","request"]')
  const payloadHash = sha256('["draft","plan",{"brief":{"fields":{"a":1,"z":2}},"expectedDraftVersion":3}]')
  const result = {id:'plan', draftVersion:4}
  const db = {async query(sql, params) {
    assert.match(sql, /pg_advisory_xact_lock/)
    assert.deepEqual(params, [JSON.stringify(['project','ProductionPlans',receiptKey])])
  }}
  const journal = {async findReceipt(...args) {
    assert.deepEqual(args, ['project','ProductionPlans','command',receiptKey])
    return {payload_hash:payloadHash, result_snapshot:result}
  }}
  const command = new ProductionPlans(db, 'project')
  const body = {expectedDraftVersion:3, brief:{fields:{z:2, a:1}}}
  assert.deepEqual(await command.command({journal}, 'actor', 'request', 'draft', 'plan', body), result)
})
