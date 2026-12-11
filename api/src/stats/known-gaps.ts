import type { StatsDataGap } from '@finanzapp/contracts';

// Fase 7a-2 / 13-1 — huecos CONOCIDOS en los datos del usuario (tabla stats_known_gaps; antes
// una lista fija en el código). Se muestran como aviso en los meses que tocan y en el Excel.
export function gapsTouching(gaps: readonly StatsDataGap[], from: string, to: string): StatsDataGap[] {
  return gaps.filter((g) => g.from <= to && g.to >= from);
}
