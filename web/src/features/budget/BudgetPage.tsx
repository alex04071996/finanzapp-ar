import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Download, Info, Settings2, SlidersHorizontal } from 'lucide-react';
import type { BudgetLine, BudgetMonthResponse } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/layout/PageHeader';
import { saveBlob } from '@/lib/api/client';
import { budgetApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { capitalize, monthName, useFormatters, type Formatters } from '@/lib/format';
import { budgetQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows, Skeleton } from '@/features/resumen/Block';
import { catColor, movementsSearchFor } from '@/features/stats/categories';
import { addMonths } from '@/features/stats/search';
import { BudgetBar, StatusChip } from './BudgetBar';
import { LimitsDialog } from './LimitsDialog';
import { budgetKeyLabel } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8a-2 — página Presupuesto (Planificación). Mes en la URL (?month=).
// Arriba el global; debajo las categorías con límite (por % usado), las que no
// tienen límite (cuentan para el global) y el comprometido del mes. Las
// definiciones (gasto, comprometido, umbrales) viven en el servidor.
// ─────────────────────────────────────────────────────────────────────────

const monthText = (m: string) => `${capitalize(monthName(m))} ${m.slice(0, 4)}`;
const GLOBAL_COLOR = 'var(--series-1)';

export function BudgetPage({ search }: { search: { month?: string } }) {
  const fmt = useFormatters();
  const navigate = useNavigate({ from: '/budget' });
  const q = useQuery({ ...budgetQuery(search.month), placeholderData: (prev) => prev, retry: false });
  const [dialog, setDialog] = useState<'base' | 'month' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const current = useQuery(budgetQuery()); // el modo "base" siempre parte del mes en curso
  const month = q.data?.month ?? search.month;
  const exporter = useMutation({
    mutationFn: () => budgetApi.export(month!),
    onSuccess: ({ blob, filename }) => saveBlob(blob, filename),
  });
  const setMonth = (m: string) => void navigate({ search: { month: m }, replace: true });
  const maxMonth = q.data ? addMonths(q.data.current_month, 12) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Presupuesto" description="Cuánto llevas gastado contra tus límites del mes, con lo que ya está comprometido." />
        <div className="flex flex-wrap items-center gap-2">
          {q.data && month ? (
            <div className="flex items-center gap-1" role="group" aria-label="Mes">
              <Button variant="outline" size="icon" className="size-10" aria-label="Mes anterior" onClick={() => setMonth(addMonths(month, -1))}>
                <ChevronLeft aria-hidden="true" />
              </Button>
              <span className="min-w-36 text-center font-medium" aria-live="polite">
                {monthText(month)}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-10 aria-disabled:opacity-50"
                aria-label="Mes siguiente"
                aria-disabled={(maxMonth !== null && month >= maxMonth) || undefined}
                onClick={() => {
                  if (!maxMonth || month < maxMonth) setMonth(addMonths(month, 1));
                }}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <Skeleton className="h-10 w-56" />
          )}
          {q.data?.editable && (
            <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('month')}>
              <SlidersHorizontal aria-hidden="true" />
              Ajustar {monthName(q.data.month)}
            </Button>
          )}
          <Button size="lg" className="h-10" onClick={() => setDialog('base')} aria-disabled={!current.data || undefined}>
            <Settings2 aria-hidden="true" />
            Configurar límites
          </Button>
          <Button
            variant="outline"
            size="lg"
            className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={!month || exporter.isPending || undefined}
            onClick={() => {
              if (month && !exporter.isPending) exporter.mutate();
            }}
          >
            <Download aria-hidden="true" />
            {exporter.isPending ? 'Exportando…' : 'Exportar a Excel'}
          </Button>
        </div>
      </div>
      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {exporter.isError && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          No se pudo exportar: {errorMessage(exporter.error)}
        </p>
      )}

      {q.isPending ? (
        <Block title="Presupuesto">
          <LoadingRows rows={5} label="Cargando presupuesto" />
        </Block>
      ) : q.isError ? (
        <Block title="Presupuesto">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <BudgetContent b={q.data} fmt={fmt} onConfigure={() => setDialog('base')} onAdjust={() => setDialog('month')} />
      )}

      <LimitsDialog
        open={dialog !== null}
        onOpenChange={(o) => !o && setDialog(null)}
        mode={dialog ?? 'base'}
        budget={dialog === 'base' ? current.data : q.data}
        onSaved={setNotice}
      />
    </div>
  );
}

function BudgetContent({ b, fmt, onConfigure, onAdjust }: { b: BudgetMonthResponse; fmt: Formatters; onConfigure: () => void; onAdjust: () => void }) {
  return (
    <>
      <GlobalCard b={b} fmt={fmt} onConfigure={onConfigure} />
      <Block
        title="Por categoría"
        action={
          b.editable && b.categories.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={onAdjust}>
              Ajustar este mes
            </Button>
          ) : undefined
        }
      >
        {b.categories.length === 0 ? (
          <EmptyState>
            {b.has_limits ? 'Ninguna categoría tiene límite propio; solo el global.' : 'Aún no hay límites por categoría.'}{' '}
            <button type="button" className="font-medium text-link underline-offset-4 hover:underline" onClick={onConfigure}>
              Configurar límites
            </button>
          </EmptyState>
        ) : (
          <CategoryTable b={b} fmt={fmt} />
        )}
      </Block>
      <div className="flex flex-wrap items-start gap-5">
        {b.unlimited.length > 0 && (
          <div className="flex min-w-0 flex-[1_1_420px] flex-col">
            <Unlimited b={b} fmt={fmt} />
          </div>
        )}
        <div className="flex min-w-0 flex-[1_1_420px] flex-col">
          <Committed b={b} fmt={fmt} />
        </div>
      </div>
    </>
  );
}

function Amount({ label, value, fmt, tone }: { label: string; value: string; fmt: Formatters; tone?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[0.8125rem] text-muted-foreground">{label}</span>
      <span className={`num text-lg font-semibold ${tone ?? 'text-foreground'}`}>{fmt.money(value)}</span>
    </div>
  );
}

function GlobalCard({ b, fmt, onConfigure }: { b: BudgetMonthResponse; fmt: Formatters; onConfigure: () => void }) {
  const g = b.global;
  return (
    <Block title={`Global · ${monthText(b.month)}`} action={g.limit !== null ? <StatusChip line={g} fmt={fmt} /> : undefined}>
      {g.limit !== null ? (
        <>
          <BudgetBar line={g} color={GLOBAL_COLOR} fmt={fmt} size="lg" />
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <Amount label="Gastado" value={g.spent} fmt={fmt} />
            <Amount label={Number(g.committed_estimated) > 0 ? `Comprometido (incluye ${fmt.money(g.committed_estimated)} estimado)` : 'Comprometido'} value={g.committed} fmt={fmt} />
            <Amount label="Límite" value={g.limit} fmt={fmt} />
            <Amount label="Disponible" value={g.available ?? '0'} fmt={fmt} tone={Number(g.available) < 0 ? 'text-negative' : undefined} />
            <div className="flex flex-col gap-0.5">
              <span className="text-[0.8125rem] text-muted-foreground">Usado</span>
              <span className="num text-lg font-semibold">
                {g.pct_used} %
                {Number(g.committed) > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">con lo comprometido: {g.pct_with_committed} %</span>}
              </span>
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-x-10 gap-y-3">
            <Amount label="Gastado este mes" value={g.spent} fmt={fmt} />
            <Amount label="Comprometido" value={g.committed} fmt={fmt} />
          </div>
          <p className="text-sm text-muted-foreground">
            Sin límite global.{' '}
            <button type="button" className="font-medium text-link underline-offset-4 hover:underline" onClick={onConfigure}>
              Definir uno
            </button>
          </p>
        </div>
      )}
    </Block>
  );
}

function CategoryTable({ b, fmt }: { b: BudgetMonthResponse; fmt: Formatters }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-[0.8125rem] text-muted-foreground">
          <th className="py-2 pr-3 font-medium">Categoría</th>
          <th className="w-[30%] min-w-40 py-2 pr-3 font-medium">Avance</th>
          <th className="py-2 pr-3 text-right font-medium">Gastado</th>
          <th className="py-2 pr-3 text-right font-medium">Comprometido</th>
          <th className="py-2 pr-3 text-right font-medium">Límite</th>
          <th className="py-2 pr-3 text-right font-medium">Disponible</th>
          <th className="py-2 font-medium">Estado</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {b.categories.map((l) => (
          <CategoryRow key={l.key} l={l} month={b.month} fmt={fmt} />
        ))}
      </tbody>
    </table>
  );
}

function CategoryRow({ l, month, fmt }: { l: BudgetLine; month: string; fmt: Formatters }) {
  const key = l.key === 'GLOBAL' ? null : l.key;
  const color = key ? catColor(key) : GLOBAL_COLOR;
  return (
    <tr>
      <td className="py-2.5 pr-3">
        <span className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ background: color }} />
          {key ? (
            <Link to="/movements" search={movementsSearchFor(key, month)} className="font-medium text-foreground underline-offset-4 hover:text-link hover:underline">
              {budgetKeyLabel(l.key)}
            </Link>
          ) : (
            budgetKeyLabel(l.key)
          )}
          {l.limit_source === 'month' && <Badge variant="outline">Ajustado este mes</Badge>}
        </span>
      </td>
      <td className="py-2.5 pr-3">
        <div className="flex min-w-32 items-center gap-2">
          <BudgetBar line={l} color={color} fmt={fmt} />
          <span className="num w-14 shrink-0 text-right text-[0.8125rem] text-muted-foreground">{l.pct_used} %</span>
        </div>
      </td>
      <td className="num py-2.5 pr-3 text-right">{fmt.money(l.spent)}</td>
      <td className="num py-2.5 pr-3 text-right text-muted-foreground">
        {Number(l.committed) > 0 ? fmt.money(l.committed) : '—'}
        {Number(l.committed_estimated) > 0 && <span className="block text-xs">({fmt.money(l.committed_estimated)} est.)</span>}
      </td>
      <td className="num py-2.5 pr-3 text-right">{fmt.money(l.limit ?? 0)}</td>
      <td className={`num py-2.5 pr-3 text-right ${Number(l.available) < 0 ? 'text-negative' : ''}`}>{fmt.money(l.available ?? 0)}</td>
      <td className="py-2.5">
        <StatusChip line={l} fmt={fmt} />
      </td>
    </tr>
  );
}

function Unlimited({ b, fmt }: { b: BudgetMonthResponse; fmt: Formatters }) {
  return (
    <Block title="Sin límite propio">
      <p className="text-sm text-muted-foreground">Cuentan para el global.</p>
      <ul className="divide-y divide-border text-sm" aria-label="Categorías sin límite">
        {b.unlimited.map((u) => (
          <li key={u.key} className="flex items-center justify-between gap-3 py-2">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: catColor(u.key) }} />
              <Link to="/movements" search={movementsSearchFor(u.key, b.month)} className="text-foreground underline-offset-4 hover:text-link hover:underline">
                {budgetKeyLabel(u.key)}
              </Link>
            </span>
            <span className="num">
              {fmt.money(u.spent)}
              {Number(u.committed) > 0 && <span className="ml-2 text-[0.8125rem] text-muted-foreground">+ {fmt.money(u.committed)} comprometido</span>}
            </span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

function Committed({ b, fmt }: { b: BudgetMonthResponse; fmt: Formatters }) {
  return (
    <Block title="Comprometido del mes">
      <p className="text-sm text-muted-foreground">
        Recurrentes de gasto pendientes en lo que resta de {monthName(b.month)}. Los de monto variable usan el promedio de sus últimos 6 pagos.
      </p>
      {b.committed_items.length === 0 ? (
        <EmptyState>Nada comprometido.</EmptyState>
      ) : (
        <ul className="divide-y divide-border text-sm" aria-label="Comprometido del mes">
          {b.committed_items.map((i) => (
            <li key={`${i.template_id}-${i.date}`} className="flex items-start justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">{i.description}</span>
                <span className="text-[0.8125rem] text-muted-foreground">
                  <span className="num">{dmy(i.date)}</span> · {budgetKeyLabel(i.category ?? 'NONE')}
                </span>
              </span>
              <span className="num shrink-0 text-right">
                {i.amount === null ? <span className="text-muted-foreground">Sin historial</span> : fmt.money(i.amount)}
                {i.amount !== null && i.estimated && (
                  <Badge variant="outline" className="ml-2">
                    Estimado
                  </Badge>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {b.unestimated.length > 0 && (
        <p className="flex items-start gap-1.5 text-[0.8125rem] text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          No suman por no tener pagos previos: {b.unestimated.map((u) => u.description).join(', ')}.
        </p>
      )}
      <Link to="/recurring" className="text-sm font-medium text-link underline-offset-4 hover:underline">
        Ver recurrentes
      </Link>
    </Block>
  );
}
