import { describe, expect, it } from 'vitest';
import { DEVICE_ID_KEY, getDeviceId } from './device-id';

describe('device_id del navegador (Fase 4)', () => {
  it('se genera una vez y se reutiliza', () => {
    localStorage.removeItem(DEVICE_ID_KEY);
    const a = getDeviceId();
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(getDeviceId()).toBe(a);
  });
  it('un valor inválido se reemplaza; sin almacenamiento → undefined', () => {
    localStorage.setItem(DEVICE_ID_KEY, 'no-es-uuid');
    expect(getDeviceId()).not.toBe('no-es-uuid');
    expect(
      getDeviceId({
        getItem: () => {
          throw new Error('bloqueado');
        },
        setItem: () => {},
      }),
    ).toBeUndefined();
  });
});
