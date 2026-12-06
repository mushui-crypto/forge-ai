import test from 'node:test'
import assert from 'node:assert/strict'
import { directorPrompt } from '../server/src/modules/agent-runtime/director-plan.ts'
import { directorSystemWrapper } from '../server/src/modules/agent-runtime/tokenbox-adapter.ts'
import {
  PROMPT_SNAPSHOT_SCHEMA_VERSION,
  DIRECTOR_PROMPT_VERSION,
  WRAPPER_PROMPT_VERSION,
  sha256Hex,
  snapshotText,
  resolveSourceRevision,
} from '../server/src/modules/agent-runtime/prompt-snapshot.ts'

// Fixed fixture hashes lock the exact prompt/wrapper text. If a template changes, these break,
// forcing a corresponding DIRECTOR_PROMPT_VERSION / WRAPPER_PROMPT_VERSION bump.
test('T5 directorPrompt fixture: system rules are stable and keep the canvas id verbatim', () => {
  const text = directorPrompt('canvas-fixture', 'image', true, false)
  assert.equal(sha256Hex(text), 'fa369b0bd5989eb7f644714785d86eae9fbf69be9d6f754e66faaaf8c6e7e824')
  assert.ok(text.includes('The current Canvas ID is canvas-fixture.'), 'canvas id must remain verbatim')
  assert.ok(text.includes('Tools: {'), 'tool schemas are part of the snapshot')
  const snap = snapshotText(text, DIRECTOR_PROMPT_VERSION)
  assert.equal(snap.promptVersion, DIRECTOR_PROMPT_VERSION)
  assert.equal(snap.text, text)
  assert.equal(snap.sha256, sha256Hex(text))
})

test('T5 directorSystemWrapper fixture: four branch combinations are stable', () => {
  assert.equal(sha256Hex(directorSystemWrapper({})), '97d720fe96b95cfb6e48b6cb759c49fb0427fc7a09bc7d146ab86faa250c28dc')
  assert.equal(sha256Hex(directorSystemWrapper({ plainText: true })), '9404cc90754de2e19fa5d0fe8b93085a59a64c46e496ad8f7a54cacbb4236760')
  assert.equal(sha256Hex(directorSystemWrapper({ verifiedDeliverySummary: true })), 'eb74d2a16b13f7424acff6019c6743fcdf5351646ff7f89cb9c85ff0aa51784a')
  assert.equal(sha256Hex(directorSystemWrapper({ plainText: true, verifiedDeliverySummary: true })), 'd6722881c13afd0dc0e846f293c86204505cb97fc47d131cb6310fda417d227f')
  const snap = snapshotText(directorSystemWrapper({}), WRAPPER_PROMPT_VERSION)
  assert.equal(snap.promptVersion, WRAPPER_PROMPT_VERSION)
})

test('T5 sha256Hex known vector', () => {
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('T5 snapshot shape', () => {
  assert.equal(PROMPT_SNAPSHOT_SCHEMA_VERSION, 1)
  const rules = snapshotText(directorPrompt('canvas-fixture', 'text', false, false), DIRECTOR_PROMPT_VERSION)
  const wrapper = snapshotText(directorSystemWrapper({}), WRAPPER_PROMPT_VERSION)
  const snapshot = { schemaVersion: PROMPT_SNAPSHOT_SCHEMA_VERSION, sourceRevision: 'unknown', systemRules: rules, wrapper }
  assert.deepEqual(Object.keys(snapshot).sort(), ['schemaVersion', 'sourceRevision', 'systemRules', 'wrapper'])
  assert.ok(snapshot.systemRules.sha256)
  assert.ok(snapshot.wrapper.sha256)
  assert.ok(snapshot.systemRules.text.length > 0)
  assert.ok(snapshot.wrapper.text.length > 0)
})

test('T5 resolveSourceRevision: injected env wins and is trimmed', () => {
  assert.equal(resolveSourceRevision({ FORGE_SOURCE_REVISION: '  abc123  ' }, () => { throw new Error('git must not run') }), 'abc123')
})

test('T5 resolveSourceRevision: production never shells out to git', () => {
  assert.equal(resolveSourceRevision({}, () => { throw new Error('git must not run') }, true), 'unknown')
})

test('T5 resolveSourceRevision: local dev reads git and marks dirty', () => {
  assert.equal(resolveSourceRevision({}, (args) => args === 'status --porcelain' ? '' : 'deadbeef'), 'deadbeef')
  assert.equal(resolveSourceRevision({}, (args) => args === 'status --porcelain' ? 'M file.ts\n' : 'deadbeef'), 'deadbeef-dirty')
  assert.equal(resolveSourceRevision({}, () => ''), 'unknown')
})

test('T5 resolveSourceRevision: git failure falls back to unknown', () => {
  assert.equal(resolveSourceRevision({}, () => { throw new Error('no git') }), 'unknown')
})
