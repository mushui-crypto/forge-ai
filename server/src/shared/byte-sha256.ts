import {createHash} from 'node:crypto'

/** SHA-256 of exactly this byte view; structured values use their own versioned encodings. */
export const byteSha256=(bytes:Uint8Array):string=>createHash('sha256').update(bytes).digest('hex')
