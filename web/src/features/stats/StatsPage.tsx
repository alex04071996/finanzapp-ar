import { useEffect, useId } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { AlertTriangle, Download, Info } from 'lucide-react';
import type { StatsCategoryRow, StatsMonthResponse, StatsReference, StatsTrendResponse } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { statsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { capitalize, monthName, useFormatters, type Formatters } from '@/lib/format';
import { statsMonthQuery, statsTrendQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows, Skeleton } from '@/features/resumen/Block';
import { computeVariation, type Variation } from '@/features/resumen/variation';
import { catColor, movementsSearchFor, statsLabel } from './categories';
import { jobKindLabel } from '@/features/income/logic';
import {
  ChartBlock,
  IncomeExpenseChart,
  MonthsTable,
  StackedMonths,
  categorySeries,
  monthLong,
  trimTrend,
} from './charts';
import { clampMonth, monthEnabled, yearsBetween, type StatsSearch } from './search';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-2 — página Estadísticas. Las DEFINICIONES de gasto e ingreso viven
// solo en el backend (GET /api/stats/*); aquí solo se muestran. Mes en la URL.
// ─────────────────────────────────────────────────────────────────────────

const MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

const num = (v: string | null) => (v === null ? null : Number(v));

function variationFor(cur: string, ref: StatsReference, fmt: Formatters, baseLabel: string): Variation | null {
  return computeVariation(Number(cur), num(ref.amount), 'down', fmt, baseLabel);
}

function VariationChip({ v, label }: { v: Variation | null; label: string }) {
  if (!v) {
    return (
      <span className="text-xs text-muted-foreground">
        <span aria-hidden="true">— </span>
        <span className="sr-only">Sin referencia de </span>
        {label}
      </span>
    );
  }
  const color = v.tone === 'good' ? 'text-positive' : v.tone === 'bad' ? 'text-negative' : 'text-muted-foreground';
  return (
    <span className="text-xs whitespace-nowrap text-muted-foreground">
      <span aria-hidden="true" className={`num font-semibold ${color}`}>
        {v.text}
      </span>
      <span aria-hidden="true"> {label}</span>
      <span className="sr-only">{v.srLabel}</span>
    </span>
  );
}

// ── Selector de mes (mes + año; sin type="month") ──
function MonthPicker({
  month,
  first,
  current,
  onChange,
}: {
  month: string;
  first: string | null;
  current: string;
  onChange: (m: string) => void;
}) {
  const id = useId();
  const year = Number(month.slice(0, 4));
  const years = yearsBetween(first, current);
  const pickYear = (y: number) => {
    // Conserva el mes si existe en ese año; si no, el más cercano permitido.
    const mm = month.slice(5, 7);
    onChange(clampMonth(`${y}-${mm}`, current, first));
  };
  return (
    <div className="grid gap-1.5">
      <span id={`${id}-label`} className="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">
        Mes analizado
      </span>
      <div className="flex gap-2" role="group" aria-labelledby={`${id}-label`}>
        <Select value={month.slice(5, 7)} onValueChange={(mm) => onChange(`${year}-${mm}`)}>
          <SelectTrigger className="h-10 w-36 data-[size=default]:h-10" aria-label="Mes">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {MONTHS.map((mm) => (
              <SelectItem key={mm} value={mm} disabled={!monthEnabled(year, mm, first, current)}>
                {capitalize(monthName(`2000-${mm}`))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={String(year)} onValueChange={(y) => pickYear(Number(y))}>
          <SelectTrigger className="h-10 w-24 data-[size=default]:h-10" aria-label="Año">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

// ── Avisos de calidad de datos ──
function QualityNotices({ data, fmt }: { data: StatsMonthResponse; fmt: Formatters }) {
  const q = data.quality;
  const notices: { key: string; tone: 'warning' | 'info'; body: React.ReactNode }[] = [];
  if (Number(q.uncategorized_amount) > 0) {
    notices.push({
      key: 'none',
      tone: 'warning',
      body: (
        <>
          El <span className="num font-semibold">{q.uncategorized_share}%</span> del gasto de {monthLong(data.month)} (
          <span className="num">{fmt.money(q.uncategorized_amount)}</span>) no tiene categoría: el ranking y las
          tendencias lo muestran como "Sin categoría".{' '}
          <Link to="/movements" search={movementsSearchFor('NONE', data.month)} className="font-medium text-link underline-offset-4 hover:underline">
            Clasificar
          </Link>
        </>
      ),
    });
  }
  for (const g of q.gaps) notices.push({ key: `gap-${g.from}`, tone: 'warning', body: g.message });
  if (Number(q.unregistered_expense) > 0) {
    notices.push({
      key: 'cut',
      tone: 'info',
      body: (
        <>
          El corte mensual registró <span className="num font-semibold">{fmt.money(q.unregistered_expense)}</span> de
          gasto no capturado en movimientos ese mes (no se suma aquí).
        </>
      ),
    });
  }
  if (data.is_partial) notices.push({ key: 'partial', tone: 'info', body: 'Mes en curso: las cifras son hasta hoy.' });
  if (!notices.length) return null;
  return (
    <ul className="flex flex-col gap-2" aria-label="Avisos de calidad de datos">
      {notices.map((n) => (
        <li
          key={n.key}
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${
            n.tone === 'warning' ? 'border-warning/40 bg-warning/10 text-foreground' : 'border-border bg-muted text-muted-foreground'
          }`}
        >
          {n.tone === 'warning' ? (
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          ) : (
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          )}
          <span>{n.body}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Indicadores del mes ──
function Kpi({ label, value, children, tone }: { label: string; value: string; children?: React.ReactNode; tone?: 'negative' }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-card border border-border bg-card px-5 py-4">
      <p className="text-xs font-semibold tracking-[0.04em] text-muted-foreground uppercase">{label}</p>
      <p className={`num font-display text-2xl font-semibold ${tone === 'negative' ? 'text-negative' : 'text-foreground'}`}>{value}</p>
      <div className="flex flex-wrap gap-x-3 gap-y-1">{children}</div>
    </div>
  );
}

function KpiRow({ data, fmt }: { data: StatsMonthResponse; fmt: Formatters }) {
  const t = data.totals;
  const savingsNeg = Number(t.savings) < 0;
  return (
    <div className="grid grid-cols-4 gap-4" role="group" aria-label={`Indicadores de ${monthLong(data.month)}`}>
      <Kpi label="Gasto del mes" value={fmt.money(t.expense)}>
        <VariationChip v={variationFor(t.expense, data.expense_prev, fmt, 'el mes anterior')} label="vs mes anterior" />
        <VariationChip
          v={variationFor(t.expense, data.expense_avg3, fmt, `el promedio de ${data.expense_avg3.months} meses`)}
          label={`vs promedio ${data.expense_avg3.months || 3} m`}
        />
      </Kpi>
      <Kpi label="Ingresos" value={fmt.money(t.income)}>
        <span className="text-xs text-muted-foreground">Depósitos y rendimientos</span>
      </Kpi>
      <Kpi label="Ahorro" value={fmt.money(t.savings)} tone={savingsNeg ? 'negative' : undefined}>
        <span className="text-xs text-muted-foreground">
          {t.savings_rate === null ? 'Sin ingresos este mes' : `${t.savings_rate.replace('-', '−')}% de los ingresos`}
        </span>
      </Kpi>
      <Kpi label="Cashback generado" value={fmt.money(t.cashback)}>
        <span className="text-xs text-muted-foreground">
          Crédito <span className="num">{fmt.money(t.credit_expense)}</span> · Débito{' '}
          <span className="num">{fmt.money(t.debit_expense)}</span>
        </span>
      </Kpi>
    </div>
  );
}

// ── Ranking de categorías (barras horizontales) ──
function CategoryRanking({ data, fmt }: { data: StatsMonthResponse; fmt: Formatters }) {
  const rows = data.categories;
  const max = Math.max(0, ...rows.map((r) => Number(r.amount)));
  const avgLabel = `vs promedio ${data.expense_avg3.months || 3} m`;
  const table = (
    <div className="max-h-[28rem] overflow-auto rounded-small border border-border" tabIndex={0} aria-label="Tabla de gasto por categoría (desplazable)">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Gasto por categoría de {monthLong(data.month)}, de mayor a menor</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="text-left text-xs tracking-[0.04em] text-muted-foreground">
            <th scope="col" className="px-3 py-2 font-semibold">CATEGORÍA</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">MONTO</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">% DEL TOTAL</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">MES ANTERIOR</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">PROMEDIO</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.category} className="border-t border-border">
              <th scope="row" className="px-3 py-2 text-left font-normal">{statsLabel(r.category)}</th>
              <td className="num px-3 py-2 text-right font-semibold">{fmt.money(r.amount)}</td>
              <td className="num px-3 py-2 text-right">{r.share}%</td>
              <td className="num px-3 py-2 text-right">{r.prev.amount === null ? '—' : fmt.money(r.prev.amount)}</td>
              <td className="num px-3 py-2 text-right">{r.avg3.amount === null ? '—' : fmt.money(r.avg3.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border font-semibold">
            <th scope="row" className="px-3 py-2 text-left">Total</th>
            <td className="num px-3 py-2 text-right">{fmt.money(data.totals.expense)}</td>
            <td className="num px-3 py-2 text-right">100%</td>
            <td className="num px-3 py-2 text-right">{data.expense_prev.amount === null ? '—' : fmt.money(data.expense_prev.amount)}</td>
            <td className="num px-3 py-2 text-right">{data.expense_avg3.amount === null ? '—' : fmt.money(data.expense_avg3.amount)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
  return (
    <ChartBlock title={`Gasto por categoría · ${monthLong(data.month)}`} table={table}>
      {rows.length === 0 ? (
        <EmptyState>Sin gasto en {monthLong(data.month)}.</EmptyState>
      ) : (
        <ol className="flex flex-col" aria-label="Ranking de categorías (abre Movimientos filtrados)">
          {rows.map((r) => (
            <RankingRow key={r.category} r={r} max={max} month={data.month} fmt={fmt} avgLabel={avgLabel} />
          ))}
        </ol>
      )}
    </ChartBlock>
  );
}

function RankingRow({ r, max, month, fmt, avgLabel }: { r: StatsCategoryRow; max: number; month: string; fmt: Formatters; avgLabel: string }) {
  const pct = max > 0 ? Math.max(0, (Number(r.amount) / max) * 100) : 0;
  const label = statsLabel(r.category);
  return (
    <li className="border-t border-border first:border-t-0">
      <Link
        to="/movements"
        search={movementsSearchFor(r.category, month)}
        className="group grid min-h-12 grid-cols-[minmax(9rem,13rem)_1fr_auto] items-center gap-x-4 gap-y-1 rounded-small px-2 py-2 hover:bg-muted"
        aria-label={`${label}: ${fmt.money(r.amount)}, ${r.share}% del gasto. Ver movimientos`}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px]" style={{ background: catColor(r.category) }} />
          <span className="truncate group-hover:underline">{label}</span>
        </span>
        <span aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: catColor(r.category) }} />
        </span>
        <span className="flex items-baseline gap-3 justify-self-end">
          <span className="num w-28 text-right text-sm font-semibold text-foreground">{fmt.money(r.amount)}</span>
          <span className="num w-14 text-right text-xs text-muted-foreground">{r.share}%</span>
        </span>
        <span className="col-start-2 col-end-4 flex flex-wrap justify-end gap-x-4">
          <VariationChip v={variationFor(r.amount, r.prev, fmt, 'el mes anterior')} label="vs mes anterior" />
          <VariationChip v={variationFor(r.amount, r.avg3, fmt, 'el promedio')} label={avgLabel} />
        </span>
      </Link>
    </li>
  );
}

// ── Bloques de 12 meses ──
function TrendBlocks({ trend, fmt }: { trend: StatsTrendResponse; fmt: Formatters }) {
  const months = trend.points.map((p) => p.month);
  const partial = (m: string) => trend.points.find((p) => p.month === m)?.is_partial ?? false;
  const gap = (m: string) => trend.points.find((p) => p.month === m)?.has_gap ?? false;
  const gapNote = trend.gaps.length ? (
    <p className="text-xs text-muted-foreground">
      * {trend.gaps.map((g) => g.message).join(' ')}
    </p>
  ) : null;
  const cats = categorySeries(trend);
  const catValues = new Map<string, string[]>(trend.by_category.map((s) => [s.key, s.values]));
  const totals = trend.points.map((p) => ({ month: p.month, total: p.expense }));
  const range = `de ${monthLong(trend.from)} a ${monthLong(trend.to)}`;
  const top = trend.top_categories.map((k) => statsLabel(k)).join(', ');

  return (
    <>
      <ChartBlock
        title={`Tendencia por categoría · ${monthLong(trend.from)} a ${monthLong(trend.to)}`}
        note={gapNote}
        table={
          <MonthsTable
            caption={`Gasto por categoría ${range}`}
            months={months}
            partial={partial}
            gap={gap}
            fmt={fmt}
            columns={[...cats.map((c) => ({ label: c.label, values: catValues.get(c.key) ?? [] })), { label: 'Total', values: trend.points.map((p) => p.expense), strong: true }]}
          />
        }
      >
        <StackedMonths
          points={totals}
          series={cats}
          values={(k, i) => Number(catValues.get(k)?.[i] ?? 0)}
          fmt={fmt}
          ariaLabel={`Gasto mensual por categoría ${range}. Principales: ${top || 'ninguna'}; el resto en Otras.`}
        />
      </ChartBlock>

      <ChartBlock
        title="Ingresos vs gastos"
        note={gapNote}
        table={
          <MonthsTable
            caption={`Ingresos, gastos y ahorro ${range}`}
            months={months}
            partial={partial}
            gap={gap}
            fmt={fmt}
            columns={[
              { label: 'Ingresos', values: trend.points.map((p) => p.income) },
              { label: 'Gastos', values: trend.points.map((p) => p.expense) },
              { label: 'Ahorro', values: trend.points.map((p) => p.savings), strong: true },
            ]}
          />
        }
      >
        <IncomeExpenseChart data={trend} fmt={fmt} />
      </ChartBlock>

    </>
  );
}

// Columna derecha: crédito vs débito y cashback (12 meses).
function SideCharts({ trend, fmt }: { trend: StatsTrendResponse; fmt: Formatters }) {
  const months = trend.points.map((p) => p.month);
  const partial = (m: string) => trend.points.find((p) => p.month === m)?.is_partial ?? false;
  const totals = trend.points.map((p) => ({ month: p.month, total: p.expense }));
  const cd = [
    { key: 'credit', label: 'Crédito', color: 'var(--kpi-debt)' },
    { key: 'debit', label: 'Débito', color: 'var(--kpi-debit)' },
  ];
  const range = `de ${monthLong(trend.from)} a ${monthLong(trend.to)}`;
  return (
    <>
        <ChartBlock
          title="Gasto con crédito vs débito"
          
          table={
            <MonthsTable
              caption={`Gasto con crédito y con débito ${range}`}
              months={months}
              partial={partial}
              fmt={fmt}
              columns={[
                { label: 'Crédito', values: trend.points.map((p) => p.credit_expense) },
                { label: 'Débito', values: trend.points.map((p) => p.debit_expense) },
                { label: 'Total', values: trend.points.map((p) => p.expense), strong: true },
              ]}
            />
          }
        >
          <StackedMonths
            points={totals}
            series={cd}
            values={(k, i) => Number(k === 'credit' ? trend.points[i]!.credit_expense : trend.points[i]!.debit_expense)}
            fmt={fmt}
            height="h-60"
            ariaLabel={`Gasto mensual con crédito y con débito ${range}.`}
          />
        </ChartBlock>
        <ChartBlock
          title="Cashback generado"
          
          table={
            <MonthsTable
              caption={`Cashback generado ${range}`}
              months={months}
              partial={partial}
              fmt={fmt}
              columns={[{ label: 'Cashback', values: trend.points.map((p) => p.cashback), strong: true }]}
            />
          }
        >
          <StackedMonths
            points={trend.points.map((p) => ({ month: p.month, total: p.cashback }))}
            series={[{ key: 'cashback', label: 'Cashback de las compras del mes', color: 'var(--stat-income)' }]}
            values={(_k, i) => Number(trend.points[i]!.cashback)}
            fmt={fmt}
            height="h-60"
            ariaLabel={`Cashback generado por mes ${range}. Total: ${fmt.money(trend.points.reduce((a, p) => a + Number(p.cashback), 0))}.`}
          />
        </ChartBlock>
      </>
  );
}

export function StatsPage({ search }: { search: StatsSearch }) {
  const fmt = useFormatters();
  const navigate = useNavigate({ from: '/stats' });
  // Primero el mes pedido (o el en curso); con la respuesta se conoce el rango válido.
  const q = useQuery({ ...statsMonthQuery(search.month), placeholderData: (prev) => prev, retry: false });
  const month = q.data?.month ?? search.month;
  const trendQ = useQuery({ ...statsTrendQuery(month ?? '', 12), enabled: Boolean(month), placeholderData: (prev) => prev });

  const exporter = useMutation({
    mutationFn: () => statsApi.export(month!),
    onSuccess: ({ blob, filename }) => saveBlob(blob, filename),
  });

  const setMonth = (m: string) => void navigate({ search: { month: m }, replace: true });

  const current = q.data?.current_month;
  const first = q.data?.first_month ?? null;
  // Mes fuera de rango en la URL (futuro → 400 del servidor, o antes del primer
  // dato) → se corrige al más cercano válido.
  const badMonth = q.isError && Boolean(search.month);
  const fixed = q.data && current && search.month ? clampMonth(search.month, current, first) : null;
  useEffect(() => {
    if (badMonth) void navigate({ search: {}, replace: true });
    else if (fixed && fixed !== search.month) void navigate({ search: { month: fixed }, replace: true });
  }, [badMonth, fixed, search.month, navigate]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Estadísticas" description="En qué se va tu dinero: gasto por categoría, tendencias, ingresos y ahorro." />
        <div className="flex flex-wrap items-end gap-3">
          {q.data && current && month ? <MonthPicker month={month} first={first} current={current} onChange={setMonth} /> : <Skeleton className="h-10 w-64" />}
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={!month || exporter.isPending || undefined}
            aria-busy={exporter.isPending || undefined}
            onClick={() => {
              if (month && !exporter.isPending) exporter.mutate();
            }}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar a Excel'}
          </Button>
        </div>
      </div>
      {exporter.isError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          No se pudo exportar: {errorMessage(exporter.error)}
        </p>
      )}

      {q.isPending ? (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-4 gap-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-28" />
            ))}
          </div>
          <Block title="Gasto por categoría">
            <LoadingRows rows={6} label="Cargando estadísticas" />
          </Block>
        </div>
      ) : q.isError ? (
        <Block title="Estadísticas">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : q.data.first_month === null ? (
        <Block title="Estadísticas">
          <EmptyState>Aún no hay movimientos: registra gastos o depósitos para ver estadísticas.</EmptyState>
        </Block>
      ) : (
        <>
          <QualityNotices data={q.data} fmt={fmt} />
          <KpiRow data={q.data} fmt={fmt} />
          <div className="flex flex-wrap items-start gap-5">
            <div className="flex min-w-0 flex-[3_1_560px] flex-col gap-5">
              <CategoryRanking data={q.data} fmt={fmt} />
              <IncomeBlock data={q.data} fmt={fmt} />
              <ExtraBlock data={q.data} fmt={fmt} />
            </div>
            <div className="flex min-w-0 flex-[2_1_380px] flex-col gap-5">
              {trendQ.data ? (
                <SideCharts trend={trimTrend(trendQ.data, first)} fmt={fmt} />
              ) : trendQ.isError ? null : (
                <Block title="Gasto con crédito vs débito">
                  <Skeleton className="h-60" />
                </Block>
              )}
            </div>
          </div>
          {trendQ.isPending ? (
            <Block title="Tendencia de 12 meses">
              <Skeleton className="h-72" />
            </Block>
          ) : trendQ.isError ? (
            <Block title="Tendencia de 12 meses">
              <ErrorState error={trendQ.error} onRetry={() => void trendQ.refetch()} />
            </Block>
          ) : (
            <TrendBlocks trend={trimTrend(trendQ.data, first)} fmt={fmt} />
          )}
        </>
      )}
    </div>
  );
}

// Fase 11-2: el ingreso extra del mes por tipo y por origen (cada tabla suma el total
// extra: "Sin trabajo" = depósitos de fuente extra sin trabajo ligado). Opcional < v1.24.0.
export function ExtraBlock({ data, fmt }: { data: StatsMonthResponse; fmt: Formatters }) {
  const x = data.extra;
  if (!x?.by_kind || !x.by_origin || Number(x.amount) === 0) return null;
  const kindName = (k: string | null) => (k === null ? 'Sin trabajo' : jobKindLabel(k));
  const originName = (k: string | null) => (k === null ? 'Sin trabajo' : k === '' ? 'Sin origen' : k);
  const table = (caption: string, head: string, rows: { key: string | null; amount: string; share: string }[], name: (k: string | null) => string) => (
    <table className="w-full border-collapse text-sm">
      <caption className="pb-1 text-left text-[0.8125rem] font-medium text-muted-foreground">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{head}</th>
          <th scope="col">Monto</th>
          <th scope="col">% del extra</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key ?? '__null__'} className="border-t border-border first:border-t-0">
            <th scope="row" className={`py-2 pr-3 text-left font-normal ${r.key === null || r.key === '' ? 'text-muted-foreground' : 'text-foreground'}`}>
              {name(r.key)}
            </th>
            <td className="num py-2 text-right font-semibold">{fmt.money(r.amount)}</td>
            <td className="num w-16 py-2 text-right text-xs text-muted-foreground">{r.share}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <Block title={`Ingreso extra · ${monthLong(data.month)}`}>
      <p className="num text-sm">
        <span className="font-semibold">{fmt.money(x.amount)}</span> <span className="text-muted-foreground">· {x.share}% del ingreso del mes</span>
      </p>
      <div className="grid gap-5 sm:grid-cols-2">
        {table('Por tipo', 'Tipo', x.by_kind, kindName)}
        {table('Por origen', 'Origen', x.by_origin, originName)}
      </div>
    </Block>
  );
}

// Ingresos del mes por categoría (lista compacta junto al ranking).
function IncomeBlock({ data, fmt }: { data: StatsMonthResponse; fmt: Formatters }) {
  return (
    <Block title={`Ingresos · ${monthLong(data.month)}`}>
      {data.income_categories.length === 0 ? (
        <EmptyState>Sin ingresos en {monthLong(data.month)}.</EmptyState>
      ) : (
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Ingresos por categoría de {monthLong(data.month)}</caption>
          <tbody>
            {data.income_categories.map((r) => (
              <tr key={r.category} className="border-t border-border first:border-t-0">
                <th scope="row" className="py-2 pr-3 text-left font-normal text-foreground">{statsLabel(r.category)}</th>
                <td className="num py-2 text-right font-semibold">{fmt.money(r.amount)}</td>
                <td className="num w-16 py-2 text-right text-xs text-muted-foreground">{r.share}%</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-border font-semibold">
              <th scope="row" className="py-2 text-left">Total</th>
              <td className="num py-2 text-right">{fmt.money(data.totals.income)}</td>
              <td />
            </tr>
            {data.extra && (
              <tr className="text-muted-foreground">
                <th scope="row" className="py-2 text-left font-normal">
                  Ingreso extra <span className="text-xs">(trabajo independiente y ventas)</span>
                </th>
                <td className="num py-2 text-right">{fmt.money(data.extra.amount)}</td>
                <td className="num w-16 py-2 text-right text-xs">{data.extra.share}%</td>
              </tr>
            )}
          </tfoot>
        </table>
      )}
    </Block>
  );
}
