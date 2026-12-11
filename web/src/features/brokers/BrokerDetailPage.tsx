import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, MoreHorizontal, Trash2 } from 'lucide-react';
import type { BrokerCashMovementDto, BrokerDetailResponse, DividendDto, InstrumentPriceDto, TradeDto, TradeSide } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PageHeader } from '@/components/layout/PageHeader';
import { brokersApi } from '@/lib/api/endpoints';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { brokerDetailQuery, brokersQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { BrokerFormDialog, CashDialog, ConfirmDelete, DividendDialog, PriceDialog, TradeDialog, type CashMode } from './BrokerDialogs';
import { GainText, PositionsTable } from './BrokersSection';
import { ExpectedDividendsBlock } from './ExpectedDividends';
import { cashKindLabel, priceSourceLabel, tradeSideLabel, useQtyFormatters } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — detalle de una casa de bolsa: posiciones, operaciones, dividendos,
// movimientos de efectivo y precios. Corregir = borrar y volver a registrar
// (borrar recalcula el costo promedio; nunca deja títulos ni efectivo negativos).
// ─────────────────────────────────────────────────────────────────────────

type Del =
  | { kind: 'trade'; item: TradeDto }
  | { kind: 'dividend'; item: DividendDto }
  | { kind: 'cash'; item: BrokerCashMovementDto }
  | { kind: 'price'; item: InstrumentPriceDto }
  | { kind: 'broker' };

export function BrokerDetailPage({ brokerId }: { brokerId: string }) {
  const navigate = useNavigate();
  const fmt = useFormatters();
  const q = useQuery(brokerDetailQuery(brokerId));
  const all = useQuery(brokersQuery()); // Fase 10b-1: dividendos esperados de esta casa
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [cash, setCash] = useState<CashMode | null>(null);
  const [trade, setTrade] = useState<{ side: TradeSide; instrumentId?: string } | null>(null);
  const [dividend, setDividend] = useState(false);
  const [price, setPrice] = useState<{ instrumentId?: string } | null>(null);
  const [del, setDel] = useState<Del | null>(null);
  const d = q.data;
  const b = d?.broker ?? null;

  return (
    <div className="flex flex-col gap-5">
      <Link to="/investments" search={{ tab: 'brokers' }} className="flex w-fit items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Bolsa
      </Link>
      {q.isPending ? (
        <Block title="Casa de bolsa">
          <LoadingRows rows={4} label="Cargando casa de bolsa" />
        </Block>
      ) : q.isError || !d || !b ? (
        <Block title="Casa de bolsa">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <PageHeader title={b.name} description={b.archived ? 'Archivada' : (b.note ?? 'Casa de bolsa')} />
            {!b.archived && (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="lg" className="h-10" onClick={() => setTrade({ side: 'buy' })}>
                  Comprar
                </Button>
                <Button size="lg" variant="outline" className="h-10" onClick={() => setTrade({ side: 'sell' })}>
                  Vender
                </Button>
                <Button size="lg" variant="outline" className="h-10" onClick={() => setCash('deposit')}>
                  Depositar
                </Button>
                <Button size="lg" variant="outline" className="h-10" onClick={() => setCash('withdraw')} disabled={Number(b.cash) <= 0}>
                  Retirar
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-10" aria-label={`Más acciones de ${b.name}`}>
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => setDividend(true)}>Registrar dividendo</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setPrice({})}>Registrar precio</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setEditing(true)}>Editar</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDel({ kind: 'broker' })}>
                      {b.has_history ? 'Archivar' : 'Borrar'}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
          </div>
          {notice && (
            <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          <Block title="Resumen">
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-10 gap-y-4">
              {(
                [
                  ['Efectivo', fmt.money(b.cash)],
                  ['Posiciones', fmt.money(b.positions_value)],
                  ['Total', fmt.money(b.total)],
                  ['Dividendos pendientes de retirar', fmt.money(b.dividends_pending)],
                  ['Plusvalía no realizada', <GainText key="u" value={b.unrealized_gain} fmt={fmt} />],
                  ['Ganancia realizada', <GainText key="r" value={b.realized_gain} fmt={fmt} />],
                ] as [string, React.ReactNode][]
              ).map(([label, value]) => (
                <div key={label} className="flex flex-col gap-0.5">
                  <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
                  <dd className="num text-xl font-semibold text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </Block>
          <ExpectedDividendsBlock data={all.data?.expected_dividends} brokerId={b.id} onSaved={setNotice} />
          <PositionsTable data={{ items: [b], positions: d.positions }} brokerId={b.id} onTrade={(side, p) => setTrade({ side, instrumentId: p.instrument.id })} onPrice={(p) => setPrice({ instrumentId: p.instrument.id })} />
          <Trades d={d} onDelete={(item) => setDel({ kind: 'trade', item })} />
          <Dividends d={d} onDelete={(item) => setDel({ kind: 'dividend', item })} />
          <CashMovements d={d} onDelete={(item) => setDel({ kind: 'cash', item })} />
          <Prices d={d} onDelete={(item) => setDel({ kind: 'price', item })} />

          <BrokerFormDialog open={editing} broker={b} onOpenChange={setEditing} onSaved={setNotice} />
          <CashDialog broker={cash ? b : null} mode={cash ?? 'deposit'} onOpenChange={(o) => !o && setCash(null)} onSaved={setNotice} />
          <TradeDialog open={trade !== null} side={trade?.side ?? 'buy'} brokerId={b.id} instrumentId={trade?.instrumentId} onOpenChange={(o) => !o && setTrade(null)} onSaved={setNotice} />
          <DividendDialog open={dividend} brokerId={b.id} onOpenChange={setDividend} onSaved={setNotice} />
          <PriceDialog open={price !== null} instrumentId={price?.instrumentId} onOpenChange={(o) => !o && setPrice(null)} onSaved={setNotice} />
          <ConfirmDelete
            open={del !== null}
            onOpenChange={(o) => !o && setDel(null)}
            onDone={(m) => (del?.kind === 'broker' ? void navigate({ to: '/investments', search: { tab: 'brokers' } }) : setNotice(m))}
            {...deleteCopy(del, b.id, b.has_history)}
          />
        </>
      )}
    </div>
  );
}

function deleteCopy(del: Del | null, brokerId: string, hasHistory: boolean): { title: string; description: string; confirmLabel?: string; doneMessage: string; action: () => Promise<unknown> } {
  switch (del?.kind) {
    case 'trade':
      return {
        title: `¿Borrar la ${tradeSideLabel(del.item.side).toLowerCase()} de ${del.item.instrument.ticker}?`,
        description: 'Se recalcula el costo promedio y se regresa su efecto en el efectivo. No se permite si dejaría títulos o efectivo negativos.',
        doneMessage: 'Operación borrada',
        action: () => brokersApi.removeTrade(del.item.id),
      };
    case 'dividend':
      return { title: '¿Borrar el dividendo?', description: 'Se resta del efectivo de la casa de bolsa. No se permite si ya se retiró como rendimiento.', doneMessage: 'Dividendo borrado', action: () => brokersApi.removeDividend(del.item.id) };
    case 'cash':
      return {
        title: `¿Deshacer el ${cashKindLabel(del.item.kind).toLowerCase()}?`,
        description: del.item.account ? `También se deshace el movimiento en «${del.item.account.name}».` : 'Se resta del efectivo de la casa de bolsa.',
        confirmLabel: 'Deshacer',
        doneMessage: 'Movimiento deshecho',
        action: () => brokersApi.removeCashMovement(del.item.id),
      };
    case 'price':
      return { title: '¿Borrar el precio?', description: 'El valor de mercado usará el precio anterior (o el costo, si no hay).', doneMessage: 'Precio borrado', action: () => brokersApi.removePrice(del.item.id) };
    case 'broker':
      return {
        title: hasHistory ? '¿Archivar la casa de bolsa?' : '¿Borrar la casa de bolsa?',
        description: hasHistory ? 'Conserva su historial. Solo se puede sin efectivo ni posiciones abiertas.' : 'No tiene movimientos: se borra.',
        confirmLabel: hasHistory ? 'Archivar' : 'Borrar',
        doneMessage: 'Listo',
        action: () => brokersApi.remove(brokerId),
      };
    default:
      return { title: '', description: '', doneMessage: '', action: async () => undefined };
  }
}

function DeleteButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button size="icon" variant="ghost" className="size-9" aria-label={label} onClick={onClick}>
      <Trash2 aria-hidden="true" />
    </Button>
  );
}

const TH = 'py-2 font-medium';
const HEAD = 'border-b border-border text-left text-[0.8125rem] text-muted-foreground';
const ROW = 'border-b border-border last:border-0';

function Trades({ d, onDelete }: { d: BrokerDetailResponse; onDelete: (t: TradeDto) => void }) {
  const fmt = useFormatters();
  const q = useQtyFormatters();
  return (
    <Block title="Operaciones">
      {d.trades.length === 0 ? (
        <EmptyState>Sin operaciones.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Compras y ventas</caption>
            <thead>
              <tr className={HEAD}>
                <th className={TH}>Fecha</th>
                <th className={`${TH} pl-4`}>Operación</th>
                <th className={`${TH} pl-4 text-right`}>Títulos</th>
                <th className={`${TH} pl-4 text-right`}>Precio</th>
                <th className={`${TH} pl-4 text-right`}>Comisión + IVA</th>
                <th className={`${TH} pl-4 text-right`}>Costo / neto</th>
                <th className={`${TH} pl-4 text-right`}>Ganancia</th>
                <th className="py-2 pl-2">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.trades.map((t) => (
                <tr key={t.id} className={ROW}>
                  <td className="num py-2">{dmy(t.date)}</td>
                  <td className="py-2 pl-4">
                    {tradeSideLabel(t.side)} {t.instrument.ticker}
                    {t.opening && <span className="block text-[0.8125rem] text-muted-foreground">Ya la tenía</span>}
                  </td>
                  <td className="num py-2 pl-4 text-right">{q.qty(t.titles)}</td>
                  <td className="num py-2 pl-4 text-right">{q.price(t.price)}</td>
                  <td className="num py-2 pl-4 text-right">{q.price(Number(t.commission) + Number(t.vat))}</td>
                  <td className="num py-2 pl-4 text-right font-semibold">{fmt.money(t.total)}</td>
                  <td className="py-2 pl-4 text-right">{t.side === 'sell' ? <GainText value={t.realized_gain} fmt={fmt} label="Ganancia realizada" /> : ''}</td>
                  <td className="py-2 pl-2 text-right">
                    <DeleteButton label={`Borrar la operación del ${dmy(t.date)}`} onClick={() => onDelete(t)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Block>
  );
}

function Dividends({ d, onDelete }: { d: BrokerDetailResponse; onDelete: (x: DividendDto) => void }) {
  const fmt = useFormatters();
  return (
    <Block title="Dividendos">
      {d.dividends.length === 0 ? (
        <EmptyState>Sin dividendos.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Dividendos abonados</caption>
          <thead>
            <tr className={HEAD}>
              <th className={TH}>Fecha</th>
              <th className={`${TH} pl-4`}>Instrumento</th>
              <th className={`${TH} pl-4 text-right`}>Bruto</th>
              <th className={`${TH} pl-4 text-right`}>Retención</th>
              <th className={`${TH} pl-4 text-right`}>Neto</th>
              <th className="py-2 pl-2">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {d.dividends.map((x) => (
              <tr key={x.id} className={ROW}>
                <td className="num py-2">{dmy(x.date)}</td>
                <td className="py-2 pl-4">{x.instrument?.ticker ?? '—'}</td>
                <td className="num py-2 pl-4 text-right">{x.gross ? fmt.money(x.gross) : '—'}</td>
                <td className="num py-2 pl-4 text-right">{fmt.money(x.withheld)}</td>
                <td className="num py-2 pl-4 text-right font-semibold">{fmt.money(x.net)}</td>
                <td className="py-2 pl-2 text-right">
                  <DeleteButton label={`Borrar el dividendo del ${dmy(x.date)}`} onClick={() => onDelete(x)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-[0.8125rem] text-muted-foreground">Un dividendo cuenta como ingreso («Rendimientos») solo cuando lo retiras al banco.</p>
    </Block>
  );
}

function CashMovements({ d, onDelete }: { d: BrokerDetailResponse; onDelete: (x: BrokerCashMovementDto) => void }) {
  const fmt = useFormatters();
  return (
    <Block title="Movimientos de efectivo">
      {d.cash_movements.length === 0 ? (
        <EmptyState>Sin depósitos ni retiros.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Depósitos y retiros</caption>
          <thead>
            <tr className={HEAD}>
              <th className={TH}>Fecha</th>
              <th className={`${TH} pl-4`}>Movimiento</th>
              <th className={`${TH} pl-4`}>Cuenta</th>
              <th className={`${TH} pl-4 text-right`}>Monto</th>
              <th className="py-2 pl-2">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {d.cash_movements.map((m) => (
              <tr key={m.id} className={ROW}>
                <td className="num py-2">{dmy(m.date)}</td>
                <td className="py-2 pl-4">
                  {cashKindLabel(m.kind)}
                  {m.kind === 'withdrawal' && Number(m.yield_part) > 0 && (
                    <span className="num block text-[0.8125rem] text-muted-foreground">
                      {fmt.money(m.yield_part)} de rendimientos + {fmt.money(m.capital_part)} de capital
                    </span>
                  )}
                </td>
                <td className="py-2 pl-4">{m.account?.name ?? '—'}</td>
                <td className="num py-2 pl-4 text-right font-semibold">{m.kind === 'withdrawal' ? fmt.money(-Number(m.amount)) : fmt.money(m.amount)}</td>
                <td className="py-2 pl-2 text-right">
                  <DeleteButton label={`Deshacer el movimiento del ${dmy(m.date)}`} onClick={() => onDelete(m)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Block>
  );
}

function Prices({ d, onDelete }: { d: BrokerDetailResponse; onDelete: (x: InstrumentPriceDto) => void }) {
  const q = useQtyFormatters();
  const tickerOf = new Map([...d.trades.map((t) => [t.instrument.id, t.instrument.ticker] as const), ...d.positions.map((p) => [p.instrument.id, p.instrument.ticker] as const)]);
  return (
    <Block title="Precios">
      {d.prices.length === 0 ? (
        <EmptyState>Sin precios: las posiciones se valúan al costo.</EmptyState>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Precios registrados</caption>
          <thead>
            <tr className={HEAD}>
              <th className={TH}>Fecha</th>
              <th className={`${TH} pl-4`}>Instrumento</th>
              <th className={`${TH} pl-4 text-right`}>Precio</th>
              <th className={`${TH} pl-4`}>Fuente</th>
              <th className="py-2 pl-2">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {d.prices.slice(0, 30).map((p) => (
              <tr key={p.id} className={ROW}>
                <td className="num py-2">{dmy(p.date)}</td>
                <td className="py-2 pl-4">{tickerOf.get(p.instrument_id) ?? '—'}</td>
                <td className="num py-2 pl-4 text-right">{q.price(p.price)}</td>
                <td className="py-2 pl-4 text-muted-foreground">{priceSourceLabel(p.source)}</td>
                <td className="py-2 pl-2 text-right">
                  <DeleteButton label={`Borrar el precio del ${dmy(p.date)}`} onClick={() => onDelete(p)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Block>
  );
}
