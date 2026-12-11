import { PASSWORD_MIN_LENGTH, passwordPolicyError } from './password-policy';

describe('política de contraseña (Fase 13-1)', () => {
  it('≥ 12, distinta del usuario, no repetida ni común', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(passwordPolicyError('Mi-clave-muy-larga-2026', 'ana')).toBeNull();
    expect(passwordPolicyError('corta-2026')).toMatch(/al menos 12/);
    expect(passwordPolicyError('ana-es-mi-clave-2026', 'ana')).toMatch(/nombre de usuario/);
    expect(passwordPolicyError('aaaaaaaaaaaaaa')).toMatch(/repetido/);
    expect(passwordPolicyError('Password1234')).toMatch(/común/);
    expect(passwordPolicyError('x'.repeat(130))).toMatch(/como máximo/);
  });
});
