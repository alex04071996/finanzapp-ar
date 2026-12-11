import { describe, expect, it } from 'vitest';
import { formatPreview, validatePassword, validateProfile, validateQuestions } from './logic';

const user = { full_name: 'Ana', username: 'admin', email: 'a@b.mx' };

describe('Ajustes — validaciones (Fase 3c-4)', () => {
  it('perfil: solo lo que cambió; usuario o correo cierran las sesiones', () => {
    expect(validateProfile({ full_name: 'Ana', username: 'admin', email: 'a@b.mx' }, user)).toEqual({ ok: true, value: { body: {}, endsSessions: false } });
    expect(validateProfile({ full_name: 'Ana López', username: 'admin', email: 'a@b.mx' }, user)).toEqual({
      ok: true,
      value: { body: { full_name: 'Ana López' }, endsSessions: false },
    });
    expect(validateProfile({ full_name: 'Ana', username: 'ana', email: 'a@b.mx' }, user)).toMatchObject({ ok: true, value: { endsSessions: true } });
    const bad = validateProfile({ full_name: '', username: 'ab', email: 'no-es-correo' }, user);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['email', 'username']);
  });

  it('contraseña: ≥ 12 (Fase 13-1), distinta de la actual, confirmación; sin la actual si es la predeterminada', () => {
    expect(validatePassword({ current: 'vieja123', next: 'nueva-clave-1234', confirm: 'nueva-clave-1234' }, false)).toEqual({
      ok: true,
      value: { current_password: 'vieja123', new_password: 'nueva-clave-1234' },
    });
    expect(validatePassword({ current: '', next: 'nueva-clave-1234', confirm: 'nueva-clave-1234' }, true)).toEqual({ ok: true, value: { new_password: 'nueva-clave-1234' } });
    expect(validatePassword({ current: 'vieja123', next: 'once-chars1', confirm: 'once-chars1' }, false)).toMatchObject({ ok: false });
    const bad = validatePassword({ current: '', next: 'corta', confirm: 'otra' }, false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['confirm', 'current', 'next']);
    expect(validatePassword({ current: 'igual-clave-1234', next: 'igual-clave-1234', confirm: 'igual-clave-1234' }, false)).toMatchObject({ ok: false });
  });

  it('preguntas: 3 distintas con respuesta', () => {
    expect(
      validateQuestions([
        { index: '0', answer: ' Firulais ' },
        { index: '3', answer: 'x' },
        { index: '9', answer: 'y' },
      ]),
    ).toEqual({
      ok: true,
      value: [
        { question_index: 0, answer: 'Firulais' },
        { question_index: 3, answer: 'x' },
        { question_index: 9, answer: 'y' },
      ],
    });
    const dup = validateQuestions([
      { index: '1', answer: 'a' },
      { index: '1', answer: 'b' },
      { index: '', answer: '' },
    ]);
    expect(dup).toEqual({ ok: false, errors: { q1: 'Elige preguntas distintas', q2: 'Elige una pregunta' } });
  });

  it('vista previa del formato', () => {
    expect(formatPreview('MXN', 'es-MX')).toMatch(/\$1,234\.56 · 23\/11\/26/);
    expect(formatPreview('XXX-no', 'es-MX')).toBe('—');
  });
});
