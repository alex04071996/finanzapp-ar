import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CircleAlert, Download, MoreHorizontal, Plus, TrendingDown, TrendingUp } from 'lucide-react';
import type { BrokersResponse, BrokerSummary, InstrumentDto, PositionDto, TradeSide } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { saveBlob } from '@/lib/api/client';
import { brokersApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { brokersQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { BrokerFormDialog, CashDialog, DividendDialog, InstrumentDialog, PriceDialog, TradeDialog, type CashMode } from './BrokerDialogs';
import { ExpectedDividendsBlock, InstrumentsBlock } from './ExpectedDividends';
import { instrumentTypeLabel, marketLabel, priceSourceLabel, useQtyFormatters } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — "Inversiones → Bolsa": casas de bolsa (efectivo, depositar, retirar
// con la división propuesta) y posiciones (títulos, costo promedio, valor de
// mercado con la fecha del precio; sin precio = costo, marcado). Todo entra al
// patrimonio total; la liquidez neta solo cambia al depositar o retirar.
// ─────────────────────────────────────────────────────────────────────────

type Dialog = { kind: 'broker' } | { kind: 'instrument'; instrument?: InstrumentDto } | { kind: 'trade'; side: TradeSide; brokerId?: string; instrumentId?: string } | { kind: 'dividend'; brokerId?: string } | { kind: 'price'; instrumentId?: string };

/** `dividend`: clave de un dividendo esperado (desde una alerta) cuya confirmación se abre. */
export function BrokersSection({ dividend, onDividendHandled }: { dividend?: string; onDividendHandled?: () => void } = {}) {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [cash, setCash] = useState<{ broker: BrokerSummary; mode: CashMode } | null>(null);
  const [notice, setNotice] = useState('');
  const q = useQuery(brokersQuery());
  const exporter = useMutation({ mutationFn: brokersApi.exportAll, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  const hasBrokers = (q.data?.items ?? []).some((b) => !b.archived);
  const hasInstruments = (q.data?.instruments ?? []).length > 0;
  const close = (o: boolean) => !o && setDialog(null);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="lg" className="h-10" onClick={() => setDialog({ kind: 'broker' })}>
          <Plus aria-hidden="true" />
          Nueva casa de bolsa
        </Button>
        {hasBrokers && (
          <>
            <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog({ kind: 'trade', side: 'buy' })}>
              Comprar
            </Button>
            <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog({ kind: 'trade', side: 'sell' })}>
              Vender
            </Button>
            <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog({ kind: 'dividend' })}>
              Dividendo
            </Button>
          </>
        )}
        {hasInstruments && (
          <Button size="lg" variant="outline" className="h-10" onClick={() => setDialog({ kind: 'price' })}>
            Precio
          </Button>
        )}
        <Button
          variant="outline"
          size="lg"
          className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
          aria-disabled={exporter.isPending || undefined}
          onClick={() => !exporter.isPending && exporter.mutate()}
        >
          <Download aria-hidden="true" />
          {exporter.isPending ? 'Exportando…' : 'Exportar'}
        </Button>
      </div>
      {notice && (
        <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      {exporter.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(exporter.error)}
        </p>
      )}
      {q.isPending ? (
        <Block title="Bolsa">
          <LoadingRows rows={3} label="Cargando bolsa" />
        </Block>
      ) : q.isError ? (
        <Block title="Bolsa">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <Totals data={q.data} />
          <ExpectedDividendsBlock data={q.data.expected_dividends} openKey={dividend} onKeyHandled={onDividendHandled} onSaved={setNotice} />
          <BrokerList items={q.data.items} onCash={(broker, mode) => setCash({ broker, mode })} onDividend={(brokerId) => setDialog({ kind: 'dividend', brokerId })} />
          <PositionsTable data={q.data} onTrade={(side, p) => setDialog({ kind: 'trade', side, brokerId: p.broker_id, instrumentId: p.instrument.id })} onPrice={(p) => setDialog({ kind: 'price', instrumentId: p.instrument.id })} />
          <InstrumentsBlock instruments={q.data.instruments} onEdit={(instrument) => setDialog({ kind: 'instrument', instrument })} onCreate={() => setDialog({ kind: 'instrument' })} />
        </>
      )}
      <BrokerFormDialog open={dialog?.kind === 'broker'} onOpenChange={close} onSaved={setNotice} />
      <InstrumentDialog open={dialog?.kind === 'instrument'} instrument={dialog?.kind === 'instrument' ? dialog.instrument : undefined} onOpenChange={close} onSaved={setNotice} />
      <TradeDialog
        open={dialog?.kind === 'trade'}
        side={dialog?.kind === 'trade' ? dialog.side : 'buy'}
        brokerId={dialog?.kind === 'trade' ? dialog.brokerId : undefined}
        instrumentId={dialog?.kind === 'trade' ? dialog.instrumentId : undefined}
        onOpenChange={close}
        onSaved={setNotice}
      />
      <DividendDialog open={dialog?.kind === 'dividend'} brokerId={dialog?.kind === 'dividend' ? dialog.brokerId : undefined} onOpenChange={close} onSaved={setNotice} />
      <PriceDialog open={dialog?.kind === 'price'} instrumentId={dialog?.kind === 'price' ? dialog.instrumentId : undefined} onOpenChange={close} onSaved={setNotice} />
      <CashDialog broker={cash?.broker ?? null} mode={cash?.mode ?? 'deposit'} onOpenChange={(o) => !o && setCash(null)} onSaved={setNotice} />
    </div>
  );
}

/** Plusvalía o ganancia: flecha + signo + texto (nunca solo color). */
export function GainText({ value, fmt, label }: { value: string | null; fmt: Formatters; label?: string }) {
  if (value === null) return <span className="text-muted-foreground">—</span>;
  const n = Number(value);
  if (n === 0) return <span className="num">{fmt.money(0)}</span>;
  const Icon = n < 0 ? TrendingDown : TrendingUp;
  return (
    <span className={`num inline-flex items-center gap-1 ${n < 0 ? 'text-negative' : 'text-positive'}`}>
      <Icon className="size-4" aria-hidden="true" />
      {label && <span className="sr-only">{label}</span>}
      {fmt.signedMoney(n)}
    </span>
  );
}

function Totals({ data }: { data: BrokersResponse }) {
  const fmt = useFormatters();
  const t = data.totals;
  const items: [string, React.ReactNode][] = [
    ['Efectivo en casas de bolsa', fmt.money(t.cash)],
    ['Posiciones a valor de mercado', fmt.money(t.positions_value)],
    ['Plusvalía no realizada', <GainText key="u" value={t.unrealized_gain} fmt={fmt} />],
    ['Ganancia realizada (informativa)', <GainText key="r" value={t.realized_gain} fmt={fmt} />],
  ];
  if (Number(t.dividends_pending) > 0) items.push(['Dividendos pendientes de retirar', fmt.money(t.dividends_pending)]);
  return (
    <Block title="Resumen de la bolsa">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        {items.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
            <dd className="num text-2xl font-semibold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">
        Total {fmt.money(t.total)}: entra a tu patrimonio total; tu liquidez neta solo cambia al depositar o retirar.
        {t.oldest_price_date && ` Precios al ${dmy(t.oldest_price_date)} o más recientes (de referencia).`}
        {t.unpriced_count > 0 && ` ${t.unpriced_count === 1 ? 'Una posición sin precio va' : `${t.unpriced_count} posiciones sin precio van`} al costo.`}
        {data.provider.active ? ' Precios automáticos activos.' : ' Precios manuales.'}
      </p>
    </Block>
  );
}

function BrokerList({ items, onCash, onDividend }: { items: BrokerSummary[]; onCash: (b: BrokerSummary, m: CashMode) => void; onDividend: (brokerId: string) => void }) {
  const fmt = useFormatters();
  const active = items.filter((b) => !b.archived);
  return (
    <Block title={`Casas de bolsa (${active.length})`}>
      {active.length === 0 ? (
        <EmptyState>No tienes casas de bolsa. Registra una con «Nueva casa de bolsa» y deposita para comprar.</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label="Casas de bolsa">
          {active.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-1">
                <Link to="/investments/brokers/$brokerId" params={{ brokerId: b.id }} className="text-base font-semibold text-link hover:underline">
                  {b.name}
                </Link>
                <p className="num text-sm text-foreground">
                  Efectivo {fmt.money(b.cash)} · posiciones {fmt.money(b.positions_value)} · total {fmt.money(b.total)}
                </p>
                {Number(b.dividends_pending) > 0 && <p className="num text-[0.8125rem] text-muted-foreground">Dividendos pendientes de retirar: {fmt.money(b.dividends_pending)}</p>}
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => onCash(b, 'deposit')}>
                  Depositar
                </Button>
                <Button size="sm" variant="outline" onClick={() => onCash(b, 'withdraw')} disabled={Number(b.cash) <= 0}>
                  Retirar
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon" variant="ghost" className="size-9" aria-label={`Más acciones de ${b.name}`}>
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => onDividend(b.id)}>Registrar dividendo</DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link to="/investments/brokers/$brokerId" params={{ brokerId: b.id }}>
                        Ver operaciones
                      </Link>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}

export function PositionsTable({
  data,
  brokerId,
  onTrade,
  onPrice,
}: {
  data: Pick<BrokersResponse, 'items' | 'positions'>;
  brokerId?: string;
  onTrade: (side: TradeSide, p: PositionDto) => void;
  onPrice: (p: PositionDto) => void;
}) {
  const fmt = useFormatters();
  const q = useQtyFormatters();
  const nameOf = new Map(data.items.map((b) => [b.id, b.name]));
  const rows = data.positions.filter((p) => (!brokerId || p.broker_id === brokerId) && (Number(p.titles) > 0 || Number(p.realized_gain) !== 0));
  return (
    <Block title="Posiciones">
      {rows.length === 0 ? (
        <EmptyState>Sin posiciones. Registra una compra con «Comprar».</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Posiciones por casa de bolsa e instrumento</caption>
            <thead>
              <tr className="border-b border-border text-left text-[0.8125rem] text-muted-foreground">
                <th className="py-2 font-medium">Instrumento</th>
                {!brokerId && <th className="py-2 pl-4 font-medium">Casa de bolsa</th>}
                <th className="py-2 pl-4 text-right font-medium">Títulos</th>
                <th className="py-2 pl-4 text-right font-medium">Costo promedio</th>
                <th className="py-2 pl-4 text-right font-medium">Valor de mercado</th>
                <th className="py-2 pl-4 text-right font-medium">Plusvalía</th>
                <th className="py-2 pl-4 text-right font-medium">Realizada</th>
                <th className="py-2 pl-2">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const open = Number(p.titles) > 0;
                return (
                  <tr key={`${p.broker_id}-${p.instrument.id}`} className={`border-b border-border last:border-0 ${open ? '' : 'text-muted-foreground'}`}>
                    <td className="py-2">
                      <span className="font-semibold">{p.instrument.ticker}</span>
                      <span className="block text-[0.8125rem] text-muted-foreground">
                        {instrumentTypeLabel(p.instrument.type)} · {marketLabel(p.instrument.market)}
                        {p.instrument.name ? ` · ${p.instrument.name}` : ''}
                      </span>
                    </td>
                    {!brokerId && <td className="py-2 pl-4">{nameOf.get(p.broker_id) ?? ''}</td>}
                    <td className="num py-2 pl-4 text-right">{open ? q.qty(p.titles) : 'Cerrada'}</td>
                    <td className="num py-2 pl-4 text-right">{open ? q.price(p.avg_cost) : '—'}</td>
                    <td className="num py-2 pl-4 text-right">
                      {open ? (
                        <>
                          <span className="font-semibold">{fmt.money(p.market_value)}</span>
                          <span className="block text-[0.8125rem] text-muted-foreground">
                            {p.priced && p.last_price ? (
                              `${q.price(p.last_price.price)} al ${dmy(p.last_price.date)} (${priceSourceLabel(p.last_price.source)})`
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                <CircleAlert className="size-3.5 text-warning" aria-hidden="true" />
                                Sin precio: al costo
                              </span>
                            )}
                          </span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2 pl-4 text-right">{open ? <GainText value={p.unrealized_gain} fmt={fmt} label="Plusvalía no realizada" /> : '—'}</td>
                    <td className="py-2 pl-4 text-right">
                      <GainText value={p.realized_gain} fmt={fmt} label="Ganancia realizada" />
                    </td>
                    <td className="py-2 pl-2 text-right">
                      {open && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon" variant="ghost" className="size-9" aria-label={`Acciones de ${p.instrument.ticker}`}>
                              <MoreHorizontal aria-hidden="true" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => onTrade('buy', p)}>Comprar más</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onTrade('sell', p)}>Vender</DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => onPrice(p)}>Registrar precio</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.some((p) => !p.priced && Number(p.titles) > 0) && (
        <p className="text-[0.8125rem] text-muted-foreground">
          <Badge variant="outline" className="mr-1">
            Sin precio
          </Badge>
          Registra un precio manual para valuarla a mercado.
        </p>
      )}
    </Block>
  );
}
