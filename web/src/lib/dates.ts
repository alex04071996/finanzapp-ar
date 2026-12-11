import { useQuery } from '@tanstack/react-query';
import { configQuery } from './queries';

// Fecha civil de HOY ("YYYY-MM-DD") en la zona horaria de la instancia
// (instance_config.timezone). Mientras carga la config: America/Mexico_City.
export function todayIn(timeZone = 'America/Mexico_City', now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}

export function useToday(): string {
  const { data } = useQuery(configQuery());
  return todayIn(data?.timezone);
}

/** "21/11/2026" */
export const dmy = (isoDay: string) => `${isoDay.slice(8, 10)}/${isoDay.slice(5, 7)}/${isoDay.slice(0, 4)}`;

/** Instante ISO (timestamp) → "dd/mm/aaaa" en su fecha CIVIL de la instancia (no la UTC). */
export function dmyInstant(iso: string, timeZone?: string): string {
  return dmy(todayIn(timeZone, new Date(iso)));
}
