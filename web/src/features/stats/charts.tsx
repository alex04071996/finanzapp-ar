import { useState, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
  type TooltipValueType,
} from 'recharts';
import type { StatsTrendResponse } from '@finanzapp/contracts';
import { capitalize, monthName, monthShort, type Formatters } from '@/lib/format';
import { niceTicks } from '@/features/resumen/AccountsChart';
import { Block } from '@/features/resumen/Block';
import { catColor, statsLabel } from './categories';
import { useNoTabStops } from './useNoTabStops';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-2 — gráficas de Estadísticas (Recharts, un solo eje en pesos). Cada
// una con "Ver como tabla" (los MISMOS números), leyenda y tooltip; el color
// nunca es la única señal. Meses parciales (en curso) y con huecos se marcan.
// ─────────────────────────────────────────────────────────────────────────

/** "nov 26" */
export const monthLabel = (m: string) => `${monthShort(`${m}-01`)} ${m.slice(2, 4)}`;
/** "Noviembre 2026" */
export const monthLong = (m: string) => `${capitalize(monthName(m))} ${m.slice(0, 4)}`;

export interface Series {
  key: string;
  label: string;
  color: string;
}

// Bloque con alternativa de tabla.
export function ChartBlock({
  title,
  className,
  table,
  children,
  note,
}: {
  title: string;
  className?: string;
  table: ReactNode;
  children: ReactNode;
  note?: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Block
      title={title}
      className={className}
      action={
        <button
          type="button"
          aria-pressed={asTable}
          onClick={() => setAsTable((v) => !v)}
          className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-link hover:underline"
        >
          {asTable ? 'Ver como gráfica' : 'Ver como tabla'}
        </button>
      }
    >
      {asTable ? table : children}
      {note}
    </Block>
  );
}

export function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4.5 gap-y-1.5 text-[0.8125rem] text-muted-foreground" aria-label="Leyenda">
      {series.map((s) => (
        <li key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: s.color }} />
          {s.label}
        </li>
      ))}
    </ul>
  );
}

function StatsTooltip({
  active,
  payload,
  label,
  fmt,
  labels,
  total,
}: TooltipContentProps<TooltipValueType, string | number> & {
  fmt: Formatters;
  labels: Map<string, string>;
  total?: (month: string) => string | null;
}) {
  if (!active || !payload?.length) return null;
  const month = String(label);
  const rows = payload.filter((p) => typeof p.value === 'number');
  const t = total?.(month);
  return (
    <div className="rounded-small border border-border bg-popover px-3 py-2 text-[0.8125rem] shadow-md">
      <p className="mb-1 font-semibold text-foreground">{monthLong(month)}</p>
      <ul className="flex flex-col gap-0.5">
        {[...rows].reverse().map((p) => (
          <li key={String(p.dataKey)} className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: p.color }} />
            <span className="text-muted-foreground">{labels.get(String(p.dataKey))}</span>
            <span className="num ml-auto pl-3 font-semibold text-foreground">{fmt.money(Number(p.value))}</span>
          </li>
        ))}
      </ul>
      {t && (
        <p className="mt-1 flex justify-between gap-3 border-t border-border pt-1 font-semibold text-foreground">
          <span>Total</span>
          <span className="num">{fmt.money(t)}</span>
        </p>
      )}
    </div>
  );
}

export const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };

// Dominio "limpio" que incluye negativos (ahorro): pasos de niceTicks a ambos lados.
export function yDomain(values: number[]): { ticks: number[]; domain: [number, number] } {
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const up = niceTicks(max);
  if (min >= 0) return { ticks: up, domain: [0, up[up.length - 1]!] };
  const step = up.length > 1 ? up[1]! : niceTicks(-min)[1]!;
  const down: number[] = [];
  for (let v = -step; v > min - step; v -= step) down.unshift(v);
  const ticks = [...down, ...up];
  return { ticks, domain: [ticks[0]!, ticks[ticks.length - 1]!] };
}

// ── Columnas apiladas (tendencia por categoría; crédito vs débito) ──
export function StackedMonths({
  points,
  series,
  values,
  fmt,
  ariaLabel,
  height = 'h-72',
}: {
  points: { month: string; total: string }[];
  series: Series[];
  values: (key: string, i: number) => number;
  fmt: Formatters;
  ariaLabel: string;
  height?: string;
}) {
  const ref = useNoTabStops<HTMLDivElement>();
  const rows = points.map((p, i) => Object.fromEntries([['month', p.month], ...series.map((s) => [s.key, values(s.key, i)])]));
  const totals = new Map(points.map((p) => [p.month, p.total]));
  const { ticks, domain } = yDomain(points.map((p) => Number(p.total)));
  const labels = new Map(series.map((s) => [s.key, s.label]));
  return (
    <figure className="m-0 flex flex-col gap-3">
      <Legend series={series} />
      <div ref={ref} className={height} role="img" aria-label={ariaLabel}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false} barCategoryGap="22%">
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="month" tickFormatter={monthLabel} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
            <YAxis domain={domain} ticks={ticks} tickFormatter={(v: number) => fmt.compact(v)} tick={axisTick} axisLine={false} tickLine={false} width={56} />
            <Tooltip
              cursor={{ fill: 'var(--muted)', opacity: 0.5 }}
              content={(props) => <StatsTooltip {...props} fmt={fmt} labels={labels} total={(m) => totals.get(m) ?? null} />}
            />
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="a"
                fill={s.color}
                stroke="var(--card)"
                strokeWidth={1}
                radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

// ── Ingresos vs gastos (columnas) con la línea de ahorro, mismo eje ──
export function IncomeExpenseChart({ data, fmt }: { data: StatsTrendResponse; fmt: Formatters }) {
  const ref = useNoTabStops<HTMLDivElement>();
  const rows = data.points.map((p) => ({ month: p.month, income: Number(p.income), expense: Number(p.expense), savings: Number(p.savings) }));
  const { ticks, domain } = yDomain(rows.flatMap((r) => [r.income, r.expense, r.savings]));
  const series: Series[] = [
    { key: 'income', label: 'Ingresos', color: 'var(--stat-income)' },
    { key: 'expense', label: 'Gastos', color: 'var(--stat-expense)' },
    { key: 'savings', label: 'Ahorro (ingresos − gastos)', color: 'var(--stat-savings)' },
  ];
  const labels = new Map(series.map((s) => [s.key, s.label]));
  const last = data.points[data.points.length - 1];
  const aria =
    `Ingresos, gastos y ahorro por mes de ${monthLong(data.from)} a ${monthLong(data.to)}.` +
    (last ? ` ${monthLong(last.month)}: ingresos ${fmt.money(last.income)}, gastos ${fmt.money(last.expense)}, ahorro ${fmt.money(last.savings)}.` : '');
  return (
    <figure className="m-0 flex flex-col gap-3">
      <Legend series={series} />
      <div ref={ref} className="h-72" role="img" aria-label={aria}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false} barGap={2} barCategoryGap="24%">
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="month" tickFormatter={monthLabel} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
            <YAxis domain={domain} ticks={ticks} tickFormatter={(v: number) => fmt.compact(v)} tick={axisTick} axisLine={false} tickLine={false} width={56} />
            <ReferenceLine y={0} stroke="var(--muted-foreground)" />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.5 }} content={(props) => <StatsTooltip {...props} fmt={fmt} labels={labels} />} />
            <Bar dataKey="income" fill="var(--stat-income)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="expense" fill="var(--stat-expense)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Line
              dataKey="savings"
              type="linear"
              stroke="var(--stat-savings)"
              strokeWidth={2}
              dot={{ r: 4, fill: 'var(--stat-savings)', stroke: 'var(--card)', strokeWidth: 2 }}
              activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

// Recorta la ventana al primer mes con datos (sin meses vacíos al inicio).
export function trimTrend(t: StatsTrendResponse, first: string | null): StatsTrendResponse {
  const start = first ? t.points.findIndex((p) => p.month >= first) : 0;
  if (start <= 0) return t;
  return {
    ...t,
    from: t.points[start]!.month,
    points: t.points.slice(start),
    by_category: t.by_category.map((s) => ({ ...s, values: s.values.slice(start) })),
  };
}

// Tendencia por categoría (5 principales + Otras), columnas apiladas.
export function categorySeries(data: StatsTrendResponse): Series[] {
  return data.by_category.map((s) => ({ key: s.key, label: statsLabel(s.key), color: catColor(s.key) }));
}

// ── Tabla genérica "Ver como tabla": filas = meses (reciente primero) ──
export function MonthsTable({
  caption,
  months,
  columns,
  partial,
  gap,
  fmt,
}: {
  caption: string;
  months: string[];
  columns: { label: string; values: (string | null)[]; strong?: boolean }[];
  partial?: (m: string) => boolean;
  gap?: (m: string) => boolean;
  fmt: Formatters;
}) {
  const order = months.map((m, i) => ({ m, i })).reverse();
  return (
    <div className="max-h-80 overflow-auto rounded-small border border-border" tabIndex={0} aria-label={`${caption} (desplazable)`}>
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}, del mes más reciente al más antiguo</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-semibold">MES</th>
            {columns.map((c) => (
              <th key={c.label} scope="col" className="px-3 py-2 text-right font-semibold uppercase">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {order.map(({ m, i }) => (
            <tr key={m} className="border-t border-border">
              <th scope="row" className="px-3 py-2 text-left font-normal whitespace-nowrap text-muted-foreground">
                {monthLong(m)}
                {partial?.(m) ? ' (en curso)' : ''}
                {gap?.(m) ? ' *' : ''}
              </th>
              {columns.map((c) => (
                <td key={c.label} className={`num px-3 py-2 text-right ${c.strong ? 'font-semibold' : ''}`}>
                  {c.values[i] === null || c.values[i] === undefined ? '—' : fmt.money(c.values[i]!)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
