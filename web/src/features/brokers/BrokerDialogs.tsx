import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { BrokerDetailResponse, BrokerSummary, InstrumentDto, InstrumentMarket, InstrumentType, TradeSide } from '@finanzapp/contracts';
import { MONTH_LABELS, MONTH_SHORT_LABELS } from '@finanzapp/labels';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { brokersApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation, brokersQuery } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { DateField, Field, FormActions, FormError, MoneyField, SelectField, TextField, useAccountOptions } from '@/features/movements/forms/fields';
import { okMoney } from '@/features/properties/logic';
import {
  dividendConfigBody,
  dividendConfigOf,
  emptyDividendConfig,
  INSTRUMENT_TYPES,
  normTicker,
  validateDividendConfig,
  type DividendConfigErrors,
  type DividendConfigState,
  instrumentTypeLabel,
  isDate,
  lastUsedBroker,
  MARKETS,
  marketLabel,
  num,
  okNum,
  proposedYield,
  tradeBody,
  tradeEstimate,
  useQtyFormatters,
  validateTrade,
  type TradeErrors,
  type TradeFormState,
} from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10b — diálogos de la bolsa. Formularios cortos con valores por omisión:
// fecha de hoy, la última casa de bolsa usada y la comisión e IVA de su último
// trade. Depositar es traspaso (no gasto); del retiro, solo la parte
// "rendimiento" (≤ dividendos pendientes) es ingreso.
// ─────────────────────────────────────────────────────────────────────────

const NEW = '__new__';

export function useOp<T, R>(fn: (v: T) => Promise<R>, onDone: (r: R) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (r) => {
      await afterOperation(qc);
      onDone(r);
    },
  });
}

export function Shell({ open, onOpenChange, title, description, children }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description: string; children: ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open && children}
      </DialogContent>
    </Dialog>
  );
}

/** Campo numérico con decimales (títulos, precios, comisiones). */
export function NumberField(props: { label: string; value: string; onChange: (v: string) => void; error?: string; hint?: ReactNode; placeholder?: string; autoFocus?: boolean }) {
  return (
    <Field label={props.label} error={props.error} hint={props.hint}>
      {(a) => (
        <Input
          {...a}
          className="num h-11 md:h-10"
          inputMode="decimal"
          autoComplete="off"
          placeholder={props.placeholder ?? '0'}
          value={props.value}
          autoFocus={props.autoFocus}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

const brokerOptions = (items: BrokerSummary[], fmt: (v: string) => string) => items.filter((b) => !b.archived).map((b) => ({ value: b.id, label: b.name, detail: fmt(b.cash) }));

// ── Alta / edición de casa de bolsa ─────────────────────────────────────
export function BrokerFormDialog({ open, onOpenChange, broker, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; broker?: BrokerSummary; onSaved: (m: string) => void }) {
  const today = useToday();
  const navigate = useNavigate();
  const [name, setName] = useState(broker?.name ?? '');
  const [opening, setOpening] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState(broker?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(
    () =>
      broker
        ? brokersApi.update(broker.id, { name: name.trim(), note: note.trim() || null })
        : brokersApi.create({ name: name.trim(), ...(opening.trim() ? { opening_cash: num(opening), date } : {}), note: note.trim() || null }),
    (r: BrokerDetailResponse) => {
      onOpenChange(false);
      onSaved(broker ? 'Casa de bolsa actualizada' : `Casa de bolsa registrada: ${r.broker.name}`);
      if (!broker) void navigate({ to: '/investments/brokers/$brokerId', params: { brokerId: r.broker.id } });
    },
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Escribe el nombre';
    if (opening.trim() && !okNum(opening, 4, true)) errs.opening = '0 o más, hasta 4 decimales';
    if (opening.trim() && (!isDate(date) || date > today)) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={broker ? `Editar: ${broker.name}` : 'Nueva casa de bolsa'}
      description="Su efectivo es dinero invertido: no cuenta en tu liquidez neta, sí en tu patrimonio total."
    >
      <form onSubmit={submit} className="grid gap-4" noValidate>
        <TextField label="Nombre" value={name} onChange={setName} error={errors.name} maxLength={120} placeholder="Ej. Mi casa de bolsa" />
        {!broker && (
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <NumberField
              label="Efectivo que ya tiene (opcional)"
              value={opening}
              onChange={setOpening}
              error={errors.opening}
              placeholder="0.00"
              hint="Sin salida de tus cuentas. Para pasar dinero del banco, usa «Depositar»."
            />
            {opening.trim() && <DateField value={date} onChange={setDate} error={errors.date} />}
          </div>
        )}
        <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={500} />
        <FormError message={save.isError ? errorMessage(save.error) : null} />
        <FormActions busy={save.isPending} submitLabel={broker ? 'Guardar cambios' : 'Registrar casa de bolsa'} onCancel={() => onOpenChange(false)} />
      </form>
    </Shell>
  );
}

// ── Depositar / retirar ─────────────────────────────────────────────────
export type CashMode = 'deposit' | 'withdraw';

export function CashDialog({ broker, mode, onOpenChange, onSaved }: { broker: BrokerSummary | null; mode: CashMode; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell
      open={broker !== null}
      onOpenChange={onOpenChange}
      title={`${mode === 'deposit' ? 'Depositar a' : 'Retirar de'} ${broker?.name ?? ''}`}
      description={
        mode === 'deposit'
          ? 'Pasa dinero de tu cuenta a la casa de bolsa. Es un traspaso: no es gasto y baja tu liquidez neta.'
          : 'Regresa dinero a tu cuenta. La parte de dividendos cuenta como «Rendimientos»; el resto es capital.'
      }
    >
      {broker && <CashForm broker={broker} mode={mode} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
    </Shell>
  );
}

function CashForm({ broker, mode, onCancel, onDone }: { broker: BrokerSummary; mode: CashMode; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const accounts = useAccountOptions();
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [yieldText, setYieldText] = useState<string | null>(null); // null = la propuesta
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const pending = Number(broker.dividends_pending);
  const proposal = proposedYield(okMoney(amount) ? num(amount) : 0, pending);
  const yieldValue = yieldText ?? (proposal > 0 ? proposal.toFixed(2) : '0');
  const save = useOp(
    () =>
      mode === 'deposit'
        ? brokersApi.deposit(broker.id, { account_id: accountId, amount: num(amount), date, note: note.trim() || null })
        : brokersApi.withdraw(broker.id, { account_id: accountId, amount: num(amount), yield_part: num(yieldValue), date, note: note.trim() || null }),
    (r) => onDone(r.message),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!accountId) errs.account = 'Elige la cuenta';
    if (!okMoney(amount)) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    else if (mode === 'withdraw' && num(amount) > Number(broker.cash)) errs.amount = `Hay ${fmt.money(broker.cash)} de efectivo`;
    if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    if (mode === 'withdraw' && !errs.amount) {
      if (!okMoney(yieldValue, true)) errs.yield = '0 o más, con máximo 2 decimales';
      else if (num(yieldValue) > proposal + 1e-9) errs.yield = `Máximo ${fmt.money(proposal)} (solo se puede bajar)`;
    }
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <MoneyField
          label="Monto"
          value={amount}
          onChange={(v) => {
            setAmount(v);
            setYieldText(null);
          }}
          error={errors.amount}
          autoFocus
          hint={mode === 'withdraw' ? `Efectivo disponible: ${fmt.money(broker.cash)}` : undefined}
        />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <SelectField
        label={mode === 'deposit' ? 'Cuenta de origen' : 'Cuenta de destino'}
        value={accountId}
        onChange={setAccountId}
        options={accounts.options}
        loading={accounts.loading}
        placeholder="Elige la cuenta"
        error={errors.account}
      />
      {mode === 'withdraw' && (
        <fieldset className="grid gap-3 rounded-lg border border-border px-4 py-3">
          <legend className="px-1 text-sm font-semibold">División del retiro</legend>
          <MoneyField
            label="Parte «Rendimientos» (ingreso)"
            value={yieldValue}
            onChange={setYieldText}
            error={errors.yield}
            hint={`Dividendos pendientes de retirar: ${fmt.money(pending)}. Se propone el menor entre el retiro y ese monto; puedes bajarlo.`}
          />
          <p className="num text-[0.8125rem] text-muted-foreground">
            Capital (traspaso, no es ingreso): {fmt.money(Math.max((okMoney(amount) ? num(amount) : 0) - (okMoney(yieldValue, true) ? num(yieldValue) : 0), 0))}
          </p>
        </fieldset>
      )}
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={255} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={mode === 'deposit' ? 'Depositar' : 'Retirar'} onCancel={onCancel} />
    </form>
  );
}

// ── Comprar / vender ────────────────────────────────────────────────────
export function TradeDialog({
  open,
  side,
  brokerId,
  instrumentId,
  onOpenChange,
  onSaved,
}: {
  open: boolean;
  side: TradeSide;
  brokerId?: string;
  instrumentId?: string;
  onOpenChange: (o: boolean) => void;
  onSaved: (m: string) => void;
}) {
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={side === 'buy' ? 'Comprar' : 'Vender'}
      description="La comisión y su IVA se suman al costo (compra) o se restan del neto (venta). La ganancia realizada es informativa: no es ingreso."
    >
      <TradeForm initialSide={side} brokerId={brokerId} instrumentId={instrumentId} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />
    </Shell>
  );
}

function TradeForm({ initialSide, brokerId, instrumentId, onCancel, onDone }: { initialSide: TradeSide; brokerId?: string; instrumentId?: string; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const q = useQtyFormatters();
  const data = useQuery(brokersQuery());
  const items = data.data?.items ?? [];
  const initialBroker = items.find((b) => b.id === brokerId) ?? lastUsedBroker(items);
  const [s, setS] = useState<TradeFormState>(() => ({
    broker_id: initialBroker?.id ?? '',
    side: initialSide,
    instrument_id: instrumentId ?? '',
    ticker: '',
    instrument_type: 'stock',
    market: 'BMV',
    date: today,
    titles: '',
    price: '',
    commission: initialBroker?.last_trade?.commission ?? '',
    vat: initialBroker?.last_trade?.vat ?? '',
    opening: false,
    note: '',
  }));
  const [feesTouched, setFeesTouched] = useState(false);
  const [newInstr, setNewInstr] = useState(false);
  const [errors, setErrors] = useState<TradeErrors>({});
  // Fase 10b-1: "Paga dividendos" (plegado) al dar de alta una clave nueva.
  const [div, setDiv] = useState<DividendConfigState>(emptyDividendConfig);
  const [divErrors, setDivErrors] = useState<DividendConfigErrors>({});
  const set = <K extends keyof TradeFormState>(k: K) => (v: TradeFormState[K]) => setS((p) => ({ ...p, [k]: v }));
  // Sin casa elegida aún (la lista cargaba): toma la última usada al llegar.
  if (!s.broker_id && initialBroker) setS((p) => ({ ...p, broker_id: initialBroker.id, commission: feesTouched ? p.commission : (initialBroker.last_trade?.commission ?? ''), vat: feesTouched ? p.vat : (initialBroker.last_trade?.vat ?? '') }));

  const held = (data.data?.positions ?? []).filter((p) => p.broker_id === s.broker_id && Number(p.titles) > 0);
  const instrumentOptions =
    s.side === 'sell'
      ? held.map((p) => ({ value: p.instrument.id, label: p.instrument.ticker, detail: `${q.qty(p.titles)} títulos` }))
      : [
          ...(data.data?.instruments ?? []).map((i) => ({ value: i.id, label: i.name ? `${i.ticker} · ${i.name}` : i.ticker, detail: marketLabel(i.market) })),
          { value: NEW, label: 'Nueva clave…' },
        ];
  const noInstruments = !data.isPending && !(data.data?.instruments ?? []).length;
  const isNew = s.side === 'buy' && (newInstr || noInstruments);
  const instrumentValue = isNew ? NEW : s.instrument_id;
  const estimate = tradeEstimate(s.side, num(s.titles), num(s.price), num(s.commission), num(s.vat));
  const save = useOp(() => {
    const body = tradeBody({ ...s, instrument_id: isNew ? '' : s.instrument_id });
    if (body.instrument && div.pays) body.instrument = { ...body.instrument, ...dividendConfigBody(div) };
    return brokersApi.trade(s.broker_id, body);
  }, (r) => onDone(r.message));

  function pickBroker(id: string) {
    const b = items.find((x) => x.id === id);
    setS((p) => ({
      ...p,
      broker_id: id,
      instrument_id: p.side === 'sell' ? '' : p.instrument_id,
      commission: feesTouched ? p.commission : (b?.last_trade?.commission ?? ''),
      vat: feesTouched ? p.vat : (b?.last_trade?.vat ?? ''),
    }));
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs = validateTrade({ ...s, instrument_id: isNew ? '' : s.instrument_id }, today);
    if (s.side === 'sell' && !s.instrument_id) errs.instrument_id = 'Elige qué vendes';
    const pos = held.find((p) => p.instrument.id === s.instrument_id);
    if (s.side === 'sell' && pos && num(s.titles) > Number(pos.titles)) errs.titles = `Tienes ${q.qty(pos.titles)} títulos`;
    const dErrs = isNew ? validateDividendConfig(div) : {};
    setErrors(errs);
    setDivErrors(dErrs);
    if (Object.keys(errs).length || Object.keys(dErrs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Segmented<TradeSide>
        legend="Operación"
        name="trade-side"
        value={s.side}
        onChange={(v) => {
          setNewInstr(false);
          setS((p) => ({ ...p, side: v, instrument_id: '', opening: false }));
        }}
        options={[
          { value: 'buy', label: 'Comprar' },
          { value: 'sell', label: 'Vender' },
        ]}
      />
      <SelectField
        label="Casa de bolsa"
        value={s.broker_id}
        onChange={pickBroker}
        options={brokerOptions(items, fmt.money)}
        loading={data.isPending}
        placeholder={items.length ? 'Elige la casa de bolsa' : 'Primero registra una casa de bolsa'}
        error={errors.broker_id}
      />
      <SelectField
        label={s.side === 'buy' ? 'Instrumento' : 'Qué vendes'}
        value={instrumentValue}
        onChange={(v) => {
          setNewInstr(v === NEW);
          set('instrument_id')(v === NEW ? '' : v);
        }}
        options={instrumentOptions}
        loading={data.isPending}
        placeholder={s.side === 'sell' && !held.length ? 'Sin posiciones en esta casa de bolsa' : 'Elige el instrumento'}
        error={errors.instrument_id}
      />
      {isNew && (
        <fieldset className="grid gap-4 rounded-lg border border-border px-4 py-3">
          <legend className="px-1 text-sm font-semibold">Nueva clave</legend>
          <TextField label="Clave de pizarra" value={s.ticker} onChange={set('ticker')} error={errors.ticker} maxLength={30} placeholder="Ej. WALMEX*" hint="Con la serie pegada, como en la BMV: WALMEX*, AMXB, GMEXICOB (los espacios se quitan)." />
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <SelectField label="Tipo" value={s.instrument_type} onChange={(v) => set('instrument_type')(v as InstrumentType)} options={INSTRUMENT_TYPES.map((t) => ({ value: t, label: instrumentTypeLabel(t) }))} placeholder="Tipo" />
            <SelectField label="Mercado" value={s.market} onChange={(v) => set('market')(v as InstrumentMarket)} options={MARKETS.map((m) => ({ value: m, label: marketLabel(m) }))} placeholder="Mercado" />
          </div>
          <DividendConfigFields idPrefix="trade" value={div} onChange={setDiv} errors={divErrors} />
        </fieldset>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <NumberField label="Títulos" value={s.titles} onChange={set('titles')} error={errors.titles} hint="Admite fracciones." />
        <NumberField label="Precio por título" value={s.price} onChange={set('price')} error={errors.price} placeholder="0.00" />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-3">
        <NumberField label="Comisión" value={s.commission} onChange={(v) => (setFeesTouched(true), set('commission')(v))} error={errors.commission} placeholder="0.00" />
        <NumberField label="IVA de la comisión" value={s.vat} onChange={(v) => (setFeesTouched(true), set('vat')(v))} error={errors.vat} placeholder="0.00" />
        <DateField value={s.date} onChange={set('date')} error={errors.date} />
      </div>
      {s.side === 'buy' && (
        <div className="flex items-start gap-2">
          <Checkbox id="trade-opening" checked={s.opening} onCheckedChange={(c) => set('opening')(c === true)} />
          <Label htmlFor="trade-opening" className="grid gap-1 leading-snug font-normal">
            <span className="font-medium">Ya la tenía (no mueve el efectivo)</span>
            <span className="text-[0.8125rem] text-muted-foreground">Para registrar posiciones de antes; cuenta para el costo promedio.</span>
          </Label>
        </div>
      )}
      {estimate !== null && (
        <p className="num rounded-lg bg-muted px-3 py-2 text-sm" role="status">
          {s.side === 'buy' ? 'Costo total' : 'Neto a recibir'}: <span className="font-semibold">{fmt.money(estimate)}</span>
          {s.side === 'buy' && s.opening && ' (sin mover el efectivo)'}
        </p>
      )}
      <TextField label="Nota (opcional)" value={s.note} onChange={set('note')} maxLength={255} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={s.side === 'buy' ? 'Registrar compra' : 'Registrar venta'} onCancel={onCancel} />
    </form>
  );
}

// ── Fase 10b-1: "Paga dividendos" (plegado) ──────────────────────────────
export function DividendConfigFields({
  idPrefix,
  value,
  onChange,
  errors,
}: {
  idPrefix: string;
  value: DividendConfigState;
  onChange: (v: DividendConfigState) => void;
  errors: DividendConfigErrors;
}) {
  const set = (patch: Partial<DividendConfigState>) => onChange({ ...value, ...patch });
  const toggle = (m: number) => set({ months: value.months.includes(m) ? value.months.filter((x) => x !== m) : [...value.months, m].sort((a, b) => a - b) });
  return (
    <div className="grid gap-3">
      <div className="flex items-start gap-2">
        <Checkbox id={`${idPrefix}-pays`} checked={value.pays} onCheckedChange={(c) => set({ pays: c === true })} />
        <Label htmlFor={`${idPrefix}-pays`} className="grid gap-1 leading-snug font-normal">
          <span className="font-medium">Paga dividendos</span>
          <span className="text-[0.8125rem] text-muted-foreground">Te avisamos en la fecha estimada para que confirmes el neto que llegó.</span>
        </Label>
      </div>
      {value.pays && (
        <div className="grid gap-4 border-l-2 border-border pl-4">
          <fieldset className="grid gap-2" aria-describedby={errors.months ? `${idPrefix}-months-error` : undefined}>
            <legend className="mb-1 text-sm font-medium">Meses de pago</legend>
            <div className="grid grid-cols-6 gap-1.5">
              {MONTH_SHORT_LABELS.map((label, i) => {
                const m = i + 1;
                const on = value.months.includes(m);
                return (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={on ? 'default' : 'outline'}
                    className="h-11 capitalize md:h-9"
                    aria-pressed={on}
                    aria-label={MONTH_LABELS[i]}
                    onClick={() => toggle(m)}
                  >
                    {label}
                  </Button>
                );
              })}
            </div>
            {errors.months && (
              <p id={`${idPrefix}-months-error`} className="text-[0.8125rem] text-destructive">
                {errors.months}
              </p>
            )}
          </fieldset>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <NumberField label="Día estimado" value={value.day} onChange={(v) => set({ day: v })} error={errors.day} placeholder="15" hint="Si el mes no lo tiene, el último día." />
            <NumberField label="Monto estimado por título" value={value.perShare} onChange={(v) => set({ perShare: v })} error={errors.perShare} placeholder="0.00" hint="Actualízalo cuando la empresa anuncie uno nuevo." />
          </div>
        </div>
      )}
    </div>
  );
}

// ── Fase 10b-1: alta / edición de una emisora ───────────────────────────
export function InstrumentDialog({ open, instrument, onOpenChange, onSaved }: { open: boolean; instrument?: InstrumentDto; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell
      open={open}
      onOpenChange={onOpenChange}
      title={instrument ? `Editar: ${instrument.ticker}` : 'Nueva emisora'}
      description="Tu catálogo de claves de pizarra. Marca «Paga dividendos» para tener sus dividendos esperados por confirmar."
    >
      <InstrumentForm key={instrument?.id ?? 'new'} instrument={instrument} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />
    </Shell>
  );
}

function InstrumentForm({ instrument, onCancel, onDone }: { instrument?: InstrumentDto; onCancel: () => void; onDone: (m: string) => void }) {
  const [ticker, setTicker] = useState(instrument?.ticker ?? '');
  const [name, setName] = useState(instrument?.name ?? '');
  const [type, setType] = useState<InstrumentType>(instrument?.type ?? 'stock');
  const [market, setMarket] = useState<InstrumentMarket>(instrument?.market ?? 'BMV');
  const [div, setDiv] = useState<DividendConfigState>(() => dividendConfigOf(instrument));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [divErrors, setDivErrors] = useState<DividendConfigErrors>({});
  const save = useOp(
    () => {
      const body = { ticker: normTicker(ticker), name: name.trim() || null, type, market, ...dividendConfigBody(div) };
      return instrument ? brokersApi.updateInstrument(instrument.id, body) : brokersApi.createInstrument(body);
    },
    (r) => onDone(instrument ? `Emisora actualizada: ${r.ticker}` : `Emisora registrada: ${r.ticker}`),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!ticker.trim()) errs.ticker = 'Escribe la clave de pizarra (p. ej. WALMEX*)';
    else if (normTicker(ticker).length > 30) errs.ticker = 'Máximo 30 caracteres';
    const dErrs = validateDividendConfig(div);
    setErrors(errs);
    setDivErrors(dErrs);
    if (Object.keys(errs).length || Object.keys(dErrs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField label="Clave de pizarra" value={ticker} onChange={setTicker} error={errors.ticker} maxLength={30} placeholder="Ej. WALMEX*" hint="Con la serie pegada, como en la BMV: WALMEX*, AMXB, GMEXICOB (los espacios se quitan)." />
        <TextField label="Nombre (opcional)" value={name} onChange={setName} maxLength={120} />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField label="Tipo" value={type} onChange={(v) => setType(v as InstrumentType)} options={INSTRUMENT_TYPES.map((t) => ({ value: t, label: instrumentTypeLabel(t) }))} placeholder="Tipo" />
        <SelectField label="Mercado" value={market} onChange={(v) => setMarket(v as InstrumentMarket)} options={MARKETS.map((m) => ({ value: m, label: marketLabel(m) }))} placeholder="Mercado" />
      </div>
      <DividendConfigFields idPrefix="instrument" value={div} onChange={setDiv} errors={divErrors} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={instrument ? 'Guardar cambios' : 'Registrar emisora'} onCancel={onCancel} />
    </form>
  );
}

// ── Dividendo ───────────────────────────────────────────────────────────
export function DividendDialog({ open, brokerId, onOpenChange, onSaved }: { open: boolean; brokerId?: string; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell open={open} onOpenChange={onOpenChange} title="Dividendo" description="Se abona al efectivo de la casa de bolsa. Solo cuenta como ingreso («Rendimientos») cuando lo retiras al banco.">
      <DividendForm brokerId={brokerId} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />
    </Shell>
  );
}

function DividendForm({ brokerId, onCancel, onDone }: { brokerId?: string; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const fmt = useFormatters();
  const data = useQuery(brokersQuery());
  const items = data.data?.items ?? [];
  const initial = items.find((b) => b.id === brokerId) ?? lastUsedBroker(items);
  const [broker, setBroker] = useState(initial?.id ?? '');
  const [instrumentId, setInstrumentId] = useState('');
  const [net, setNet] = useState('');
  const [withheld, setWithheld] = useState('');
  const [gross, setGross] = useState('');
  const [date, setDate] = useState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!broker && initial) setBroker(initial.id);
  const positions = (data.data?.positions ?? []).filter((p) => p.broker_id === broker);
  const save = useOp(
    () =>
      brokersApi.dividend(broker, {
        instrument_id: instrumentId || null,
        date,
        net: num(net),
        withheld: withheld.trim() ? num(withheld) : 0,
        gross: gross.trim() ? num(gross) : null,
      }),
    (r) => onDone(r.message),
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!broker) errs.broker = 'Elige la casa de bolsa';
    if (!okNum(net, 4)) errs.net = 'Mayor a 0, hasta 4 decimales';
    if (withheld.trim() && !okNum(withheld, 4, true)) errs.withheld = '0 o más, hasta 4 decimales';
    if (gross.trim() && !okNum(gross, 4)) errs.gross = 'Mayor a 0, hasta 4 decimales';
    else if (gross.trim() && !errs.net && num(gross) < num(net)) errs.gross = 'No puede ser menor que el neto';
    if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <SelectField label="Casa de bolsa" value={broker} onChange={(v) => (setBroker(v), setInstrumentId(''))} options={brokerOptions(items, fmt.money)} loading={data.isPending} placeholder="Elige la casa de bolsa" error={errors.broker} />
      <SelectField
        label="De qué instrumento (opcional)"
        value={instrumentId}
        onChange={setInstrumentId}
        options={positions.map((p) => ({ value: p.instrument.id, label: p.instrument.ticker }))}
        placeholder={positions.length ? 'Elige el instrumento' : 'Sin posiciones en esta casa de bolsa'}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <NumberField label="Neto recibido" value={net} onChange={setNet} error={errors.net} placeholder="0.00" autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <NumberField label="Retención (opcional)" value={withheld} onChange={setWithheld} error={errors.withheld} placeholder="0.00" />
        <NumberField label="Bruto (opcional)" value={gross} onChange={setGross} error={errors.gross} placeholder="0.00" />
      </div>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar dividendo" onCancel={onCancel} />
    </form>
  );
}

// ── Precio manual ───────────────────────────────────────────────────────
export function PriceDialog({ open, instrumentId, onOpenChange, onSaved }: { open: boolean; instrumentId?: string; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Shell open={open} onOpenChange={onOpenChange} title="Precio manual" description="Uno por día; reemplaza al del proveedor ese día. El valor de mercado usa el precio más reciente.">
      <PriceForm instrumentId={instrumentId} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />
    </Shell>
  );
}

function PriceForm({ instrumentId, onCancel, onDone }: { instrumentId?: string; onCancel: () => void; onDone: (m: string) => void }) {
  const today = useToday();
  const q = useQtyFormatters();
  const data = useQuery(brokersQuery());
  const [instrument, setInstrument] = useState(instrumentId ?? '');
  const [price, setPrice] = useState('');
  const [date, setDate] = useState(today);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(() => brokersApi.setPrice(instrument, { price: num(price), date }), (r) => onDone(`Precio registrado: ${q.price(r.price)}`));
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!instrument) errs.instrument = 'Elige el instrumento';
    if (!okNum(price, 6)) errs.price = 'Mayor a 0, hasta 6 decimales';
    if (!isDate(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate(undefined);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <SelectField
        label="Instrumento"
        value={instrument}
        onChange={setInstrument}
        options={(data.data?.instruments ?? []).map((i) => ({ value: i.id, label: i.ticker, detail: i.last_price ? q.price(i.last_price.price) : 'Sin precio' }))}
        loading={data.isPending}
        placeholder="Elige el instrumento"
        error={errors.instrument}
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <NumberField label="Precio por título" value={price} onChange={setPrice} error={errors.price} placeholder="0.00" autoFocus />
        <DateField value={date} onChange={setDate} error={errors.date} />
      </div>
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel="Registrar precio" onCancel={onCancel} />
    </form>
  );
}

// ── Confirmación de borrado (operación, dividendo, movimiento de efectivo, precio) ──
export function ConfirmDelete({
  open,
  title,
  description,
  confirmLabel = 'Borrar',
  doneMessage,
  action,
  onOpenChange,
  onDone,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  doneMessage: string;
  action: () => Promise<unknown>;
  onOpenChange: (o: boolean) => void;
  onDone: (m: string) => void;
}) {
  const op = useOp(action, () => (onOpenChange(false), onDone(doneMessage)));
  return (
    <AlertDialog open={open} onOpenChange={(o) => !op.isPending && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormError message={op.isError ? errorMessage(op.error) : null} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={op.isPending}>Cancelar</AlertDialogCancel>
          <Button
            variant="destructive"
            className="aria-disabled:cursor-progress aria-disabled:opacity-70"
            aria-disabled={op.isPending || undefined}
            onClick={() => !op.isPending && op.mutate(undefined)}
          >
            {op.isPending ? 'Borrando…' : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
