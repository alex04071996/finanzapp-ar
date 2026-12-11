import type { Formatters } from '@/lib/format';

// Variación de un indicador frente a su base (inicio de mes / mes anterior).
// - La FLECHA sigue la dirección real del valor (sube ↑ / baja ↓).
// - El COLOR dice si el cambio es BUENO o MALO para el usuario: que la deuda o
//   el gasto bajen es bueno (verde); que el disponible o la posición neta bajen
//   es malo (rojo). Sin cambio → neutro.
// - El signo del porcentaje SIEMPRE es visible (+/−), y la descripción accesible
//   lo dice en palabras: el color nunca es la única señal.

export type Better = 'up' | 'down';
export type Tone = 'good' | 'bad' | 'neutral';

export interface Variation {
  text: string; // "↑ +0.5%"
  tone: Tone;
  srLabel: string; // "Subió 0.5 % respecto a …, favorable"
}

export function computeVariation(
  current: number,
  base: number | null,
  better: Better,
  fmt: Pick<Formatters, 'signedPct'>,
  baseLabel: string,
): Variation | null {
  if (base === null || !Number.isFinite(base) || base === 0) return null; // "—"
  const pct = ((current - base) / Math.abs(base)) * 100;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) {
    return { text: `→ ${fmt.signedPct(0)}`, tone: 'neutral', srLabel: `Sin cambio respecto a ${baseLabel}` };
  }
  const up = rounded > 0;
  const good = up === (better === 'up');
  return {
    text: `${up ? '↑' : '↓'} ${fmt.signedPct(rounded)}`,
    tone: good ? 'good' : 'bad',
    srLabel: `${up ? 'Subió' : 'Bajó'} ${Math.abs(rounded).toFixed(1)} % respecto a ${baseLabel}, ${good ? 'favorable' : 'desfavorable'}`,
  };
}
