import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  encryptProviderKey,
  decryptProviderKey,
  providerKeyPreview,
  resolveProviderKeyPreview,
  ProviderCryptoError,
} from '../server/src/modules/admin/provider-crypto.ts'

const MASTER_KEY_ENV = 'FORGE_PROVIDER_MASTER_KEY'
const MASTER_KEY_VERSION_ENV = 'FORGE_PROVIDER_MASTER_KEY_VERSION'
const TEST_KEY_B64 = randomBytes(32).toString('base64')
const OTHER_KEY_B64 = randomBytes(32).toString('base64')

function withEnv(key, version, fn) {
  const prevKey = process.env[MASTER_KEY_ENV]
  const prevVersion = process.env[MASTER_KEY_VERSION_ENV]
  if (key === undefined) delete process.env[MASTER_KEY_ENV]
  else process.env[MASTER_KEY_ENV] = key
  if (version === undefined) delete process.env[MASTER_KEY_VERSION_ENV]
  else process.env[MASTER_KEY_VERSION_ENV] = version
  try {
    return fn()
  } finally {
    if (prevKey === undefined) delete process.env[MASTER_KEY_ENV]
    else process.env[MASTER_KEY_ENV] = prevKey
    if (prevVersion === undefined) delete process.env[MASTER_KEY_VERSION_ENV]
    else process.env[MASTER_KEY_VERSION_ENV] = prevVersion
  }
}

test('encrypt/decrypt round trip', () => {
  withEnv(TEST_KEY_B64, '1', () => {
    const plaintext = 'sk-live-abcdef1234567890'
    const ciphertext = encryptProviderKey(plaintext)
    assert.match(ciphertext, /^v1\./)
    assert.equal(decryptProviderKey(ciphertext), plaintext)
  })
})

test('same plaintext encrypts to different ciphertexts (random iv)', () => {
  withEnv(TEST_KEY_B64, '1', () => {
    const plaintext = 'sk-live-repeat-me'
    assert.notEqual(encryptProviderKey(plaintext), encryptProviderKey(plaintext))
  })
})

test('tampering with any ciphertext segment fails decryption', () => {
  withEnv(TEST_KEY_B64, '1', () => {
    const ciphertext = encryptProviderKey('sk-live-tamper-target')
    const parts = ciphertext.split('.')
    for (let i = 1; i < parts.length; i += 1) {
      const tampered = [...parts]
      tampered[i] = tampered[i].slice(0, -2) + (tampered[i].endsWith('AA') ? 'BB' : 'AA')
      assert.throws(
        () => decryptProviderKey(tampered.join('.')),
        error => error instanceof ProviderCryptoError && error.code === 'KEY_DECRYPT_FAILED',
      )
    }
  })
})

test('decryption with the wrong master key fails', () => {
  const ciphertext = withEnv(TEST_KEY_B64, '1', () => encryptProviderKey('sk-live-wrong-key'))
  withEnv(OTHER_KEY_B64, '1', () => {
    assert.throws(
      () => decryptProviderKey(ciphertext),
      error => error instanceof ProviderCryptoError && error.code === 'KEY_DECRYPT_FAILED',
    )
  })
})

test('missing master key raises MASTER_KEY_MISSING without leaking key material', () => {
  withEnv(undefined, '1', () => {
    assert.throws(
      () => encryptProviderKey('sk-live-secret'),
      error => {
        assert.ok(error instanceof ProviderCryptoError)
        assert.equal(error.code, 'MASTER_KEY_MISSING')
        assert.equal(error.message.includes('sk-live-secret'), false)
        return true
      },
    )
  })
})

test('malformed master key raises MASTER_KEY_INVALID', () => {
  withEnv(Buffer.from('too-short').toString('base64'), '1', () => {
    assert.throws(
      () => encryptProviderKey('sk-live-secret'),
      error => error instanceof ProviderCryptoError && error.code === 'MASTER_KEY_INVALID',
    )
  })
})

test('ciphertext version without a configured key raises KEY_VERSION_UNKNOWN', () => {
  const ciphertext = withEnv(TEST_KEY_B64, '1', () => encryptProviderKey('sk-live-versioned'))
  withEnv(TEST_KEY_B64, '2', () => {
    assert.throws(
      () => decryptProviderKey(ciphertext),
      error => error instanceof ProviderCryptoError && error.code === 'KEY_VERSION_UNKNOWN',
    )
  })
})

test('invalid key version env raises KEY_VERSION_INVALID', () => {
  withEnv(TEST_KEY_B64, 'not-a-number', () => {
    assert.throws(
      () => encryptProviderKey('sk-live-secret'),
      error => error instanceof ProviderCryptoError && error.code === 'KEY_VERSION_INVALID',
    )
  })
})

test('providerKeyPreview masks short keys without ever exposing the full secret', () => {
  assert.equal(providerKeyPreview('sk-live-abcdef1234567890'), '7890')
  assert.equal(providerKeyPreview('12345678'), '5678')
  assert.equal(providerKeyPreview('12345'), '****45')
  assert.equal(providerKeyPreview('abcd'), '****')
  assert.equal(providerKeyPreview('abc'), '****')
  assert.equal(providerKeyPreview('xy'), '****')
  assert.equal(providerKeyPreview('a'), '****')
  assert.equal(providerKeyPreview('****'), '••••')
  for (const sample of ['a', 'xy', 'abc', 'abcd', '****', '12345', '1234567', '12345678', 'sk-live-abcdef1234567890']) {
    const preview = providerKeyPreview(sample)
    assert.notEqual(preview, sample)
    assert.ok(!preview.includes(sample))
  }
})

test('resolveProviderKeyPreview recomputes from ciphertext and safely degrades on failure', () => {
  withEnv(TEST_KEY_B64, '1', () => {
    const shortCipher = encryptProviderKey('abcd')
    assert.deepEqual(resolveProviderKeyPreview(shortCipher, 'abcd'), { preview: '****', fromPlaintext: true })

    const longCipher = encryptProviderKey('sk-legacy-0000007890')
    assert.deepEqual(resolveProviderKeyPreview(longCipher, '7890'), { preview: '7890', fromPlaintext: true })

    assert.deepEqual(resolveProviderKeyPreview('malformed', 'abcd'), { preview: '****', fromPlaintext: false })
    assert.deepEqual(resolveProviderKeyPreview('malformed', '****'), { preview: '••••', fromPlaintext: false })
  })

  withEnv(undefined, undefined, () => {
    assert.deepEqual(resolveProviderKeyPreview('v1.iv.tag.data', 'abcd'), { preview: '****', fromPlaintext: false })
    assert.deepEqual(resolveProviderKeyPreview('v1.iv.tag.data', '****'), { preview: '••••', fromPlaintext: false })
  })
})
