import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export type ProviderCryptoErrorCode =
  | 'MASTER_KEY_MISSING'
  | 'MASTER_KEY_INVALID'
  | 'KEY_VERSION_INVALID'
  | 'KEY_VERSION_UNKNOWN'
  | 'KEY_DECRYPT_FAILED'

export class ProviderCryptoError extends Error {
  readonly code: ProviderCryptoErrorCode

  constructor(code: ProviderCryptoErrorCode, message: string) {
    super(message)
    this.name = 'ProviderCryptoError'
    this.code = code
  }
}

const MASTER_KEY_ENV = 'FORGE_PROVIDER_MASTER_KEY'
const MASTER_KEY_VERSION_ENV = 'FORGE_PROVIDER_MASTER_KEY_VERSION'
const KEY_BYTES = 32
const IV_BYTES = 12

function readKeyVersion(): number {
  const raw = process.env[MASTER_KEY_VERSION_ENV]
  if (raw === undefined || raw === '') return 1
  const version = Number(raw)
  if (!Number.isInteger(version) || version < 1) {
    throw new ProviderCryptoError('KEY_VERSION_INVALID', `${MASTER_KEY_VERSION_ENV} must be a positive integer`)
  }
  return version
}

function readMasterKey(): Buffer {
  const raw = process.env[MASTER_KEY_ENV]
  if (raw === undefined || raw === '') {
    throw new ProviderCryptoError('MASTER_KEY_MISSING', `${MASTER_KEY_ENV} is not configured`)
  }
  let key: Buffer
  try {
    key = Buffer.from(raw, 'base64')
  } catch {
    throw new ProviderCryptoError('MASTER_KEY_INVALID', `${MASTER_KEY_ENV} must be base64-encoded 32 bytes`)
  }
  if (key.length !== KEY_BYTES) {
    throw new ProviderCryptoError('MASTER_KEY_INVALID', `${MASTER_KEY_ENV} must be base64-encoded 32 bytes`)
  }
  return key
}

export function encryptProviderKey(plaintext: string): string {
  const version = readKeyVersion()
  const key = readMasterKey()
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v${version}.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`
}

export function decryptProviderKey(ciphertext: string): string {
  const parts = ciphertext.split('.')
  if (parts.length !== 4 || !/^v\d+$/.test(parts[0])) {
    throw new ProviderCryptoError('KEY_DECRYPT_FAILED', 'Provider key ciphertext is malformed')
  }
  const version = Number(parts[0].slice(1))
  const currentVersion = readKeyVersion()
  if (version !== currentVersion) {
    throw new ProviderCryptoError('KEY_VERSION_UNKNOWN', `No master key configured for key version ${version}`)
  }
  const key = readMasterKey()
  try {
    const iv = Buffer.from(parts[1], 'base64url')
    const tag = Buffer.from(parts[2], 'base64url')
    const data = Buffer.from(parts[3], 'base64url')
    if (iv.length !== IV_BYTES || tag.length !== 16) throw new Error('invalid segment length')
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  } catch (error) {
    if (error instanceof ProviderCryptoError) throw error
    throw new ProviderCryptoError('KEY_DECRYPT_FAILED', 'Provider key decryption failed')
  }
}

export function providerKeyPreview(plaintext: string): string {
  if (plaintext.length <= 4) {
    return plaintext === '****' ? '••••' : '****'
  }
  if (plaintext.length < 8) {
    return `****${plaintext.slice(-2)}`
  }
  return plaintext.slice(-4)
}

/**
 * Computes a safe key preview from encrypted ciphertext when decryptable;
 * otherwise falls back to a non-leaking mask without echoing short-key previews.
 */
export function resolveProviderKeyPreview(
  apiKeyEncrypted: unknown,
  storedPreview: unknown,
): { preview: string; fromPlaintext: boolean } {
  if (typeof apiKeyEncrypted === 'string' && apiKeyEncrypted.length > 0) {
    try {
      const plaintext = decryptProviderKey(apiKeyEncrypted)
      return { preview: providerKeyPreview(plaintext), fromPlaintext: true }
    } catch {
      // Fall through to safe mask when master key is absent/mismatched or ciphertext is invalid.
    }
  }
  const raw = typeof storedPreview === 'string' ? storedPreview : ''
  return { preview: raw === '****' ? '••••' : '****', fromPlaintext: false }
}
