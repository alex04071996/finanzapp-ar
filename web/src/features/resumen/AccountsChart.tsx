import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
  type TooltipValueType,
} from 'recharts';
import type { SeriesRange, SummarySeriesResponse } from '@finanzapp/contracts';
import { dayMonth, dayOfMonth, monthShort, useFormatters, type Formatters } from '@/lib/format';
import { seriesQuery } from '@/lib/queries';
import { Block, ErrorState, EmptyState, Skeleton } from './Block';

const RANGES: { value: SeriesRange; label: string }[] = [
  { value: '1m', label: 'Mes' },
  { value: '3m', label: '3 meses' },
  { value: '6m', label: '6 meses' },
  { value: '1y', label: 'Año' },
];

// Paleta categórica en ORDEN FIJO (validada con dataviz/validate_palette:
// separación CVD y contraste OK en ambos temas). El color sigue a la CUENTA, no
// a su posición: se asigna por id ordenado, así un cambio de saldo que reordene
// la leyenda no repinta las líneas. >4 cuentas → las extra en gris neutro.
const PALETTE = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];
const OVERFLOW = 'var(--muted-foreground)';

export function colorByAccount(ids: string[]): Map<string, string> {
  const sorted = [...ids].sort();
  return new Map(sorted.map((id, i) => [id, PALETTE[i] ?? OVERFLOW]));
}

type Row = { date: string } & Record<string, number | null | string>;

// Marcas "limpias" del eje Y (paso 1/2/5 × 10^n, ~4 intervalos desde 0), como
// la maqueta ($0 · $10k · $20k · $30k). Evita marcas automáticas tipo 7 500 que
// el formato compacto redondearía a "$8k" (engañoso).
export function niceTicks(max: number, intervals = 4): number[] {
  if (!(max > 0)) return [0];
  const raw = max / intervals;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw)!;
  const top = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

function toRows(s: SummarySeriesResponse): Row[] {
  return s.dates.map((date, i) => {
    const row: Row = { date };
    for (const a of s.accounts) {
      const v = a.values[i];
      row[a.account_id] = v === null || v === undefined ? null : Number(v);
    }
    return row;
  });
}

// Marcas del eje X: en "Mes" los días 1, 8, 15, 22 y el último (maqueta); en
// rangos largos, el día 1 de cada mes.
function xTicks(s: SummarySeriesResponse): string[] {
  if (s.range === '1m') {
    const last = s.dates[s.dates.length - 1]!;
    return s.dates.filter((d) => [1, 8, 15, 22].includes(dayOfMonth(d)) || d === last);
  }
  return s.dates.filter((d) => dayOfMonth(d) === 1);
}

function ChartTooltip({
  active,
  payload,
  label,
  fmt,
  names,
}: TooltipContentProps<TooltipValueType, string | number> & { fmt: Formatters; names: Map<string, string> }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => typeof p.value === 'number');
  if (!rows.length) return null;
  return (
    <div className="rounded-small border border-border bg-popover px-3 py-2 text-[0.8125rem] shadow-md">
      <p className="mb-1 font-semibold text-foreground">{dayMonth(String(label))}</p>
      <ul className="flex flex-col gap-0.5">
        {rows.map((p) => (
          <li key={String(p.dataKey)} className="flex items-center gap-2">
            <span aria-hidden="true" className="h-0.75 w-3.5 rounded-sm" style={{ background: p.color }} />
            <span className="text-muted-foreground">{names.get(String(p.dataKey))}</span>
            <span className="num ml-auto pl-3 font-semibold text-foreground">{fmt.money(Number(p.value))}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function AccountsChart() {
  const [range, setRange] = useState<SeriesRange>('1m');
  const [asTable, setAsTable] = useState(false); // Fase 3c-1: alternativa accesible
  const fmt = useFormatters();
  const q = useQuery({ ...seriesQuery(range), placeholderData: (prev) => prev });

  const rangePicker = (
    <div role="group" aria-label="Rango" className="flex overflow-hidden rounded-small border border-border">
      {RANGES.map((r, i) => (
        <button
          key={r.value}
          type="button"
          aria-pressed={range === r.value}
          onClick={() => setRange(r.value)}
          className={
            'h-8.5 cursor-pointer px-3.5 text-sm ' +
            (i > 0 ? 'border-l border-border ' : '') +
            (range === r.value ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground')
          }
        >
          {r.label}
        </button>
      ))}
    </div>
  );

  const actions = (
    <div className="flex flex-wrap items-center gap-3">
      <button
        type="button"
        aria-pressed={asTable}
        onClick={() => setAsTable((v) => !v)}
        className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-link hover:underline"
      >
        {asTable ? 'Ver como gráfica' : 'Ver como tabla'}
      </button>
      {rangePicker}
    </div>
  );

  return (
    <Block title="Saldo de cuentas" action={actions} className="flex-[2_1_560px]">
      {q.isPending ? (
        <div role="status" aria-label="Cargando gráfica" className="flex flex-col gap-3">
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-60" />
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.accounts.length === 0 ? (
        <EmptyState>Aún no hay cuentas de débito.</EmptyState>
      ) : asTable ? (
        <SeriesTable data={q.data} fmt={fmt} />
      ) : (
        <ChartBody data={q.data} fmt={fmt} />
      )}
    </Block>
  );
}

function ChartBody({ data, fmt }: { data: SummarySeriesResponse; fmt: Formatters }) {
  const colors = colorByAccount(data.accounts.map((a) => a.account_id));
  const names = new Map(
    data.accounts.map((a) => [
      a.account_id,
      a.deleted ? `${a.name} (eliminada)` : a.archived ? `${a.name} (archivada)` : a.name,
    ]),
  );
  const rows = toRows(data);
  const todayIdx = data.dates.indexOf(data.today);
  const maxValue = Math.max(0, ...data.accounts.flatMap((a) => a.values.map((v) => (v === null ? 0 : Number(v)))));
  const yTicks = niceTicks(maxValue);

  // El contenedor es role="img": sus partes no deben ser paradas de Tab. Chromium
  // enfoca las capas <g> de Recharts 3 aunque no tengan tabindex → se sacan del
  // orden de tabulación (tabindex=-1). El ratón y el tooltip no se afectan.
  const chartRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = chartRef.current;
    if (!root) return;
    const neutralize = () =>
      root.querySelectorAll('svg, g').forEach((el) => {
        if (el.getAttribute('tabindex') !== '-1') el.setAttribute('tabindex', '-1');
      });
    neutralize();
    const mo = new MutationObserver(neutralize);
    mo.observe(root, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);
  const lastValues = data.accounts.map((a) => ({
    name: names.get(a.account_id)!,
    value: a.values[todayIdx] ?? null,
  }));
  const summaryText =
    `Saldo diario de cuentas de débito del ${dayMonth(data.from)} al ${dayMonth(data.to)}. Hoy (${dayMonth(data.today)}): ` +
    lastValues.map((v) => `${v.name} ${v.value === null ? 'sin dato' : fmt.money(v.value)}`).join(', ') +
    '.';

  return (
    <figure className="m-0 flex min-h-0 flex-1 flex-col gap-4">
      <ul className="flex flex-wrap gap-4.5 text-[0.8125rem] text-muted-foreground" aria-label="Leyenda">
        {data.accounts.map((a) => (
          <li key={a.account_id} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.75 w-3.5 rounded-sm" style={{ background: colors.get(a.account_id) }} />
            {names.get(a.account_id)}
          </li>
        ))}
      </ul>
      {/* Mínimo 240px (maqueta); crece para llenar la altura de la fila cuando la
          columna derecha es más alta (sin hueco vacío bajo la gráfica). */}
      <div ref={chartRef} className="min-h-60 flex-1" role="img" aria-label={summaryText}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 18, right: 24, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="date"
              ticks={xTicks(data)}
              tickFormatter={(d: string) => (data.range === '1m' ? dayMonth(d) : monthShort(d))}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              interval={0}
            />
            <YAxis
              domain={[0, yTicks[yTicks.length - 1]!]}
              ticks={yTicks}
              tickFormatter={(v: number) => fmt.compact(v)}
              tick={{ fill: 'var(--muted-foreground)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
              width={56}
            />
            <ReferenceLine
              x={data.today}
              stroke="var(--muted-foreground)"
              strokeDasharray="4 4"
              label={{ value: 'hoy', position: 'top', fill: 'var(--muted-foreground)', fontSize: 12, fontWeight: 600 }}
            />
            <Tooltip
              cursor={{ stroke: 'var(--muted-foreground)', strokeWidth: 1 }}
              content={(props) => <ChartTooltip {...props} fmt={fmt} names={names} />}
            />
            {data.accounts.map((a) => (
              <Line
                key={a.account_id}
                dataKey={a.account_id}
                name={names.get(a.account_id)}
                type="linear"
                stroke={colors.get(a.account_id)}
                strokeWidth={2.5}
                strokeLinejoin="round"
                dot={false}
                activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

// "Ver como tabla" (Fase 3c-1): los MISMOS puntos que la gráfica (misma
// respuesta de /api/summary/series), del día más reciente al más antiguo, hasta
// hoy. Total = totals.debit del mismo punto. Sin dato → "—" (nunca 0).
export function SeriesTable({ data, fmt }: { data: SummarySeriesResponse; fmt: Formatters }) {
  const names = data.accounts.map((a) =>
    a.deleted ? `${a.name} (eliminada)` : a.archived ? `${a.name} (archivada)` : a.name,
  );
  const cell = (v: string | null | undefined) => (v === null || v === undefined ? '—' : fmt.money(v));
  const idx = data.dates
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => d <= data.today && (data.totals.debit[i] !== null || data.accounts.some((a) => a.values[i] !== null)))
    .reverse();
  return (
    <div className="max-h-80 overflow-auto rounded-small border border-border" tabIndex={0} aria-label="Tabla de saldos (desplazable)">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">
          Saldo diario de cuentas de débito del {dayMonth(data.from)} al {dayMonth(data.today)}, del más reciente al más antiguo
        </caption>
        <thead className="sticky top-0 bg-card">
          <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-semibold">FECHA</th>
            {names.map((n, i) => (
              <th key={data.accounts[i]!.account_id} scope="col" className="px-3 py-2 text-right font-semibold">
                {n}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-right font-semibold">TOTAL</th>
          </tr>
        </thead>
        <tbody>
          {idx.map(({ d, i }) => (
            <tr key={d} className="border-t border-border">
              <th scope="row" className="num px-3 py-2 text-left font-normal whitespace-nowrap text-muted-foreground">
                {dayMonth(d)}
                {d === data.today ? ' (hoy)' : ''}
              </th>
              {data.accounts.map((a) => (
                <td key={a.account_id} className="num px-3 py-2 text-right">
                  {cell(a.values[i])}
                </td>
              ))}
              <td className="num px-3 py-2 text-right font-semibold">{cell(data.totals.debit[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
