import { JOB_KIND_LABELS } from '@/constants/categoryLabels';
import { labelOf } from '@/lib/labelOf';

// Fase 11-1 — vista previa de un cobro con factura en el móvil (las cifras
// guardadas las calcula el servidor). En centavos enteros: sin errores de flotante.
//   neto = subtotal + IVA − ret. ISR − ret. IVA; IVA neto por pagar = IVA − ret. IVA;
//   ingreso = neto − IVA neto por pagar; cubre = subtotal + IVA.
export const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
export const clean = (s: string) => s.replace(/,/g, '').trim();
const c = (s: string) => Math.round(Number(clean(s || '0')) * 100);
const f = (n: number) => (n / 100).toFixed(2);

export interface BreakdownInput {
  subtotal: string;
  vat: string;
  isr: string;
  vatWithheld: string;
}

export function breakdownPreview(b: BreakdownInput): { net: string; vatPayable: string; income: string; covered: string } | null {
  if (!MONEY.test(clean(b.subtotal)) || Number(clean(b.subtotal)) <= 0) return null;
  for (const v of [b.vat, b.isr, b.vatWithheld]) if (v && !MONEY.test(clean(v))) return null;
  const net = c(b.subtotal) + c(b.vat) - c(b.isr) - c(b.vatWithheld);
  const vatPayable = c(b.vat) - c(b.vatWithheld);
  return { net: f(net), vatPayable: f(vatPayable), income: f(net - vatPayable), covered: f(c(b.subtotal) + c(b.vat)) };
}

/** IVA del 16 % del subtotal (sugerencia editable). */
export const suggestVat = (subtotal: string) => (MONEY.test(clean(subtotal)) ? f(Math.round(c(subtotal) * 0.16)) : '');

export const breakdownBody = (b: BreakdownInput) => ({
  subtotal: Number(clean(b.subtotal)),
  vat: Number(clean(b.vat || '0')),
  isr_withheld: Number(clean(b.isr || '0')),
  vat_withheld: Number(clean(b.vatWithheld || '0')),
});

/** Desglose de un pendiente (para editarlo). */
export function breakdownFromBody(v: unknown): BreakdownInput | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'number' ? String(o[k]) : '');
  return { subtotal: s('subtotal'), vat: s('vat'), isr: s('isr_withheld'), vatWithheld: s('vat_withheld') };
}

export const toCentsStr = c;

/** Avance cubierto (0–100) de un trabajo. */
export function coveredPct(j: { covered: string; agreed_amount: string }): number {
  const a = Number(j.agreed_amount);
  return a > 0 ? Math.min(100, Math.round((Number(j.covered) / a) * 100)) : 0;
}

// ── Fase 11-2: tipo (servicio | artículo) y origen (texto libre) ──

/** Origen como se manda: espacios colapsados, recortado y ≤ 60; vacío = sin origen (null). */
export function cleanOrigin(v: string): string | null {
  const o = v.replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return o || null;
}

/**
 * Sugerencias de origen mientras se escribe (no hay `datalist` en React Native):
 * los ya usados (del paquete o del servidor) y los de ventas en la cola, sin repetir
 * mayúsculas, que contengan lo escrito; nada si ya coincide exacto. Máximo `max`.
 */
export function originSuggestions(known: readonly (string | null | undefined)[], typed: string, max = 6): string[] {
  const t = typed.replace(/\s+/g, ' ').trim().toLocaleLowerCase('es');
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of known) {
    const o = raw ? cleanOrigin(raw) : null;
    if (!o) continue;
    const k = o.toLocaleLowerCase('es');
    if (seen.has(k)) continue;
    seen.add(k);
    if (k === t) return []; // ya escrito tal cual
    if (!t || k.includes(t)) out.push(o);
  }
  return out.slice(0, max);
}

/** "Artículo · Mercado Libre" (tipo desconocido → valor crudo; servidores < v1.24.0 → Servicio). */
export function kindOrigin(j: { kind?: string | null; origin?: string | null }): string {
  const k = labelOf(JOB_KIND_LABELS, j.kind ?? 'service');
  return j.origin ? `${k} · ${j.origin}` : k;
}
