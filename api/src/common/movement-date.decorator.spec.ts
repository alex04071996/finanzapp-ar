import { validateSync } from 'class-validator';
import { IsMovementDate } from './movement-date.decorator';

class Fixture {
  @IsMovementDate()
  date!: string;
}

function errorsFor(value: unknown): number {
  const f = new Fixture();
  (f as unknown as { date: unknown }).date = value;
  return validateSync(f).length;
}

describe('IsMovementDate (L-3, Fase 13-2)', () => {
  it('acepta una fecha dentro del rango', () => {
    expect(errorsFor('2024-06-15')).toBe(0);
  });

  it('acepta exactamente el mínimo (2000-01-01)', () => {
    expect(errorsFor('2000-01-01')).toBe(0);
  });

  it('rechaza una fecha anterior a 2000-01-01', () => {
    expect(errorsFor('1999-12-31')).toBe(1);
  });

  it('acepta una fecha futura dentro de 5 años', () => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() + 4);
    expect(errorsFor(d.toISOString().slice(0, 10))).toBe(0);
  });

  it('rechaza una fecha más de 5 años en el futuro', () => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() + 6);
    expect(errorsFor(d.toISOString().slice(0, 10))).toBe(1);
  });

  it('rechaza un formato inválido', () => {
    expect(errorsFor('15/06/2024')).toBe(1);
    expect(errorsFor('2024-6-15')).toBe(1);
  });

  it('rechaza un valor que no es string', () => {
    expect(errorsFor(20240615)).toBe(1);
  });
});
