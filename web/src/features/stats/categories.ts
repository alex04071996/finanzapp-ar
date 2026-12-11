import type { StatsExpenseKey, StatsIncomeKey } from '@finanzapp/contracts';
import { categoryLabel } from '@/lib/labels';
import type { MovementsSearch } from '@/features/movements/search';

// Fase 7a-2 — color FIJO por categoría (tokens --cat-* de styles/tokens.css,
// validados en claro y oscuro). El color sigue a la categoría en todas las vistas.
export type StatsKey = StatsExpenseKey | 'OTHER';

const SLUG: Record<StatsExpenseKey, string> = {
  SUPERMERCADO: 'supermercado',
  RESTAURANTES_CAFES: 'restaurantes-cafes',
  TRANSPORTE: 'transporte',
  SALUD_FARMACIA: 'salud-farmacia',
  ENTRETENIMIENTO: 'entretenimiento',
  SUSCRIPCIONES: 'suscripciones',
  HOGAR_SERVICIOS: 'hogar-servicios',
  ROPA_CALZADO: 'ropa-calzado',
  TECNOLOGIA: 'tecnologia',
  VIAJES: 'viajes',
  EDUCACION: 'educacion',
  DEPORTES_BIENESTAR: 'deportes-bienestar',
  INVERSION_AHORRO: 'inversion-ahorro',
  TRANSFERENCIA: 'transferencia',
  COMISIONES_INTERESES: 'comisiones-intereses',
  OTROS: 'otros',
  NONE: 'none',
};

export function catColor(key: StatsKey): string {
  return key === 'OTHER' ? 'var(--cat-other)' : `var(--cat-${SLUG[key] ?? 'other'})`;
}

export function statsLabel(key: StatsKey | StatsIncomeKey): string {
  if (key === 'OTHER') return 'Otras';
  return categoryLabel(key === 'NONE' ? null : key);
}

// Clic en una categoría → Movimientos de ese mes con esa categoría. "Sin
// categoría" se limita a gastos (el filtro también incluye depósitos sin categoría).
export function movementsSearchFor(key: StatsExpenseKey, month: string): MovementsSearch {
  return key === 'NONE'
    ? { range: 'month', month, category: ['NONE'], kind: ['expense'] }
    : { range: 'month', month, category: [key] };
}
