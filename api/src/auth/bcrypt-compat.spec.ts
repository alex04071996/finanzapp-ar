import * as bcrypt from 'bcrypt';

// Fase U-1 — un hash $2b$ generado con bcrypt 5.1.1 (fixture de prueba, sin
// datos reales; texto y hash creados para esta prueba) debe validar con la
// versión instalada (bcrypt 6): las contraseñas guardadas siguen sirviendo.
const PLAIN = 'fixture-compat-0be3a6bf6acc';
const HASH_BCRYPT5 = '$2b$12$PcfUHZT8JyxfFxcbtAlchu94TzRY9fLphvavANa.jMVZQnWiw5J0C';

describe('Fase U-1 — compatibilidad de hashes bcrypt', () => {
  it('un hash de bcrypt 5 valida (y rechaza otra cadena)', async () => {
    expect(await bcrypt.compare(PLAIN, HASH_BCRYPT5)).toBe(true);
    expect(await bcrypt.compare(`${PLAIN}x`, HASH_BCRYPT5)).toBe(false);
  });

  it('los hashes nuevos siguen siendo $2b$ con costo 12', async () => {
    const h = await bcrypt.hash('otra-cadena-de-prueba', 12);
    expect(h.startsWith('$2b$12$')).toBe(true);
    expect(await bcrypt.compare('otra-cadena-de-prueba', h)).toBe(true);
  });
});
