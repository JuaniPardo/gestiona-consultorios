import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const IV = 12
const TAG = 16

/** Cifra el permiso de Google antes de guardarlo. `owner` lo ata a su conexión: copiado a otra fila, no se abre. */
export function createVault(base64Key: string) {
  const key = Buffer.from(base64Key, 'base64')
  return {
    seal(value: string, owner: string): Buffer {
      const iv = randomBytes(IV)
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(owner))
      const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body])
    },
    open(sealed: Buffer, owner: string): string {
      const cipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV), { authTagLength: TAG })
      cipher.setAAD(Buffer.from(owner)).setAuthTag(sealed.subarray(IV, IV + TAG))
      return Buffer.concat([cipher.update(sealed.subarray(IV + TAG)), cipher.final()]).toString('utf8')
    },
  }
}
export type Vault = ReturnType<typeof createVault>
