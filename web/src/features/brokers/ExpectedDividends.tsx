import { useState, type FormEvent } from 'react';
import { CalendarClock } from 'lucide-react';
import type { ExpectedDividendDto, ExpectedDividendsResponse, InstrumentDto } from '@finanzapp/contracts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { brokersApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { Block, EmptyState } from '@/features/resumen/Block';
import { DateField, FormActions, FormError } from '@/features/movements/forms/fields';
import { NumberField, Shell, useOp } from './BrokerDialogs';
import { dividendSummary, instrumentTypeLabel, isDate, marketLabel, num, okNum, useQtyFormatters } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b-1 — dividendos esperados: "por confirmar" (fecha estimada ≤ hoy) con
// confirmar (neto real prellenado con el estimado) u omitir, y los próximos 60 días
// sin acciones. Confirmar abona al efectivo de la casa de bolsa: no es ingreso
// hasta que se retira. Omitir no crea movimiento. Más el catálogo de emisoras.
// ─────────────────────────────────────────────────────────────────────────

export function ExpectedDividendsBlock({
  data,
  brokerId,
  openKey,
  onKeyHandled,
  onSaved,
}: {
  data: ExpectedDividendsResponse | undefined;
  brokerId?: string;
  openKey?: string; // desde una alerta: abre su confirmación
  onKeyHandled?: () => void;
  onSaved: (m: string) => void;
}) {
  const fmt = useFormatters();
  const q = useQtyFormatters();
  const [confirming, setConfirming] = useState<ExpectedDividendDto | null>(null);
  const [skipping, setSkipping] = useState<ExpectedDividendDto | null>(null);
  const [handledKey, setHandledKey] = useState<string | undefined>(undefined);
  if (!data) return null; // servidor < v1.22.0
  const mine = (o: ExpectedDividendDto) => !brokerId || o.broker.id === brokerId;
  const pending = data.pending.filter(mine);
  const upcoming = data.upcoming.filter(mine);
  // Abrir una sola vez la confirmación pedida por la alerta (si sigue por confirmar).
  if (openKey && openKey !== handledKey) {
    setHandledKey(openKey);
    const hit = pending.find((o) => o.key === openKey);
    if (hit) setConfirming(hit);
    else onKeyHandled?.();
  }
  if (!pending.length && !upcoming.length) return null;
  const close = () => {
    setConfirming(null);
    onKeyHandled?.();
  };
  const where = (o: ExpectedDividendDto) => (brokerId ? '' : ` · ${o.broker.name}`);
  return (
    <Block title={`Dividendos por confirmar (${pending.length})`}>
      {pending.length === 0 ? (
        <EmptyState>Nada por confirmar. Los próximos aparecen abajo.</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label="Dividendos por confirmar">
          {pending.map((o) => (
            <li key={o.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-0.5">
                <span className="font-semibold">
                  {o.instrument.ticker}
                  <span className="font-normal text-muted-foreground">{where(o)}</span>
                </span>
                <span className="num text-[0.8125rem] text-muted-foreground">
                  Fecha estimada {dmy(o.due_date)} · {q.qty(o.titles)} títulos × {q.price(o.per_share)} = estimado {fmt.money(o.estimated)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={() => setConfirming(o)}>
                  Confirmar
                </Button>
                <Button size="sm" variant="outline" onClick={() => setSkipping(o)}>
                  Omitir
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {upcoming.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-border pt-3">
          <h3 className="text-sm font-semibold">Próximos 60 días</h3>
          <ul className="flex flex-col gap-1" aria-label="Próximos dividendos esperados">
            {upcoming.map((o) => (
              <li key={o.key} className="num flex items-center gap-2 text-[0.8125rem] text-muted-foreground">
                <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
                {dmy(o.due_date)} · {o.instrument.ticker}
                {where(o)} · estimado {fmt.money(o.estimated)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[0.8125rem] text-muted-foreground">
        Confirmar abona el neto al efectivo de la casa de bolsa; solo cuenta como ingreso («Rendimientos») cuando lo retiras al banco. Omitir no registra nada.
      </p>
      <ConfirmExpectedDialog item={confirming} onOpenChange={(o) => !o && close()} onSaved={onSaved} />
      <SkipExpectedDialog item={skipping} onOpenChange={(o) => !o && setSkipping(null)} onSaved={onSaved} />
    </Block>
  );
}

function ConfirmExpectedDialog({ item, onOpenChange, onSaved }: { item: ExpectedDividendDto | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell
      open={item !== null}
      onOpenChange={onOpenChange}
      title={item ? `Confirmar dividendo de ${item.instrument.ticker}` : 'Confirmar dividendo'}
      description="Escribe el neto que realmente llegó a la casa de bolsa. El bruto y la retención son opcionales."
    >
      {item && <ConfirmExpectedForm key={item.key} item={item} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function ConfirmExpectedForm({ item, onCancel, onDone }: { item: ExpectedDividendDto; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const [net, setNet] = useState(item.estimated);
  const [withheld, setWithheld] = useState('');
  const [gross, setGross] = useState('');
  const [date, setDate] = useState(item.due_date <= today ? item.due_date : today);
  const [more, setMore] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(
    () =>
      brokersApi.confirmExpected(item.broker.id, {
        instrument_id: item.instrument.id,
        month: item.month,
        net: num(net),
        date,
        ...(withheld.trim() ? { withheld: num(withheld) } : {}),
        ...(gross.trim() ? { gross: num(gross) } : {}),
      }),
    (r) => onDone(r.message),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!okNum(net, 4)) errs.net = 'Mayor a 0, hasta 4 decimales';
    if (withheld.trim() && !okNum(withheld, 4, true)) errs.withheld = '0 o más, hasta 4 decimales';
    if (gross.trim() && !okNum(gross, 4)) errs.gross = 'Mayor a 0, hasta 4 decimales';
    else if (gross.trim() && !errs.net && num(gross) < num(net)) errs.gross = 'No puede ser menor que el neto';
    if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (errs.withheld || errs.gross) setMore(true);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <p className="num rounded-lg bg-muted px-3 py-2 text-sm">
        {item.broker.name} · estimado {fmt.money(item.estimated)} ({item.titles} títulos al {dmy(item.due_date)})
      </p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <NumberField label="Neto recibido" value={net} onChange={setNet} error={errors.net} placeholder="0.00" autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      {more ? (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <NumberField label="Retención (opcional)" value={withheld} onChange={setWithheld} error={errors.withheld} placeholder="0.00" />
          <NumberField label="Bruto (opcional)" value={gross} onChange={setGross} error={errors.gross} placeholder="0.00" />
        </div>
      ) : (
        <Button type="button" variant="link" className="h-auto justify-self-start p-0 text-link" onClick={() => setMore(true)}>
          Agregar bruto y retención
        </Button>
      )}
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Confirmar dividendo" onCancel={onCancel} />
    </form>
  );
}

function SkipExpectedDialog({ item, onOpenChange, onSaved }: { item: ExpectedDividendDto | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  const op = useOp(
    () => brokersApi.skipExpected(item!.broker.id, { instrument_id: item!.instrument.id, month: item!.month }),
    (r) => (onOpenChange(false), onSaved(r.message)),
  );
  return (
    <AlertDialog open={item !== null} onOpenChange={(o) => !op.isPending && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{item ? `¿Omitir el dividendo de ${item.instrument.ticker}?` : 'Omitir dividendo'}</AlertDialogTitle>
          <AlertDialogDescription>
            {item ? `${item.broker.name}, fecha estimada ${dmy(item.due_date)}. No se registra ningún movimiento y deja de aparecer por confirmar.` : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <FormError message={op.isError ? errorMessage(op.error) : null} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={op.isPending}>Cancelar</AlertDialogCancel>
          <Button className="aria-disabled:cursor-progress aria-disabled:opacity-70" aria-disabled={op.isPending || undefined} onClick={() => !op.isPending && item && op.mutate(undefined)}>
            {op.isPending ? 'Omitiendo…' : 'Omitir'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Catálogo de emisoras (clave, tipo, mercado, último precio y dividendos) con "Editar". */
export function InstrumentsBlock({ instruments, onEdit, onCreate }: { instruments: InstrumentDto[]; onEdit: (i: InstrumentDto) => void; onCreate: () => void }) {
  const q = useQtyFormatters();
  return (
    <Block title={`Emisoras (${instruments.length})`}>
      {instruments.length === 0 ? (
        <EmptyState>Tu catálogo está vacío: se llena al comprar con una clave nueva o con «Nueva emisora».</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label="Emisoras">
          {instruments.map((i) => {
            const div = dividendSummary(i, q.price);
            return (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-0.5">
                  <span className="font-semibold">
                    {i.ticker}
                    {i.name && <span className="font-normal text-muted-foreground"> · {i.name}</span>}
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground">
                    {instrumentTypeLabel(i.type)} · {marketLabel(i.market)}
                    {i.last_price ? ` · ${q.price(i.last_price.price)} al ${dmy(i.last_price.date)}` : ' · sin precio'}
                  </span>
                  <span className="text-[0.8125rem] text-muted-foreground">{div ?? 'Sin dividendos esperados'}</span>
                </div>
                <Button size="sm" variant="outline" onClick={() => onEdit(i)} aria-label={`Editar ${i.ticker}`}>
                  Editar
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        <Button size="sm" variant="outline" onClick={onCreate}>
          Nueva emisora
        </Button>
      </div>
    </Block>
  );
}
