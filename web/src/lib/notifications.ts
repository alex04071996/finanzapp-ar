import { useSyncExternalStore } from 'react';
import { BriefcaseBusiness, CalendarClock, ChartPie, CircleAlert, CirclePause, Coins, Gift, Info, MonitorSmartphone, RepeatIcon, ShieldAlert, Sparkles, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { Notification, NotificationType } from '@finanzapp/contracts';
import { NOTIFICATION_ROUTE, metaOf } from './labels';

// Icono y tono por tipo (maqueta: aviso ámbar, información azul, positivo verde).
// El color acompaña a un icono y a un texto: nunca es la única señal.
export const NOTIFICATION_ICONS: Record<NotificationType, { icon: LucideIcon; color: string }> = {
  credit_payment_reminder: { icon: TriangleAlert, color: 'var(--warning)' },
  monthly_cut_reminder: { icon: CircleAlert, color: 'var(--warning)' },
  cut_off_proximity_check: { icon: Info, color: 'var(--series-1)' },
  post_payment_reconciliation: { icon: Info, color: 'var(--series-1)' },
  sub_account_created: { icon: Gift, color: 'var(--positive)' },
  security_setup_required: { icon: ShieldAlert, color: 'var(--warning)' },
  recurring_auto_failed: { icon: RepeatIcon, color: 'var(--warning)' }, // Fase 8a-1
  recurring_paused: { icon: CirclePause, color: 'var(--warning)' },
  budget_threshold: { icon: ChartPie, color: 'var(--warning)' }, // Fase 8a-2
  term_investment_maturity: { icon: CalendarClock, color: 'var(--series-1)' }, // Fase 10a-1
  dividend_due: { icon: Coins, color: 'var(--series-1)' }, // Fase 10b-1
  price_sync_failed: { icon: TriangleAlert, color: 'var(--warning)' }, // Fase 10b-1.1
  job_payment_due: { icon: BriefcaseBusiness, color: 'var(--series-1)' }, // Fase 11-1
  recurring_suggestions: { icon: Sparkles, color: 'var(--series-1)' }, // Fase 12-3
  session_compromised: { icon: ShieldAlert, color: 'var(--warning)' }, // Fase 13-2 (N-2)
  new_device_login: { icon: MonitorSmartphone, color: 'var(--warning)' }, // Fase 13-2 (M-1)
  login_attempts_warning: { icon: ShieldAlert, color: 'var(--warning)' }, // Fase 13-2 (N-1)
};

// Fix C1: un tipo de alerta nuevo (servidor más nuevo) usa un ícono neutro.
export const notificationIcon = (type: string): { icon: LucideIcon; color: string } =>
  metaOf(NOTIFICATION_ICONS, type, { icon: Info, color: 'var(--series-1)' });

// Destino de una alerta (Fase 3c-4): la tarjeta o la cuenta exacta si la alerta
// la referencia; si no, la sección donde se resuelve.
export type NotificationTarget =
  | { to: '/credit/$cardId'; params: { cardId: string } }
  | { to: '/debit/$accountId'; params: { accountId: string } }
  | { to: '/investments/$investmentId'; params: { investmentId: string } }
  | { to: '/investments'; search: { tab: 'brokers'; dividend: string } }
  | { to: (typeof NOTIFICATION_ROUTE)[NotificationType] | '/' };

export function notificationTarget(n: Pick<Notification, 'type' | 'reference_id' | 'reference_type'>): NotificationTarget {
  if (n.reference_id && n.reference_type === 'credit_card') return { to: '/credit/$cardId', params: { cardId: n.reference_id } };
  if (n.reference_id && n.reference_type === 'debit_account') return { to: '/debit/$accountId', params: { accountId: n.reference_id } };
  // Fase 10a-1: vencimiento → el detalle de la inversión.
  if (n.reference_id && n.reference_type === 'term_investment') return { to: '/investments/$investmentId', params: { investmentId: n.reference_id } };
  // Fase 10b-1: dividendo esperado → Bolsa con su confirmación abierta.
  if (n.reference_id && n.reference_type === 'broker_dividend') return { to: '/investments', search: { tab: 'brokers', dividend: n.reference_id } };
  // Fix C1: tipo nuevo → al Resumen.
  return { to: metaOf<(typeof NOTIFICATION_ROUTE)[NotificationType] | '/'>(NOTIFICATION_ROUTE, n.type, '/') };
}

// "Hace 5 min", "Hace 3 h", "Ayer", "Hace 4 días", o la fecha.
export function relativeTime(iso: string, now = new Date()): string {
  const diff = Math.max(0, now.getTime() - new Date(iso).getTime());
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'Ahora';
  if (min < 60) return `Hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `Hace ${h} h`;
  const d = Math.floor(h / 24);
  if (d === 1) return 'Ayer';
  if (d < 7) return `Hace ${d} días`;
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

// Estado abierto/cerrado del panel de la campana (lo abre también el bloque
// "Alertas" del Resumen con "Ver todas").
let open = false;
const listeners = new Set<() => void>();
export function setAlertsPanelOpen(next: boolean): void {
  open = next;
  for (const l of listeners) l();
}
export function useAlertsPanelOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
  );
}
