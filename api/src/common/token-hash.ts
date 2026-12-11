import { createHash } from 'crypto';
import * as bcrypt from 'bcrypt';

const BCRYPT_COST = 12;

// Convención del proyecto: los tokens secretos (refresh_token, etc.) se
// pre-hashean con SHA-256 antes de bcrypt. bcrypt trunca a 72 bytes y un JWT
// suele superarlo; el digest SHA-256 (64 hex) cabe y cubre el token completo.

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function hashToken(token: string): Promise<string> {
  return bcrypt.hash(sha256Hex(token), BCRYPT_COST);
}

export function compareToken(token: string, storedHash: string): Promise<boolean> {
  return bcrypt.compare(sha256Hex(token), storedHash);
}
