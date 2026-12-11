import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, MoreHorizontal } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Property, PropertyDetailResponse, RentalContract } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/layout/PageHeader';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { categoryLabel } from '@/lib/labels';
import { propertyDetailQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { axisTick, ChartBlock } from '@/features/stats/charts';
import { useNoTabStops } from '@/features/stats/useNoTabStops';
import {
  ContractFormDialog,
  DeletePropertyDialog,
  EndContractDialog,
  LinkLoanDialog,
  PropertyFormDialog,
  ReceiveDepositDialog,
  ReturnDepositDialog,
  SellDialog,
  useUnlinkLoan,
  ValuationDialog,
} from './PropertyDialogs';
import { isDate, lastTwelveMonths, propertyStatusLabel, propertyTypeLabel, rentalStatusLabel, valuationSourceLabel } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — detalle de un inmueble: valor (historial de avalúos con gráfica
// y tabla), crédito vinculado y capital, contrato con su depósito y rentas,
// gastos ligados y rentabilidad del periodo (?from&to en la URL).
// ─────────────────────────────────────────────────────────────────────────

export interface PropertySearch {
  from?: string;
  to?: string;
}
export function parsePropertySearch(raw: Record<string, unknown>): PropertySearch {
  const out: PropertySearch = {};
  if (typeof raw.from === 'string' && isDate(raw.from)) out.from = raw.from;
  if (typeof raw.to === 'string' && isDate(raw.to)) out.to = raw.to;
  return out;
}

type Action = 'edit' | 'valuation' | 'loan' | 'contract' | 'edit-contract' | 'end-contract' | 'receive' | 'return' | 'sell' | 'delete';
const RENT_STATUS: Record<string, string> = { por_confirmar: 'Por confirmar', confirmada: 'Cobrada', omitida: 'Omitida' };

export function PropertyDetailPage({ propertyId, search }: { propertyId: string; search: PropertySearch }) {
  const fmt = useFormatters();
  const today = useToday();
  const period = search.from || search.to ? search : lastTwelveMonths(today);
  const q = useQuery(propertyDetailQuery(propertyId, period));
  const [notice, setNotice] = useState('');
  const [action, setAction] = useState<Action | null>(null);
  const close = (o: boolean) => !o && setAction(null);
  const d = q.data;
  const p = d?.property ?? null;
  const active = p?.active_contract ?? null;
  const is = (a: Action) => (action === a ? p : null);
  const contractFor = (a: Action): RentalContract | null => (action === a ? active ?? d?.contracts.find((c) => c.deposit.held !== '0.00') ?? null : null);

  return (
    <div className="flex flex-col gap-5">
      <Link to="/investments" search={{ tab: 'properties' }} className="flex w-fit items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Inmuebles
      </Link>
      {q.isPending ? (
        <Block title="Inmueble">
          <LoadingRows rows={4} label="Cargando inmueble" />
        </Block>
      ) : q.isError || !d || !p ? (
        <Block title="Inmueble">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <PageHeader title={p.name} description={`${propertyTypeLabel(p.type)} · ${propertyStatusLabel(p.status)}${p.location ? ` · ${p.location}` : ''}`} />
            <Actions p={p} hasContract={active !== null} onAction={setAction} />
          </div>
          {notice && (
            <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          <Overview p={p} fmt={fmt} />
          <ValuationsBlock d={d} fmt={fmt} />
          <LoansBlock d={d} fmt={fmt} onLink={p.status === 'active' ? () => setAction('loan') : undefined} onNotice={setNotice} />
          <ContractBlock d={d} fmt={fmt} onAction={setAction} />
          <ProfitabilityBlock d={d} fmt={fmt} propertyId={propertyId} />
          <ExpensesBlock d={d} fmt={fmt} />
        </>
      )}

      <PropertyFormDialog open={action === 'edit'} property={p ?? undefined} onOpenChange={close} onSaved={setNotice} />
      <ValuationDialog key={`v-${action === 'valuation'}`} property={is('valuation')} onOpenChange={close} onSaved={setNotice} />
      <LinkLoanDialog key={`l-${action === 'loan'}`} property={is('loan')} onOpenChange={close} onSaved={setNotice} />
      <ContractFormDialog property={action === 'contract' || action === 'edit-contract' ? p : null} contract={action === 'edit-contract' ? active : null} onOpenChange={close} onSaved={setNotice} />
      <EndContractDialog key={`e-${action === 'end-contract'}`} contract={action === 'end-contract' ? active : null} onOpenChange={close} onSaved={setNotice} />
      <ReceiveDepositDialog contract={contractFor('receive')} onOpenChange={close} onSaved={setNotice} />
      <ReturnDepositDialog contract={contractFor('return')} onOpenChange={close} onSaved={setNotice} />
      <SellDialog property={is('sell')} onOpenChange={close} onSaved={setNotice} />
      <DeletePropertyDialog property={is('delete')} onOpenChange={close} onDeleted={setNotice} />
    </div>
  );
}

function Actions({ p, hasContract, onAction }: { p: Property; hasContract: boolean; onAction: (a: Action) => void }) {
  if (p.status !== 'active') return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={() => onAction('valuation')}>
        Nuevo avalúo
      </Button>
      {!hasContract && (
        <Button size="sm" variant="outline" onClick={() => onAction('contract')}>
          Nuevo contrato
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" className="size-9" aria-label={`Más acciones de ${p.name}`}>
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => onAction('loan')}>Vincular préstamo</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAction('edit')}>Editar datos</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onAction('sell')}>Marcar vendido</DropdownMenuItem>
          {!p.has_history && (
            <DropdownMenuItem variant="destructive" onSelect={() => onAction('delete')}>
              Borrar
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Item({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
      <dd className="num text-xl font-semibold text-foreground">{value}</dd>
      {hint && <dd className="text-[0.8125rem] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function Overview({ p, fmt }: { p: Property; fmt: Formatters }) {
  return (
    <Block title="Valor y capital">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-x-8 gap-y-4">
        <Item label="Valor vigente" value={fmt.money(p.current_value)} hint={`Avalúo al ${dmy(p.current_value_date)}`} />
        <Item label="Saldo de préstamos vinculados" value={fmt.money(p.loans_outstanding)} />
        <Item label="Tu capital" value={fmt.money(p.equity)} hint="Valor vigente − saldo de los préstamos" />
        <Item label="Compra" value={fmt.money(p.purchase_price)} hint={`${dmy(p.purchase_date)}${p.purchase_outflow ? ` · salió ${fmt.money(p.purchase_outflow)} de ${p.purchase_account?.name ?? '—'}` : ''}`} />
        {p.status === 'sold' && (
          <Item
            label={`Venta (${p.sold_at ? dmy(p.sold_at) : '—'})`}
            value={fmt.money(p.sale_price ?? '0')}
            hint={`${Number(p.gain) < 0 ? 'Pérdida' : 'Ganancia'} informativa ${fmt.signedMoney(Number(p.gain ?? 0))}; no es ingreso`}
          />
        )}
      </dl>
    </Block>
  );
}

function ValuationsBlock({ d, fmt }: { d: PropertyDetailResponse; fmt: Formatters }) {
  const ref = useNoTabStops<HTMLDivElement>();
  const rows = d.valuations.map((v) => ({ date: v.date, value: Number(v.value) }));
  // Línea (no barras): el eje no parte de 0, se ajusta al rango de los avalúos para que el cambio se vea.
  const vals = rows.map((r) => r.value);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.25, hi * 0.02, 1);
  const domain: [number, number] = [Math.max(0, Math.floor((lo - pad) / 1000) * 1000), Math.ceil((hi + pad) / 1000) * 1000];
  const last = d.valuations[d.valuations.length - 1];
  const table = (
    <table className="w-full text-sm">
      <caption className="sr-only">Historial de avalúos</caption>
      <thead>
        <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
          <th className="py-2 font-medium">Fecha</th>
          <th className="py-2 text-right font-medium">Valor</th>
          <th className="py-2 pl-4 font-medium">Fuente</th>
          <th className="py-2 pl-4 font-medium">Nota</th>
        </tr>
      </thead>
      <tbody>
        {[...d.valuations].reverse().map((v) => (
          <tr key={v.id} className="border-b border-border last:border-0">
            <td className="num py-2">{dmy(v.date)}</td>
            <td className="num py-2 text-right font-semibold">{fmt.money(v.value)}</td>
            <td className="py-2 pl-4 text-muted-foreground">
              {valuationSourceLabel(v.source)}
              {v.is_initial ? ' · inicial' : ''}
            </td>
            <td className="py-2 pl-4 text-muted-foreground">{v.note ?? ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <ChartBlock title="Historial de avalúos" table={table}>
      {rows.length < 2 ? (
        <>
          <EmptyState>Con un segundo avalúo verás cómo cambia el valor.</EmptyState>
          {table}
        </>
      ) : (
        <figure className="m-0">
          <div ref={ref} className="h-64" role="img" aria-label={`Valor del inmueble por avalúo, de ${dmy(rows[0]!.date)} a ${dmy(last!.date)}; vigente ${fmt.money(last!.value)}.`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis dataKey="date" tickFormatter={(v: string) => dmy(v)} tick={axisTick} axisLine={false} tickLine={false} />
                <YAxis domain={domain} tickCount={5} tickFormatter={(v: number) => fmt.compact(v)} tick={axisTick} axisLine={false} tickLine={false} width={64} />
                <Tooltip
                  cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
                  content={({ active, payload, label }) =>
                    active && payload?.length ? (
                      <div className="rounded-small border border-border bg-popover px-3 py-2 text-[0.8125rem] shadow-md">
                        <p className="font-semibold text-foreground">{dmy(String(label))}</p>
                        <p className="num text-foreground">{fmt.money(Number(payload[0]!.value))}</p>
                      </div>
                    ) : null
                  }
                />
                <Line
                  dataKey="value"
                  type="stepAfter"
                  stroke="var(--series-1)"
                  strokeWidth={2}
                  dot={{ r: 4, fill: 'var(--series-1)', stroke: 'var(--card)', strokeWidth: 2 }}
                  activeDot={{ r: 5, stroke: 'var(--card)', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </figure>
      )}
    </ChartBlock>
  );
}

function LoansBlock({ d, fmt, onLink, onNotice }: { d: PropertyDetailResponse; fmt: Formatters; onLink?: () => void; onNotice: (m: string) => void }) {
  const unlink = useUnlinkLoan(onNotice);
  return (
    <Block
      title="Crédito vinculado"
      action={
        onLink && (
          <Button size="sm" variant="outline" onClick={onLink}>
            Vincular préstamo
          </Button>
        )
      }
    >
      {d.loans.length === 0 ? (
        <EmptyState>Sin préstamo vinculado. Si lo compraste con hipoteca, vincúlala para ver tu capital.</EmptyState>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {d.loans.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <Link to="/loans/$loanId" params={{ loanId: l.id }} className="font-medium text-link hover:underline">
                {l.name}
              </Link>
              <span className="num">Saldo {fmt.money(l.outstanding)}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-disabled={unlink.isPending || undefined}
                onClick={() => !unlink.isPending && unlink.mutate(l.id)}
                aria-label={`Desvincular el préstamo de ${l.name}`}
              >
                Desvincular
              </Button>
            </li>
          ))}
        </ul>
      )}
      {unlink.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(unlink.error)}
        </p>
      )}
    </Block>
  );
}

function ContractBlock({ d, fmt, onAction }: { d: PropertyDetailResponse; fmt: Formatters; onAction: (a: Action) => void }) {
  const c = d.property.active_contract ?? d.contracts.find((x) => x.deposit.held !== '0.00') ?? d.contracts[0] ?? null;
  const rents = d.rents.slice(0, 12);
  return (
    <Block title="Contrato y rentas">
      {!c ? (
        <EmptyState>Sin contrato de renta. Con «Nuevo contrato», la renta queda por confirmar cada mes el día de pago.</EmptyState>
      ) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid gap-0.5 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {c.tenant} <Badge variant="outline">{rentalStatusLabel(c.status)}</Badge>
              </p>
              <p className="num text-muted-foreground">
                {fmt.money(c.amount)} el día {c.payment_day} en {c.account.name} · desde {dmy(c.start_date)}
                {c.end_date ? ` hasta ${dmy(c.end_date)}` : ''}
              </p>
              <p className="num text-muted-foreground">
                Depósito en garantía:{' '}
                {c.deposit.received
                  ? c.deposit.settled_at
                    ? `devuelto ${fmt.money(c.deposit.returned ?? '0')}${Number(c.deposit.retained) > 0 ? ` · retenido ${fmt.money(c.deposit.retained ?? '0')} (Rentas)` : ''}`
                    : `${fmt.money(c.deposit.held)} por devolver (recibido el ${dmy(c.deposit.received_at ?? '')})`
                  : c.deposit.amount
                    ? `pactado ${fmt.money(c.deposit.amount)}, sin recibir`
                    : 'sin depósito'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!c.deposit.received && (
                <Button size="sm" variant="outline" onClick={() => onAction('receive')}>
                  Registrar depósito
                </Button>
              )}
              {c.deposit.received && !c.deposit.settled_at && (
                <Button size="sm" variant="outline" onClick={() => onAction('return')}>
                  Devolver depósito
                </Button>
              )}
              {c.status === 'active' && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => onAction('edit-contract')}>
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onAction('end-contract')}>
                    Terminar
                  </Button>
                </>
              )}
            </div>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            La renta se confirma en <Link to="/recurring" className="text-link hover:underline">Recurrentes</Link> o desde el teléfono (también sin conexión).
          </p>
          {rents.length > 0 && (
            <table className="w-full text-sm">
              <caption className="sr-only">Rentas recientes</caption>
              <thead>
                <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
                  <th className="py-2 font-medium">Fecha pactada</th>
                  <th className="py-2 font-medium">Estado</th>
                  <th className="py-2 text-right font-medium">Cobrado</th>
                </tr>
              </thead>
              <tbody>
                {rents.map((r) => (
                  <tr key={`${r.template_id}-${r.due_date}`} className="border-b border-border last:border-0">
                    <td className="num py-2">{dmy(r.due_date)}</td>
                    <td className="py-2 text-muted-foreground">{RENT_STATUS[r.status] ?? r.status}</td>
                    <td className="num py-2 text-right">{r.amount ? fmt.money(r.amount) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </Block>
  );
}

function ProfitabilityBlock({ d, fmt, propertyId }: { d: PropertyDetailResponse; fmt: Formatters; propertyId: string }) {
  const navigate = useNavigate();
  const pr = d.profitability;
  const [from, setFrom] = useState(pr.from);
  const [to, setTo] = useState(pr.to);
  const valid = isDate(from) && isDate(to) && from <= to;
  return (
    <Block title="Rentabilidad">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) void navigate({ to: '/investments/properties/$propertyId', params: { propertyId }, search: { from, to } });
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="prof-from">Desde</Label>
          <Input id="prof-from" type="date" className="h-10" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="prof-to">Hasta</Label>
          <Input id="prof-to" type="date" className="h-10" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
        <Button type="submit" variant="outline" className="h-10" aria-disabled={!valid || undefined}>
          Calcular
        </Button>
      </form>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-x-8 gap-y-4">
        <Item label="Rentas cobradas" value={fmt.money(pr.rents)} />
        <Item label="Gastos ligados" value={fmt.money(pr.expenses)} />
        <Item label="Neto" value={fmt.signedMoney(Number(pr.net))} />
        <Item label="Rendimiento anual" value={pr.annual_yield === null ? '—' : `${Number(pr.annual_yield).toFixed(2)} %`} hint="Neto anualizado ÷ valor vigente" />
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">
        {dmy(pr.from)} a {dmy(pr.to)} ({pr.days} días). No incluye los intereses de la hipoteca: se ven en el préstamo vinculado.
      </p>
    </Block>
  );
}

function ExpensesBlock({ d, fmt }: { d: PropertyDetailResponse; fmt: Formatters }) {
  return (
    <Block title="Gastos ligados">
      {d.expenses.length === 0 ? (
        <EmptyState>Al registrar un gasto (débito o tarjeta) elige este inmueble para ligarlo. Conserva su categoría.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Gastos ligados al inmueble</caption>
          <thead>
            <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
              <th className="py-2 font-medium">Fecha</th>
              <th className="py-2 font-medium">Descripción</th>
              <th className="py-2 font-medium">Categoría</th>
              <th className="py-2 text-right font-medium">Monto</th>
            </tr>
          </thead>
          <tbody>
            {d.expenses.slice(0, 50).map((e) => (
              <tr key={`${e.source}-${e.id}`} className="border-b border-border last:border-0">
                <td className="num py-2">{dmy(e.date)}</td>
                <td className="py-2">
                  {e.description}
                  {e.source === 'credit' ? <span className="text-muted-foreground"> · tarjeta</span> : null}
                </td>
                <td className="py-2 text-muted-foreground">{categoryLabel(e.category)}</td>
                <td className="num py-2 text-right">{fmt.money(e.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Block>
  );
}
