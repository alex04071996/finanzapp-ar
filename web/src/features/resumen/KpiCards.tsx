import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { CreditCard, ReceiptText, Scale, Wallet, type LucideIcon } from 'lucide-react';
import type { SummaryResponse, SummarySeriesResponse } from '@finanzapp/contracts';
import { capitalize, firstOfNextMonth, monthName, previousMonth, useFormatters, type Formatters } from '@/lib/format';
import { seriesQuery, summaryQuery } from '@/lib/queries';
import { ErrorState, Skeleton } from './Block';
import { Sparkline } from './Sparkline';
import { computeVariation, type Better, type Tone } from './variation';

const TONE_CLASS: Record<Tone, string> = {
  good: 'text-positive',
  bad: 'text-negative',
  neutral: 'text-muted-foreground',
};

interface KpiProps {
  label: string;
  icon: LucideIcon;
  color: string; // token CSS del indicador (--kpi-*)
  value: number;
  base: number | null;
  baseLabel: string;
  better: Better;
  subtext: string;
  spark: (number | null)[];
  // Si no hay base de comparación ("—"): cuándo la habrá (calculado, no fijo).
  pendingNote?: string;
  fmt: Formatters;
}

function Kpi({ label, icon: Icon, color, value, base, baseLabel, better, subtext, spark, pendingNote, fmt }: KpiProps) {
  const variation = computeVariation(value, base, better, fmt, baseLabel);
  return (
    <article className="flex min-w-0 flex-col gap-2.5 rounded-card border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex size-9 items-center justify-center rounded-control"
          style={{ color, background: `color-mix(in srgb, ${color} 16%, transparent)` }}
        >
          <Icon className="size-4.5" />
        </span>
        <h2 className="font-sans text-sm font-medium text-muted-foreground">{label}</h2>
      </div>
      <div className="flex flex-wrap items-baseline gap-2.5">
        <span className="num text-[1.75rem] font-semibold tracking-[-0.01em] text-foreground">{fmt.money(value)}</span>
        {variation ? (
          <span className={cn('num text-[0.8125rem] font-semibold', TONE_CLASS[variation.tone])}>
            <span aria-hidden="true">{variation.text}</span>
            <span className="sr-only">{variation.srLabel}</span>
          </span>
        ) : (
          <span className="num text-[0.8125rem] font-semibold text-muted-foreground">
            <span aria-hidden="true">—</span>
            <span className="sr-only">Sin dato de comparación ({baseLabel})</span>
          </span>
        )}
      </div>
      {!variation && pendingNote && <span className="text-xs text-muted-foreground">{pendingNote}</span>}
      <span className="num text-[0.8125rem] text-muted-foreground">{subtext}</span>
      <Sparkline values={spark} color={color} />
    </article>
  );
}

// Serie numérica hasta HOY (los días futuros se omiten de la mini-gráfica).
function upToToday(s: SummarySeriesResponse | undefined, values: (string | null)[] | undefined): (number | null)[] {
  if (!s || !values) return [];
  const t = s.dates.indexOf(s.today);
  return values.slice(0, t + 1).map((v) => (v === null ? null : Number(v)));
}

// Gasto acumulado del mes día a día (para la mini-gráfica de gastos).
function cumulative(values: (number | null)[]): (number | null)[] {
  let acc = 0;
  return values.map((v) => (v === null ? null : (acc += v)));
}

/**
 * Fase 10b: desglose de la LIQUIDEZ NETA = débito + ahorro con rendimiento − tarjetas (deuda
 * total con cuotas futuras). Lo invertido (a plazo, bolsa) va al patrimonio total.
 */
export function liquidityNotes(s: SummaryResponse, fmt: Formatters): string[] {
  const savings = Number(s.debit.total_investment);
  const cards = fmt.money(s.credit.deuda_total_credito);
  if (savings <= 0) return [`Débito ${fmt.money(s.debit.total_cash)} − tarjetas ${cards}`];
  return [`Débito ${fmt.money(s.debit.total_cash)} + ahorro con rendimiento ${fmt.money(savings)} − tarjetas ${cards}`];
}

/** Préstamos recibidos pendientes y "Por cobrar" (otorgados), aparte de la liquidez neta. */
function loanNotes(s: SummaryResponse, fmt: Formatters): string[] {
  const out: string[] = [];
  if (Number(s.loans?.received_outstanding ?? 0) > 0) out.push(`Préstamos: ${fmt.money(s.loans!.received_outstanding)} pendientes`);
  if (Number(s.loans?.receivable ?? 0) > 0) out.push(`Por cobrar: ${fmt.money(s.loans!.receivable)}`);
  return out;
}

export function kpiModel(s: SummaryResponse, series: SummarySeriesResponse | undefined, fmt: Formatters) {
  const ms = s.month_start;
  const num = (v: string | null | undefined) => (v === null || v === undefined ? null : Number(v));
  const prevMonth = previousMonth(s.snapshot_date);
  const startLabel = 'el inicio de mes';
  // La primera foto mensual CON deuda/neta es la automática del día 1 del mes
  // siguiente (las reconstruidas no la tienen).
  const pendingNote = `Comparación disponible a partir del ${firstOfNextMonth(s.snapshot_date)}`;
  return [
    {
      label: 'Disponible en débito',
      icon: Wallet,
      color: 'var(--kpi-debit)',
      value: Number(s.debit.total_all_accounts),
      base: num(ms?.debit_total),
      baseLabel: startLabel,
      better: 'up' as const,
      pendingNote,
      subtext: ms ? `Inicio de mes: ${fmt.money(ms.debit_total)}` : 'Sin foto de inicio de mes',
      spark: upToToday(series, series?.totals.debit),
    },
    {
      label: 'Deuda total de crédito',
      icon: CreditCard,
      color: 'var(--kpi-debt)',
      value: Number(s.credit.deuda_total_credito),
      base: num(ms?.credit_debt_total),
      baseLabel: startLabel,
      better: 'down' as const,
      pendingNote,
      subtext: `A pagar este periodo: ${fmt.money(s.credit.deuda_a_pagar)}`,
      spark: upToToday(series, series?.totals.credit_debt),
    },
    {
      label: 'Liquidez neta',
      icon: Scale,
      color: 'var(--kpi-net)',
      value: Number(s.net_position),
      base: num(ms?.net_position),
      baseLabel: startLabel,
      better: 'up' as const,
      pendingNote,
      // Fase 9-1/9-2: los préstamos NO entran; se indican aparte. Fase 10b: liquidez neta
      // (= net_position) = débito + ahorro con rendimiento − tarjetas; sin a plazo ni bolsa.
      subtext: [...liquidityNotes(s, fmt), ...loanNotes(s, fmt)].join(' · '),
      spark: upToToday(series, series?.totals.net_position),
    },
    {
      label: 'Gastos del mes (débito)',
      icon: ReceiptText,
      color: 'var(--kpi-expenses)',
      value: Number(s.gastos_debito_mes),
      base: Number(s.gastos_debito_mes_anterior),
      baseLabel: `${monthName(prevMonth)} completo`,
      better: 'down' as const,
      subtext: `${capitalize(monthName(prevMonth))} completo: ${fmt.money(s.gastos_debito_mes_anterior)}`,
      spark: cumulative(upToToday(series, series?.totals.debit_expenses)),
    },
  ];
}

export function KpiCards() {
  const fmt = useFormatters();
  const summary = useQuery(summaryQuery());
  const series = useQuery(seriesQuery('1m'));

  return (
    <section aria-label="Indicadores principales" className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
      {summary.isPending ? (
        Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            role={i === 0 ? 'status' : undefined}
            aria-label={i === 0 ? 'Cargando indicadores' : undefined}
            className="flex flex-col gap-3 rounded-card border border-border bg-card p-5"
          >
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-8 w-36" />
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-10" />
          </div>
        ))
      ) : summary.isError ? (
        <div className="col-span-full rounded-card border border-border bg-card">
          <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
        </div>
      ) : (
        kpiModel(summary.data, series.data, fmt).map((k) => <Kpi key={k.label} {...k} fmt={fmt} />)
      )}
    </section>
  );
}
