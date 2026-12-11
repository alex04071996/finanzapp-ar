import {
  civilDayStartInstant,
  civilMinutesOfDay,
  civilToday,
  DEFAULT_TIME_ZONE,
  getAppTimeZone,
  isValidTimeZone,
  parseCivilDateOnly,
  setAppTimeZone,
  toCivilDate,
  zoneOffsetMinutes,
} from './timezone';

// Fase 13-1 — fechas civiles en la zona IANA de la instancia (con horario de verano).
afterEach(() => setAppTimeZone(DEFAULT_TIME_ZONE));

describe('zona de la instancia', () => {
  it('por omisión America/Mexico_City; zona inválida → error y se conserva la anterior', () => {
    expect(getAppTimeZone()).toBe('America/Mexico_City');
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(() => setAppTimeZone('Mars/Olympus')).toThrow('Zona horaria inválida');
    expect(getAppTimeZone()).toBe('America/Mexico_City');
  });

  it('México (sin horario de verano desde 2022) da lo mismo que el UTC-6 fijo anterior', () => {
    for (const tz of ['America/Mexico_City', 'America/Monterrey']) {
      setAppTimeZone(tz);
      expect(zoneOffsetMinutes(new Date('2026-07-01T12:00:00Z'))).toBe(-360);
      expect(zoneOffsetMinutes(new Date('2026-12-01T12:00:00Z'))).toBe(-360);
      // 05:59 UTC = 23:59 del día anterior; 06:00 UTC = 00:00.
      expect(civilToday(new Date('2026-12-05T05:59:00Z'))).toEqual(parseCivilDateOnly('2026-12-04'));
      expect(civilToday(new Date('2026-12-05T06:00:00Z'))).toEqual(parseCivilDateOnly('2026-12-05'));
      expect(civilDayStartInstant(parseCivilDateOnly('2026-12-05')).toISOString()).toBe('2026-12-05T06:00:00.000Z');
      expect(civilMinutesOfDay(new Date('2026-12-05T06:01:00Z'))).toBe(1);
    }
  });

  it('una zona con horario de verano cambia de desfase y de inicio del día', () => {
    setAppTimeZone('America/New_York');
    expect(zoneOffsetMinutes(new Date('2026-01-15T12:00:00Z'))).toBe(-300);
    expect(zoneOffsetMinutes(new Date('2026-07-15T12:00:00Z'))).toBe(-240);
    expect(civilDayStartInstant(parseCivilDateOnly('2026-01-15')).toISOString()).toBe('2026-01-15T05:00:00.000Z');
    expect(civilDayStartInstant(parseCivilDateOnly('2026-07-15')).toISOString()).toBe('2026-07-15T04:00:00.000Z');
    // Día del cambio (8 de marzo de 2026, 02:00 → 03:00): el día empieza con el desfase de invierno.
    expect(civilDayStartInstant(parseCivilDateOnly('2026-03-08')).toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(toCivilDate(new Date('2026-03-08T06:59:00Z'))).toEqual({ year: 2026, month: 2, day: 8 });
    expect(toCivilDate(new Date('2026-03-09T03:59:00Z'))).toEqual({ year: 2026, month: 2, day: 8 }); // 23:59 EDT
    expect(toCivilDate(new Date('2026-03-09T04:00:00Z'))).toEqual({ year: 2026, month: 2, day: 9 });
  });

  it('una zona al este de UTC (Madrid) adelanta la fecha civil', () => {
    setAppTimeZone('Europe/Madrid');
    expect(civilToday(new Date('2026-12-04T23:30:00Z'))).toEqual(parseCivilDateOnly('2026-12-05'));
    expect(civilDayStartInstant(parseCivilDateOnly('2026-12-05')).toISOString()).toBe('2026-12-04T23:00:00.000Z');
  });
});
