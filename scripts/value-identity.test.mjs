import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import test from 'node:test'
import * as current from '../src/shared/value-identity.ts'
import * as baseline from './fixtures/value-identity-baseline.ts'

// Expected bytes are literal independent oracles, not another sorting algorithm.
const cases = [
  [null, 'null'], [true, 'true'], ['a\n"中', '"a\\n\\"中"'], [-0, '0'],
  [NaN, 'null'], [Infinity, 'null'], [undefined, undefined],
  [{z: 1, a: {y: false, b: null}}, '{"a":{"b":null,"y":false},"z":1}'],
  [{'2': 'two', '10': 'ten', Z: 1, a: 2, 'é': 3}, '{"10":"ten","2":"two","Z":1,"a":2,"é":3}'],
  [[{b: 2, a: 1}, 3], '[{"a":1,"b":2},3]'],
  [{missing: undefined}, '{"missing":undefined}'],
  [[undefined], '[]'], [Array(2), '[,]'],
  [new Date('2026-11-30T00:00:00Z'), '{}'],
  [Object.assign(Object.create({inherited: 2}), {own: 1}), '{"own":1}'],
  [Object.assign(Object.create(null), {b: 2, a: 1}), '{"a":1,"b":2}'],
  [Object.defineProperty({a: 1, [Symbol('ignored')]: 3}, 'hidden', {value: 2}), '{"a":1}'],
]

test('baseline fixture stays frozen at the pre-migration source', async () => {
  const bytes = await readFile(new URL('./fixtures/value-identity-baseline.ts', import.meta.url))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '65f6da90926369c057b11bab410b8678f5ae9b772eb2aac3b73affe4230231a6')
})

for (const [label, implementation] of [['baseline', baseline], ['shared', current]]) {
  test(`${label}: literal bytes, comparison and broad object predicate remain compatible`, () => {
    for (const [value, expected] of cases) {
      assert.equal(implementation.stable(value), expected)
      if (implementation.journalCanonical) assert.equal(implementation.journalCanonical(value), expected)
    }
    assert.equal(implementation.same({b: [2, 1], a: 0}, {a: -0, b: [2, 1]}), true)
    assert.equal(implementation.same([2, 1], [1, 2]), false)
    assert.equal(implementation.same({value: undefined}, {}), false)
    // Existing collision is deliberately retained; this API is not a validator.
    assert.equal(implementation.same([], [undefined]), true)
    assert.equal(implementation.same(undefined, null), false)
    for (const value of [null, undefined, [], 0, false, 'x', () => 0]) assert.equal(implementation.isObject(value), false)
    for (const value of [{}, new Date(), Object.create(null), new Map()]) assert.equal(implementation.isObject(value), true)
    assert.throws(() => implementation.stable(1n), TypeError)
    const cycle = {}; cycle.self = cycle
    assert.throws(() => implementation.stable(cycle), RangeError)
    const error = Error('getter failed'), getter = Object.defineProperty({}, 'x', {enumerable: true, get() {throw error}})
    assert.throws(() => implementation.stable(getter), error)
  })
}

test('generated nested values match both old owners without mutating inputs', () => {
  let seed = 52
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  function value(depth) {
    const n = random()
    if (!depth) return [null, undefined, false, 0, -0, '中', n][n % 7]
    if (n % 2) return [value(depth - 1), value(depth - 1)]
    return {z: value(depth - 1), '10': value(depth - 1), a: value(depth - 1)}
  }
  for (let i = 0; i < 200; i++) {
    const input = value(3), before = structuredClone(input)
    assert.equal(current.stable(input), baseline.stable(input))
    assert.equal(current.stable(input), baseline.journalCanonical(input))
    assert.deepEqual(input, before)
  }
})
