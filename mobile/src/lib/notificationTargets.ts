import type { ReadByReferenceRequest, ScheduledEventTarget } from '@finanzapp/contracts';

// Pantalla de destino al tocar una notificación.
export function routeForTarget(target: unknown): string | null {
  const t = target as Partial<ScheduledEventTarget> | undefined;
  if (t?.screen === 'credit_card') return t.id ? `/credit/${t.id}` : '/credit';
  if (t?.screen === 'monthly_cut') return '/debit/period/close';
  // Fase 10a-1: vencimiento de una inversión a plazo → su detalle.
  if (t?.screen === 'investment') return t.id ? `/investments/${encodeURIComponent(t.id)}` : '/investments';
  // Fase 8a-1: ocurrencia recurrente → su confirmación prellenada.
  if (t?.screen === 'recurring' && t.id && t.date) return `/recurring/confirm?template=${encodeURIComponent(t.id)}&date=${encodeURIComponent(t.date)}`;
  // Fase 10b-1: dividendo esperado → su confirmación (id = clave casa:emisora:mes).
  if (t?.screen === 'dividend' && t.id) return `/recurring/dividend?key=${encodeURIComponent(t.id)}`;
  // Fase 11-1: cobro esperado de un trabajo → su detalle.
  if (t?.screen === 'job' && t.id) return `/income/${encodeURIComponent(t.id)}`;
  return null;
}

// Fase 12-1 — alerta del panel que corresponde al aviso tocado (si la trae): se marca leída.
// Avisos programados antes de la 1.21.0 no la traen (null).
export function alertRefOf(data: unknown): ReadByReferenceRequest | null {
  const a = (data as { alert?: unknown } | null | undefined)?.alert as Partial<ReadByReferenceRequest> | null | undefined;
  if (!a || typeof a.type !== 'string' || typeof a.reference_id !== 'string' || !a.reference_id) return null;
  return { type: a.type, reference_id: a.reference_id };
}
