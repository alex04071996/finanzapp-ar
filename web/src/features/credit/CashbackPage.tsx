import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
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
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Block, EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { FormActions, FormError, MoneyField, TextField } from '@/features/movements/forms/fields';
import { parseMoney } from '@/features/movements/forms/validation';
import { useSaveMovement } from '@/features/movements/forms/useSaveMovement';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmyInstant } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { cashbackQuery, creditCardQuery, currentCycleQuery, afterOperation } from '@/lib/queries';
import { cashbackAdjustment, cashbackState, type CashbackState } from './logic';
import { Breadcrumbs, CRUMB_LINK } from './shared';

// Texto de cada estado (mismas reglas que el móvil y el servidor: se redime SOLO
// contra la deuda del ciclo anterior cerrado).
export const CASHBACK_STATE_TEXT: Record<CashbackState, (balance: string, debt: string) => string> = {
  empty: () => 'Sin cashback acumulado.',
  available: (b) => `Puedes redimir ${b} contra la deuda del ciclo anterior.`,
  no_previous_debt: () => 'Sin deuda pendiente del ciclo anterior: el cashback se sigue acumulando.',
  exceeds_debt: (b, d) => `El cashback (${b}) supera la deuda del ciclo anterior (${d}); no se puede redimir todavía.`,
};

type HistoryItem =
  | { kind: 'redemption'; id: string; date: string; amount: string; label: string }
  | { kind: 'adjustment'; id: string; date: string; amount: string; label: string; note: string | null };

// /credit/$cardId/cashback (Fase 3c-2).
export function CashbackPage({ cardId }: { cardId: string }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const card = useQuery(creditCardQuery(cardId));
  const cb = useQuery(cashbackQuery(cardId));
  const cycle = useQuery(currentCycleQuery(cardId));
  const [confirm, setConfirm] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [notice, setNotice] = useState('');
  const redeem = useMutation({
    mutationFn: () => creditApi.redeemCashback(cardId),
    onSuccess: async (r) => {
      await afterOperation(qc);
      setConfirm(false);
      setNotice(`Cashback redimido: ${fmt.money(r.redeemed_amount)}`);
    },
  });

  if (card.isPending || cb.isPending || cycle.isPending) {
    return (
      <div role="status" aria-label="Cargando cashback" className="grid gap-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  const err = card.error ?? cb.error ?? cycle.error;
  if (err || !card.data || !cb.data || !cycle.data) {
    return <ErrorState error={err} onRetry={() => void Promise.all([card.refetch(), cb.refetch(), cycle.refetch()])} />;
  }

  const balance = Number(cb.data.cashback_balance);
  const archived = Boolean(card.data.archived_at);
  const history: HistoryItem[] = [
    ...cb.data.redemptions.map((r): HistoryItem => ({ kind: 'redemption', id: r.id, date: r.redeemed_at, amount: r.amount, label: r.description || 'Redención' })),
    ...cb.data.adjustments.map((a): HistoryItem => ({ kind: 'adjustment', id: a.id, date: a.created_at, amount: a.adjustment_amount, label: 'Ajuste manual', note: a.note })),
  ].sort((x, y) => new Date(y.date).getTime() - new Date(x.date).getTime());

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="c" to="/credit" className={CRUMB_LINK}>
            Crédito
          </Link>,
          <Link key="k" to="/credit/$cardId" params={{ cardId }} className={CRUMB_LINK}>
            {card.data.name}
          </Link>,
        ]}
        current="Cashback"
      />
      <h1 className="text-[1.875rem] font-semibold tracking-[-0.01em]">Cashback de {card.data.name}</h1>

      <CashbackStatus
        balance={cb.data.cashback_balance}
        previousDebt={cycle.data.deuda_ciclo_anterior}
        archived={archived}
        onAdjust={() => setAdjusting(true)}
        onRedeem={() => setConfirm(true)}
      />

      <Block title="Historial">
        {history.length === 0 ? (
          <EmptyState>Sin redenciones ni ajustes.</EmptyState>
        ) : (
          <ul className="grid">
            {history.map((h) => {
              const n = Number(h.amount);
              return (
                <li key={`${h.kind}-${h.id}`} className="flex justify-between gap-4 border-t border-border py-3 first:border-0">
                  <div className="min-w-0">
                    <p className="font-medium">{h.label}</p>
                    <p className="text-[0.8125rem] text-muted-foreground">
                      <span className="num">{dmyInstant(h.date)}</span>
                      {h.kind === 'adjustment' && h.note && <> · {h.note}</>}
                    </p>
                  </div>
                  <span className={`num font-semibold whitespace-nowrap ${h.kind === 'redemption' ? 'text-positive' : 'text-foreground'}`}>
                    {h.kind === 'redemption' ? `Redimido ${fmt.money(n)}` : fmt.signedMoney(n)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Block>

      <p className="sr-only" role="status">
        {notice}
      </p>

      <AlertDialog open={confirm} onOpenChange={(o) => !redeem.isPending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Redimir {fmt.money(cb.data.cashback_balance)}?</AlertDialogTitle>
            <AlertDialogDescription>
              Se aplica contra la deuda del ciclo anterior ({fmt.money(cycle.data.deuda_ciclo_anterior)}). El saldo de cashback queda en $0.00.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {redeem.isError && (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {errorMessage(redeem.error)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <Button
              aria-disabled={redeem.isPending || undefined}
              onClick={() => {
                if (!redeem.isPending) redeem.mutate();
              }}
            >
              {redeem.isPending ? 'Redimiendo…' : 'Redimir'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={adjusting} onOpenChange={setAdjusting}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Ajustar al valor real del banco</DialogTitle>
            <DialogDescription>Saldo actual en la app: {fmt.money(cb.data.cashback_balance)}.</DialogDescription>
          </DialogHeader>
          {adjusting && (
            <AdjustForm
              cardId={cardId}
              current={balance}
              onCancel={() => setAdjusting(false)}
              onDone={(m) => {
                setAdjusting(false);
                setNotice(m);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function AdjustForm({ cardId, current, onCancel, onDone }: { cardId: string; current: number; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const [real, setReal] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const save = useSaveMovement(
    (body: Parameters<typeof creditApi.reconcileCashback>[1]) => creditApi.reconcileCashback(cardId, body),
    'Cashback ajustado',
    onDone,
  );
  const diff = cashbackAdjustment(real, current);

  function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseMoney(real);
    // ReconcileCashbackDto: real_balance ≥ 0 (2 decimales), note ≤ 150; mismo valor → 400.
    if (n === null) return setError('Indica el saldo real con máximo 2 decimales');
    if (diff === 0) return setError('El saldo ya coincide con ese valor');
    setError(undefined);
    save.save({ real_balance: n, ...(note.trim() ? { note: note.trim() } : {}) });
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <MoneyField
        label="Saldo real del banco"
        value={real}
        onChange={setReal}
        error={error}
        hint={diff !== null && diff !== 0 ? `Diferencia: ${fmt.signedMoney(diff)}` : undefined}
      />
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={150} placeholder="Ej. Corrección según estado de cuenta" />
      <FormError message={save.serverError} />
      <FormActions busy={save.busy} submitLabel="Guardar ajuste" onCancel={onCancel} />
    </form>
  );
}

// Saldo y estado del cashback (3 estados con su texto); "Redimir" solo si procede.
export function CashbackStatus(props: {
  balance: string;
  previousDebt: string;
  archived: boolean;
  onAdjust: () => void;
  onRedeem: () => void;
}) {
  const fmt = useFormatters();
  const state = cashbackState(Number(props.balance), Number(props.previousDebt));
  return (
    <Block title="Cashback disponible">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span className={`num text-[2rem] leading-tight font-semibold ${Number(props.balance) > 0 ? 'text-positive' : 'text-foreground'}`}>{fmt.money(props.balance)}</span>
          <p className="text-sm text-muted-foreground" data-state={state}>
            {CASHBACK_STATE_TEXT[state](fmt.money(props.balance), fmt.money(props.previousDebt))}
          </p>
        </div>
        {!props.archived && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="lg" className="h-10" onClick={props.onAdjust}>
              Ajustar al valor real
            </Button>
            {state === 'available' && (
              <Button size="lg" className="h-10" onClick={props.onRedeem}>
                Redimir {fmt.money(props.balance)}
              </Button>
            )}
          </div>
        )}
      </div>
    </Block>
  );
}
