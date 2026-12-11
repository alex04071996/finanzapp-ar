import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CircleAlert, CircleCheck, Download, Info, TriangleAlert } from 'lucide-react';
import type { PlanPriorityStatus, ProjectionHorizon, ProjectionMonth, ProjectionResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { projectionApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { useFormatters, type Formatters } from '@/lib/format';
import { categoryLabel, labelOf } from '@/lib/labels';
import { afterOperation, projectionQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { Segmented } from '@/features/debit/AccountDialogs';
import { MoneyField, FormActions, FormError } from '@/features/movements/forms/fields';
import { ChartBlock, axisTick, monthLabel, monthLong, yDomain } from '@/features/stats/charts';
import { useNoTabStops } from '@/features/stats/useNoTabStops';
import { Simulator } from './Simulator';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — página "Proyección" (Planificación). Las DEFINICIONES viven en el
// backend (GET /api/projection); aquí solo se muestran. Horizonte y vista en
// la URL. Los meses bajo el colchón se marcan con ícono y texto, no solo color.
// ─────────────────────────────────────────────────────────────────────────

export interface ProjectionSearch {
  horizon?: ProjectionHorizon;
  view?: 'detail' | 'general';
}
export function parseProjectionSearch(raw: Record<string, unknown>): ProjectionSearch {
  const h = Number(raw.horizon);
  return {
    ...([3, 6, 12].includes(h) ? { horizon: h as ProjectionHorizon } : {}),
    ...(raw.view === 'general' || raw.view === 'detail' ? { view: raw.view } : {}),
  };
}

const PRIORITY_TEXT: Record<PlanPriorityStatus, string> = {
  covered: 'Cubierta',
  partial: 'Parcial',
  uncovered: 'Sin cubrir',
  no_date: 'Sin fecha (sobrante)',
  reached: 'Alcanzada',
};

export function ProjectionPage({ search }: { search: ProjectionSearch }) {
  const fmt = useFormatters();
  const navigate = useNavigate({ from: '/projection' });
  const horizon = search.horizon ?? 6;
  const view = search.view ?? 'detail';
  const q = useQuery({ ...projectionQuery(horizon), placeholderData: (prev) => prev });
  const exporter = useMutation({ mutationFn: () => projectionApi.export(horizon), onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  const set = (patch: ProjectionSearch) => void navigate({ search: { horizon, view, ...patch }, replace: true });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Proyección" description="Cuánto te queda libre cada mes y cómo evolucionaría tu saldo, con tus fijos, cuotas y metas." />
        <div className="flex flex-wrap items-end gap-3">
          <Segmented<string>
            legend="Horizonte"
            name="proj-horizon"
            value={String(horizon)}
            onChange={(v) => set({ horizon: Number(v) as ProjectionHorizon })}
            options={[3, 6, 12].map((h) => ({ value: String(h), label: `${h} meses` }))}
          />
          <Segmented<'detail' | 'general'>
            legend="Vista"
            name="proj-view"
            value={view}
            onChange={(v) => set({ view: v })}
            options={[
              { value: 'detail', label: 'Desglosada' },
              { value: 'general', label: 'General' },
            ]}
          />
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={exporter.isPending || undefined}
            onClick={() => !exporter.isPending && exporter.mutate()}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar a Excel'}
          </Button>
        </div>
      </div>

      {q.isPending ? (
        <Block title="Proyección">
          <LoadingRows rows={6} label="Calculando proyección" />
        </Block>
      ) : q.isError ? (
        <Block title="Proyección">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : !q.data.available ? (
        <Block title="Proyección">
          <EmptyState>Aún no hay un mes completo con datos: la proyección aparece al cerrar tu primer mes.</EmptyState>
        </Block>
      ) : (
        <ProjectionContent p={q.data} fmt={fmt} view={view} />
      )}
    </div>
  );
}

function ProjectionContent({ p, fmt, view }: { p: ProjectionResponse; fmt: Formatters; view: 'detail' | 'general' }) {
  const last = p.months[p.months.length - 1]!;
  const lastGeneral = p.general[p.general.length - 1]!;
  const avgFreeAfter = p.months.reduce((a, m) => a + Number(m.free_after), 0) / p.months.length;
  return (
    <>
      {!p.basis.complete && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          Menos de 3 meses completos con datos: los promedios usan {p.basis.months.length === 1 ? 'solo 1 mes' : `${p.basis.months.length} meses`} ({p.basis.months.map(monthLong).join(', ')}).
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={`Libre estimado este mes (${monthLong(p.current_month)})`} value={fmt.money(p.current.free_after)} negative={Number(p.current.free_after) < 0} hint="Después de fijos, cuotas y aportaciones" />
        <Kpi label="Libre después de aportaciones (promedio)" value={fmt.money(avgFreeAfter)} negative={avgFreeAfter < 0} hint={`Libre antes de aportaciones: ${fmt.money(p.priority.free_monthly)} al mes`} />
        <Kpi
          label={`Saldo proyectado a ${monthLong(view === 'detail' ? last.month : lastGeneral.month)}`}
          value={fmt.money(view === 'detail' ? last.balance : lastGeneral.balance)}
          negative={Number(view === 'detail' ? last.balance : lastGeneral.balance) < 0}
          hint={`Desde el disponible sin comprometer: ${fmt.money(p.starting_balance)}`}
        />
        <CushionKpi p={p} fmt={fmt} />
      </div>

      <ChartBlock title="Saldo proyectado" table={<BalanceTable p={p} fmt={fmt} view={view} />}>
        <BalanceChart p={p} fmt={fmt} view={view} />
      </ChartBlock>

      {view === 'detail' ? <DetailTable p={p} fmt={fmt} /> : <GeneralTable p={p} fmt={fmt} />}

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[1_1_460px] flex-col gap-5">
          <PriorityBlock p={p} fmt={fmt} />
        </div>
        <div className="flex min-w-0 flex-[1_1_460px] flex-col gap-5">
          <Simulator p={p} fmt={fmt} />
        </div>
      </div>
    </>
  );
}

function Kpi({ label, value, hint, negative }: { label: string; value: string; hint?: string; negative?: boolean }) {
  return (
    <div className="flex flex-col gap-1 rounded-card border border-border bg-card px-5 py-4">
      <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className={`num text-2xl font-semibold ${negative ? 'text-negative' : 'text-foreground'}`}>{value}</span>
      {hint && <span className="text-[0.8125rem] text-muted-foreground">{hint}</span>}
    </div>
  );
}

function CushionKpi({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  const [editing, setEditing] = useState(false);
  const qc = useQueryClient();
  const [value, setValue] = useState(Number(p.cushion) ? String(Number(p.cushion)) : '');
  const [error, setError] = useState<string>();
  const save = useMutation({
    mutationFn: (v: number) => projectionApi.settings(v),
    onSuccess: async () => {
      await afterOperation(qc);
      setEditing(false);
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const raw = value.replace(/,/g, '').trim();
    if (raw && !/^\d{1,10}(\.\d{1,2})?$/.test(raw)) return setError('Monto con máximo 2 decimales');
    setError(undefined);
    if (!save.isPending) save.mutate(raw ? Number(raw) : 0);
  }
  const below = p.below_cushion_months.length;
  return (
    <div className="flex flex-col gap-1 rounded-card border border-border bg-card px-5 py-4">
      <span className="text-[0.8125rem] text-muted-foreground">Colchón mínimo</span>
      {editing ? (
        <form onSubmit={submit} className="grid gap-2" noValidate>
          <MoneyField label="Colchón (vacío = sin colchón)" value={value} onChange={setValue} error={error} autoFocus />
          <FormError message={save.isError ? errorMessage(save.error) : null} />
          <FormActions busy={save.isPending} submitLabel="Guardar" onCancel={() => setEditing(false)} />
        </form>
      ) : (
        <>
          <span className="num text-2xl font-semibold text-foreground">{Number(p.cushion) ? fmt.money(p.cushion) : 'Sin colchón'}</span>
          <span className={`inline-flex items-center gap-1 text-[0.8125rem] ${below ? 'font-medium text-warning' : 'text-muted-foreground'}`}>
            {below ? <TriangleAlert className="size-3.5" aria-hidden="true" /> : <CircleCheck className="size-3.5 text-positive" aria-hidden="true" />}
            {below ? `${below} ${below === 1 ? 'mes queda' : 'meses quedan'} bajo el colchón` : 'Ningún mes bajo el colchón'}
          </span>
          <button type="button" className="self-start text-sm font-medium text-link underline-offset-4 hover:underline" onClick={() => setEditing(true)}>
            Editar colchón
          </button>
        </>
      )}
    </div>
  );
}

function BelowMark() {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
      <TriangleAlert className="size-3" aria-hidden="true" /> Bajo colchón
    </span>
  );
}

function BalanceChart({ p, fmt, view }: { p: ProjectionResponse; fmt: Formatters; view: 'detail' | 'general' }) {
  const ref = useNoTabStops<HTMLDivElement>();
  const rows = (view === 'detail' ? p.months : p.general).map((m) => ({ month: m.month, balance: Number(m.balance), below: m.below_cushion }));
  const cushion = Number(p.cushion);
  const { ticks, domain } = yDomain([...rows.map((r) => r.balance), cushion, Number(p.starting_balance)]);
  const below = rows.filter((r) => r.below).map((r) => monthLong(r.month));
  const aria =
    `Saldo proyectado de ${monthLong(rows[0]!.month)} a ${monthLong(rows[rows.length - 1]!.month)}, desde ${fmt.money(p.starting_balance)} hasta ${fmt.money(rows[rows.length - 1]!.balance)}.` +
    (cushion ? ` Colchón ${fmt.money(cushion)}.` : '') +
    (below.length ? ` Bajo el colchón: ${below.join(', ')}.` : ' Ningún mes bajo el colchón.');
  return (
    <figure className="m-0 flex flex-col gap-2">
      <div ref={ref} className="h-72" role="img" aria-label={aria}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 28, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="month" tickFormatter={monthLabel} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
            <YAxis domain={domain} ticks={ticks} tickFormatter={(v: number) => fmt.compact(v)} tick={axisTick} axisLine={false} tickLine={false} width={56} />
            {cushion > 0 && <ReferenceLine y={cushion} stroke="var(--warning)" strokeDasharray="6 4" label={{ value: 'Colchón', position: 'insideTopRight', fill: 'var(--muted-foreground)', fontSize: 12 }} />}
            <Tooltip formatter={(v) => fmt.money(Number(v))} labelFormatter={(m) => monthLong(String(m))} />
            <Line
              dataKey="balance"
              name="Saldo proyectado"
              stroke="var(--series-1)"
              strokeWidth={2}
              isAnimationActive={false}
              dot={(props: { cx?: number; cy?: number; payload?: { below: boolean }; index?: number }) => (
                <g key={props.index}>
                  {props.payload?.below ? (
                    <path d={`M${props.cx},${(props.cy ?? 0) - 7} l6,11 h-12 z`} fill="var(--warning)" stroke="var(--card)" strokeWidth={1.5} />
                  ) : (
                    <circle cx={props.cx} cy={props.cy} r={4} fill="var(--series-1)" stroke="var(--card)" strokeWidth={2} />
                  )}
                </g>
              )}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">Triángulo = mes bajo el colchón. Saldo inicial: disponible sin comprometer de hoy.</p>
    </figure>
  );
}

function BalanceTable({ p, fmt, view }: { p: ProjectionResponse; fmt: Formatters; view: 'detail' | 'general' }) {
  const rows = view === 'detail' ? p.months : p.general;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-[0.8125rem] text-muted-foreground">
          <th className="py-1.5 font-medium">Mes</th>
          <th className="py-1.5 text-right font-medium">Saldo proyectado</th>
          <th className="py-1.5 pl-3 font-medium">Colchón</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map((m) => (
          <tr key={m.month}>
            <td className="py-1.5">{monthLong(m.month)}</td>
            <td className="num py-1.5 text-right">{fmt.money(m.balance)}</td>
            <td className="py-1.5 pl-3">{m.below_cushion ? <BelowMark /> : <span className="text-muted-foreground">—</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DetailTable({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  const [openIncome, setOpenIncome] = useState(false);
  const cols = p.months;
  const keys = [...new Set(cols.flatMap((m) => m.income_by_category.map((c) => c.key)))];
  type RowDef = { label: React.ReactNode; f: (m: ProjectionMonth) => string; neg?: boolean; strong?: boolean };
  const rows: RowDef[] = [
    {
      label: (
        <button type="button" aria-expanded={openIncome} onClick={() => setOpenIncome((v) => !v)} className="font-medium text-foreground hover:text-link">
          {openIncome ? '▾' : '▸'} Ingresos
        </button>
      ),
      f: (m) => m.income,
    },
    ...(openIncome ? keys.map((k) => ({ label: <span className="pl-5 text-muted-foreground">{k === 'NONE' ? 'Sin categoría' : categoryLabel(k)}</span>, f: (m: ProjectionMonth) => m.income_by_category.find((c) => c.key === k)?.amount ?? '0.00' })) : []),
    { label: 'Rendimientos', f: (m) => m.yields },
    { label: 'Gasto variable', f: (m) => m.variable_expense, neg: true },
    {
      label: (
        <span>
          Fijos y servicios {cols.some((m) => Number(m.fixed_estimated) > 0) && <Badge variant="outline">incluye estimado</Badge>}
        </span>
      ),
      f: (m) => m.fixed,
      neg: true,
    },
    { label: 'Cuotas a meses', f: (m) => m.installments, neg: true },
    { label: 'Libre', f: (m) => m.free, strong: true },
    { label: 'Aportaciones a metas', f: (m) => m.contributions, neg: true },
    { label: 'Libre después de aportaciones', f: (m) => m.free_after, strong: true },
    { label: 'Saldo proyectado', f: (m) => m.balance, strong: true },
  ];
  return (
    <Block title="Mes a mes (desglosada)">
      <div className="overflow-x-auto">
        <table className="w-full min-w-max text-sm">
          <thead>
            <tr className="text-left text-[0.8125rem] text-muted-foreground">
              <th className="sticky left-0 bg-card py-1.5 pr-3 font-medium">Concepto</th>
              {cols.map((m) => (
                <th key={m.month} className="py-1.5 pl-3 text-right font-medium">
                  {monthLabel(m.month)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r, i) => (
              <tr key={i} className={r.strong ? 'font-semibold' : ''}>
                <th scope="row" className="sticky left-0 bg-card py-1.5 pr-3 text-left font-normal">
                  {r.label}
                </th>
                {cols.map((m) => (
                  <Cell key={m.month} v={r.f(m)} neg={r.neg} fmt={fmt} />
                ))}
              </tr>
            ))}
            <tr>
              <th scope="row" className="sticky left-0 bg-card py-1.5 pr-3 text-left font-normal">
                Colchón
              </th>
              {cols.map((m) => (
                <td key={m.month} className="py-1.5 pl-3 text-right">
                  {m.below_cushion ? <BelowMark /> : <span className="text-muted-foreground">—</span>}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="text-[0.8125rem] text-muted-foreground">
        Promedios de {p.basis.months.map(monthLong).join(', ')}. Las compras a meses cuentan por su cuota (no completas como en Estadísticas) y lo
        que sale de recurrentes va en "Fijos y servicios", no en el gasto variable.
      </p>
      <FixedDetails p={p} fmt={fmt} />
    </Block>
  );
}

function Cell({ v, neg, fmt }: { v: string; neg?: boolean; fmt: Formatters }) {
  const n = Number(v);
  return <td className={`num py-1.5 pl-3 text-right ${!neg && n < 0 ? 'text-negative' : ''}`}>{neg && n > 0 ? `−${fmt.money(v)}` : fmt.money(v)}</td>;
}

function FixedDetails({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  if (!p.fixed_items.length && !p.installment_items.length) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium text-link">Qué incluyen fijos, aportaciones y cuotas</summary>
      <ul className="mt-2 grid gap-1">
        {p.fixed_items.map((f) => (
          <li key={f.template_id} className="flex justify-between gap-3">
            <span>
              {f.description} <span className="text-muted-foreground">· {f.kind === 'contribution' ? 'aportación' : 'fijo'}</span>
            </span>
            <span className="num">{f.amount === null ? 'Sin historial (no suma)' : `${fmt.money(f.amount)}${f.estimated ? ' (estimado)' : ''}`}</span>
          </li>
        ))}
        {p.installment_items.map((i) => (
          <li key={i.transaction_id} className="flex justify-between gap-3">
            <span>
              {i.description} <span className="text-muted-foreground">· {i.card} · hasta {monthLong(i.last_month)}</span>
            </span>
            <span className="num">{fmt.money(i.monthly)}/mes</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function GeneralTable({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  return (
    <Block title="Vista general">
      <p className="text-sm text-muted-foreground">
        Ingresos promedio ({fmt.money(Number(p.basis.income_avg) + Number(p.basis.yields_avg))}, con rendimientos) − gasto total promedio ({fmt.money(p.basis.expense_avg)}, como en
        Estadísticas: compras a meses completas) = {fmt.money(p.general[0]!.free)} al mes.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[0.8125rem] text-muted-foreground">
            <th className="py-1.5 font-medium">Mes</th>
            <th className="py-1.5 text-right font-medium">Ingresos</th>
            <th className="py-1.5 text-right font-medium">Gasto</th>
            <th className="py-1.5 text-right font-medium">Libre</th>
            <th className="py-1.5 text-right font-medium">Saldo proyectado</th>
            <th className="py-1.5 pl-3 font-medium">Colchón</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {p.general.map((m) => (
            <tr key={m.month}>
              <td className="py-1.5">{monthLong(m.month)}</td>
              <td className="num py-1.5 text-right">{fmt.money(m.income)}</td>
              <td className="num py-1.5 text-right">−{fmt.money(m.expense)}</td>
              <td className={`num py-1.5 text-right ${Number(m.free) < 0 ? 'text-negative' : ''}`}>{fmt.money(m.free)}</td>
              <td className="num py-1.5 text-right font-semibold">{fmt.money(m.balance)}</td>
              <td className="py-1.5 pl-3">{m.below_cushion ? <BelowMark /> : <span className="text-muted-foreground">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Block>
  );
}

function PriorityBlock({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  const ICON = { covered: CircleCheck, partial: TriangleAlert, uncovered: CircleAlert, no_date: Info, reached: CircleCheck } as const;
  const TONE = { covered: 'text-positive', partial: 'text-warning', uncovered: 'text-negative', no_date: 'text-muted-foreground', reached: 'text-positive' } as const;
  return (
    <Block title="Prioridad de metas">
      <p className="text-sm text-muted-foreground">
        Con un libre de {fmt.money(p.priority.free_monthly)} al mes (antes de aportaciones), en el orden de prioridad de tus metas:
      </p>
      {p.priority.plans.length === 0 ? (
        <EmptyState>No tienes metas activas.</EmptyState>
      ) : (
        <ol className="divide-y divide-border text-sm" aria-label="Prioridad de metas">
          {p.priority.plans.map((x, i) => {
            const Icon = ICON[x.status] ?? Info;
            return (
              <li key={x.plan_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="min-w-0">
                  <span className="num text-muted-foreground">{i + 1}.</span> <span className="font-medium">{x.name}</span>
                  <span className="block text-[0.8125rem] text-muted-foreground">
                    {x.needed_monthly ? `Necesita ${fmt.money(x.needed_monthly)}/mes · ` : ''}
                    Asignado {fmt.money(x.allocated_monthly)}/mes
                    {x.estimated_month ? ` · la alcanzarías en ${monthLong(x.estimated_month)}` : x.status !== 'reached' ? ' · sin fecha estimada' : ''}
                  </span>
                </span>
                <span className={`inline-flex items-center gap-1 text-[0.8125rem] font-medium ${TONE[x.status] ?? ''}`}>
                  <Icon className="size-3.5" aria-hidden="true" />
                  {labelOf(PRIORITY_TEXT, x.status)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Block>
  );
}

