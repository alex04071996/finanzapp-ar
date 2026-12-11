import { assertInstanceSecrets, instanceSecretProblems } from './instance-secrets';

// Fase 13-1 — la API no arranca con secretos vacíos, cortos o de ejemplo; nunca muestra el valor.
const good = { JWT_SECRET: 'k'.repeat(10) + 'Zq81mPx04LwT9vRbYc3Nf7Hd', DATABASE_URL: 'postgresql://app:Xr7pL2qW9vB4nT6s@db:5432/app' };

describe('secretos de la instancia', () => {
  it('válidos → arranca', () => {
    expect(instanceSecretProblems(good)).toEqual([]);
    expect(() => assertInstanceSecrets(good)).not.toThrow();
  });

  it('vacíos, cortos o de ejemplo → no arranca y dice cuál (sin el valor)', () => {
    expect(instanceSecretProblems({})).toEqual([
      { variable: 'JWT_SECRET', reason: 'vacía' },
      { variable: 'DATABASE_URL (contraseña de la BD)', reason: 'vacía' },
    ]);
    expect(instanceSecretProblems({ ...good, JWT_SECRET: 'CHANGE_ME_generate_a_long_random_secret_here' })[0]).toEqual({ variable: 'JWT_SECRET', reason: 'de ejemplo' });
    expect(instanceSecretProblems({ ...good, JWT_SECRET: '<genera-un-secreto-largo>' })[0]?.reason).toBe('de ejemplo');
    expect(instanceSecretProblems({ ...good, JWT_SECRET: 'Zq81mPx04LwT9' })[0]).toEqual({ variable: 'JWT_SECRET', reason: 'corta' }); // gitleaks:allow (ficticio)
    expect(instanceSecretProblems({ ...good, DATABASE_URL: 'postgresql://app:<cambia>@db:5432/app' })[0]?.reason).toBe('de ejemplo');
    expect(instanceSecretProblems({ ...good, DATABASE_URL: 'postgresql://app:short@db:5432/app' })[0]?.reason).toBe('corta');
    expect(instanceSecretProblems({ ...good, DATABASE_URL: 'postgresql://app:ab/cd+ef==@db:5432/app' })).toEqual([]); // no legible como URL: no se juzga
    const secret = 'Zq81mPx04LwT9'; // gitleaks:allow (ficticio)
    expect(() => assertInstanceSecrets({ ...good, JWT_SECRET: secret })).toThrow(/JWT_SECRET: corta/);
    try {
      assertInstanceSecrets({ ...good, JWT_SECRET: secret });
    } catch (e) {
      expect((e as Error).message).not.toContain(secret);
    }
  });
});
