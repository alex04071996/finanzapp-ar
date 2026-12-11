import { Text, View } from 'react-native';
import type { TermInvestment } from '@finanzapp/contracts';
import { TERM_STATUS_LABELS, TERM_TYPE_LABELS } from '@/constants/categoryLabels';
import { formatCurrency, formatDate } from '@/lib/format';
import { labelOf } from '@/lib/labelOf';

// Fase 10a-1 — inversiones a plazo en el móvil (solo lectura; se gestionan en la web).

export const termTypeLabel = (t: string) => labelOf(TERM_TYPE_LABELS, t, 'Inversión');
export const termStatusLabel = (s: string) => labelOf(TERM_STATUS_LABELS, s, s);

/** Plazo transcurrido (0–100). */
export function termProgress(t: Pick<TermInvestment, 'estimate'>): number {
  const { days_total, days_elapsed } = t.estimate;
  return days_total > 0 ? Math.max(0, Math.min(100, Math.round((days_elapsed / days_total) * 100))) : 0;
}

/** Días de `today` a `date` (YYYY-MM-DD; el paquete pudo guardarse días atrás). */
const daysTo = (today: string, date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

/** Texto del vencimiento con la fecha del teléfono: vencida (⚠ + texto), hoy o en N días. */
export function maturityText(t: Pick<TermInvestment, 'maturity_date' | 'status'>, today: string): { text: string; overdue: boolean } {
  const n = daysTo(today, t.maturity_date);
  if (t.status === 'active' && n < 0) return { text: `⚠ Venció el ${formatDate(t.maturity_date)}: regístrala en la web`, overdue: true };
  if (n === 0) return { text: 'Vence hoy', overdue: false };
  return { text: `Vence el ${formatDate(t.maturity_date)} (en ${n} ${n === 1 ? 'día' : 'días'})`, overdue: false };
}

/** Resultado de una cerrada: signo y texto (no solo color). */
export function resultText(t: Pick<TermInvestment, 'result'>): string | null {
  if (t.result === null) return null;
  const r = Number(t.result);
  return r < 0 ? `↓ Pérdida −${formatCurrency(String(-r))}` : `↑ Rendimiento +${formatCurrency(t.result)}`;
}

/** Vencimientos de las activas dentro de `days` días (o ya vencidas), del más próximo. */
export function upcomingMaturities(items: TermInvestment[], today: string, days = 30): TermInvestment[] {
  return items.filter((i) => i.status === 'active' && daysTo(today, i.maturity_date) <= days).sort((a, b) => a.maturity_date.localeCompare(b.maturity_date));
}

/**
 * Fase 10b: junto a la LIQUIDEZ NETA (débito + ahorro con rendimiento − tarjetas), lo
 * invertido que ya no entra en ella (a plazo y bolsa; null si no hay nada).
 */
export function liquidityNote(l: { term: string; brokers?: string } | null | undefined): string | null {
  if (!l) return null;
  const term = Number(l.term);
  const brokers = Number(l.brokers ?? 0);
  if (term <= 0 && brokers <= 0) return null;
  const parts = [term > 0 ? `a plazo ${formatCurrency(l.term)}` : '', brokers > 0 ? `bolsa ${formatCurrency(l.brokers!)}` : ''].filter(Boolean);
  return `Invertido aparte: ${parts.join(' · ')} (en el patrimonio total)`;
}

export function InvestmentRow({ t, today }: { t: TermInvestment; today: string }) {
  const m = maturityText(t, today);
  const pct = termProgress(t);
  return (
    <View className="py-2" accessible accessibilityLabel={`${t.institution}: ${formatCurrency(t.amount)}. ${m.text}`}>
      <View className="flex-row items-center justify-between">
        <Text className="flex-1 pr-2 text-sm font-medium text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {t.institution}
          <Text className="text-xs font-normal text-gray-500 dark:text-gray-400"> · {termTypeLabel(t.type)}</Text>
        </Text>
        <Text className="text-sm font-semibold text-gray-900 dark:text-gray-100">{formatCurrency(t.amount)}</Text>
      </View>
      {t.status === 'active' ? (
        <>
          <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <View className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </View>
          <Text className={`mt-1 text-xs ${m.overdue ? 'font-semibold text-yellow-800 dark:text-yellow-300' : 'text-gray-500 dark:text-gray-400'}`}>{m.text}</Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            Al vencer {formatCurrency(t.estimate.expected_total)} (estimado)
          </Text>
        </>
      ) : (
        <Text className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {termStatusLabel(t.status)} el {t.closed_at ? formatDate(t.closed_at) : '—'} · {resultText(t)}
        </Text>
      )}
    </View>
  );
}

/** Fecha civil del teléfono (YYYY-MM-DD). */
export function phoneToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
