import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { CreditCard as CardIcon, MoreHorizontal, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Block, ErrorState, Skeleton } from '@/features/resumen/Block';
import { CardPaymentForm, CreditPurchaseForm } from '@/features/movements/forms';
import { creditApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { cashbackQuery, creditCardQuery, creditOverviewQuery, currentCycleQuery } from '@/lib/queries';
import { ArchiveCardDialog, CardFormDialog, useUnarchiveCard } from './CardDialogs';
import { CycleMovements } from './CycleMovements';
import { cashbackState, cutoffLabel } from './logic';
import { InstallmentPlans } from './InstallmentPlans';
import { NearCutoffBanner } from './NearCutoffBanner';
import { Breadcrumbs, CRUMB_LINK, DueChip, ExportButton } from './shared';
import { CASHBACK_STATE_TEXT } from './CashbackPage';
import { AdjustmentsList, ReconcileDialog } from './ReconcileDialog';
import { BudgetWarning, splitNotice } from '@/features/budget/BudgetWarning';

// /credit/$cardId — detalle de la tarjeta con su ciclo actual (Fase 3c-2).
export function CardDetailPage({ cardId }: { cardId: string }) {
  const fmt = useFormatters();
  const card = useQuery(creditCardQuery(cardId));
  const cycle = useQuery(currentCycleQuery(cardId));
  const overview = useQuery(creditOverviewQuery(true));
  const cashback = useQuery(cashbackQuery(cardId));
  const [dialog, setDialog] = useState<'purchase' | 'payment' | 'edit' | 'archive' | 'reconcile' | null>(null);
  const [notice, setNotice] = useState('');
  const unarchive = useUnarchiveCard(setNotice);
  const ov = overview.data?.items.find((i) => i.id === cardId);

  if (card.isPending || cycle.isPending) {
    return (
      <div role="status" aria-label="Cargando tarjeta" className="grid gap-4">
        <Skeleton className="h-10 w-72" />
        <div className="grid grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
        <Skeleton className="h-72" />
      </div>
    );
  }
  if (card.isError) return <ErrorState error={card.error} onRetry={() => void card.refetch()} />;
  if (cycle.isError) return <ErrorState error={cycle.error} onRetry={() => void cycle.refetch()} />;

  const c = card.data;
  const cy = cycle.data;
  const archived = Boolean(c.archived_at);
  const prevDebt = Number(cy.deuda_ciclo_anterior);
  const done = (msg: string) => {
    setDialog(null);
    setNotice(msg);
  };

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="credit" to="/credit" className={CRUMB_LINK}>
            Crédito
          </Link>,
        ]}
        current={c.name}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-3 text-[1.875rem] font-semibold tracking-[-0.01em]">
            <CardIcon className="size-7 text-muted-foreground" aria-hidden="true" />
            {c.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Corte día {c.cut_off_day} · Pago día {c.payment_due_day} · Recordatorio {c.reminder_days_before}{' '}
            {c.reminder_days_before === 1 ? 'día' : 'días'} antes
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <ExportButton label="Exportar estado" run={() => creditApi.exportCycle(cardId, 'current')} />
          {!archived && (
            <>
              <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('reconcile')}>
                Conciliar con el banco
              </Button>
              <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('payment')} disabled={Number(cy.deuda_total) <= 0}>
                Registrar pago
              </Button>
              <Button size="lg" className="h-10" onClick={() => setDialog('purchase')}>
                <Plus aria-hidden="true" />
                Registrar compra
              </Button>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-lg" className="size-10" aria-label={`Más acciones de ${c.name}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {archived ? (
                <DropdownMenuItem onSelect={() => unarchive.mutate(c)}>Restaurar tarjeta</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => setDialog('reconcile')}>Conciliar con el banco</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('edit')}>Editar tarjeta</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('archive')}>Archivar tarjeta</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {archived && (
        <p role="status" className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
          Esta tarjeta está archivada: su historial se conserva en solo lectura. Restáurala para registrar compras o pagos.
        </p>
      )}
      {unarchive.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo restaurar: {errorMessage(unarchive.error)}
        </p>
      )}

      {/* Fila 1: deuda anterior · ciclo actual · deuda total */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Block title="Deuda del ciclo anterior" className={prevDebt > 0 ? 'border-destructive/40' : undefined}>
          {prevDebt > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="num text-[1.75rem] leading-tight font-semibold">{fmt.money(cy.deuda_ciclo_anterior)}</span>
              {cy.ciclo_anterior_payment_due && (
                <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  Pago: <span className="num text-foreground">{dmy(cy.ciclo_anterior_payment_due)}</span>
                  {ov?.proximo_pago && ov.proximo_pago.ciclo === 'anterior' && <DueChip days={ov.proximo_pago.days_until} />}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Sin deuda pendiente del ciclo anterior.</p>
          )}
        </Block>
        <Block title="Ciclo actual">
          <div className="flex flex-col gap-2">
            <span className="num text-[1.75rem] leading-tight font-semibold">{fmt.money(cy.deuda_ciclo_actual)}</span>
            <p className="text-sm text-muted-foreground">
              Del <span className="num">{dmy(cy.start_date)}</span> al <span className="num">{dmy(cy.end_date)}</span>
              {ov?.proximo_corte && <> · {cutoffLabel(ov.proximo_corte.days_until)}</>}
            </p>
            <p className="text-sm text-muted-foreground">
              Próximo pago: <span className="num">{dmy(cy.payment_due)}</span>
              {Number(cy.total_paid) > 0 && (
                <>
                  {' '}
                  · Adelantado: <span className="num">{fmt.money(cy.total_paid)}</span>
                </>
              )}
            </p>
          </div>
        </Block>
        <Block title="Deuda total">
          <div className="flex flex-col gap-2">
            <span className="num text-[1.75rem] leading-tight font-semibold">
              {fmt.money(ov ? ov.deuda_total_con_cuotas : cy.deuda_total)}
            </span>
            <p className="text-sm text-muted-foreground">
              Anterior + actual: <span className="num">{fmt.money(cy.deuda_total)}</span>
              {ov && Number(ov.cuotas_futuras) > 0 && (
                <>
                  {' '}
                  · Cuotas futuras: <span className="num">{fmt.money(ov.cuotas_futuras)}</span>
                </>
              )}
            </p>
          </div>
        </Block>
      </div>

      {!archived && <NearCutoffBanner cardId={cardId} items={cy.near_cutoff_transactions} onDone={setNotice} />}

      {/* Fila 2: compras y pagos del ciclo · planes a meses */}
      <div className="flex flex-wrap gap-4">
        <Block title="Compras y pagos del ciclo" className="flex-[2_1_640px]">
          <CycleMovements cycleId={cy.id} emptyText="Aún no hay compras ni pagos en este ciclo." />
        </Block>
        <Block title="Planes a meses activos" className="flex-[1_1_320px]">
          <InstallmentPlans plans={cy.active_installment_plans} currentCycleId={cy.id} />
        </Block>
      </div>

      {/* Fila 3: cashback · historial */}
      <div className="flex flex-wrap gap-4">
        <Block
          title="Cashback"
          className="flex-[1_1_320px]"
          action={
            <Link to="/credit/$cardId/cashback" params={{ cardId }} className="inline-flex min-h-6 items-center text-sm font-medium text-link hover:underline">
              Ver cashback →
            </Link>
          }
        >
          <div className="flex flex-col gap-1">
            <span className={`num text-xl font-semibold ${Number(c.cashback_balance) > 0 ? 'text-positive' : 'text-foreground'}`}>{fmt.money(c.cashback_balance)}</span>
            <span className="text-sm text-muted-foreground">
              {CASHBACK_STATE_TEXT[cashbackState(Number(c.cashback_balance), prevDebt)](fmt.money(c.cashback_balance), fmt.money(cy.deuda_ciclo_anterior))}
            </span>
            {cashback.isError && <span className="text-sm text-destructive">{errorMessage(cashback.error)}</span>}
          </div>
        </Block>
        <Block title="Ajustes con el banco" className="flex-[1_1_320px]">
          <AdjustmentsList cardId={cardId} />
        </Block>
        <Block title="Ciclos cerrados" className="flex-[1_1_320px]">
          <p className="text-sm text-muted-foreground">Consulta lo cargado, lo pagado y el estado de cada ciclo anterior.</p>
          <Link to="/credit/$cardId/cycles" params={{ cardId }} className="inline-flex min-h-6 items-center self-start text-sm font-medium text-link hover:underline">
            Ver historial de ciclos →
          </Link>
        </Block>
      </div>

      <p className="sr-only" role="status">
        {notice}
      </p>
      {/* Fase 8a-2: aviso de presupuesto tras registrar un gasto (visible). */}
      <BudgetWarning text={splitNotice(notice)[1]} />

      <Dialog open={dialog === 'purchase' || dialog === 'payment'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{dialog === 'payment' ? `Registrar pago de ${c.name}` : `Registrar compra en ${c.name}`}</DialogTitle>
            <DialogDescription>
              {dialog === 'payment' ? 'El pago se descuenta de la cuenta de débito que elijas.' : 'Se carga al ciclo abierto de la tarjeta.'}
            </DialogDescription>
          </DialogHeader>
          {dialog === 'payment' ? (
            <CardPaymentForm defaultCardId={cardId} onSuccess={done} onCancel={() => setDialog(null)} />
          ) : dialog === 'purchase' ? (
            <CreditPurchaseForm defaultCardId={cardId} onSuccess={done} onCancel={() => setDialog(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
      <ReconcileDialog
        open={dialog === 'reconcile'}
        onOpenChange={(o) => !o && setDialog(null)}
        card={c}
        debt={{ anterior: cy.deuda_ciclo_anterior, actual: cy.deuda_ciclo_actual, total: cy.deuda_total }}
        onDone={setNotice}
      />
      <CardFormDialog open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)} card={c} onSaved={setNotice} />
      {dialog === 'archive' && (
        <ArchiveCardDialog
          card={c}
          canArchive={ov?.can_archive ?? Number(cy.deuda_total) <= 0}
          open
          onOpenChange={(o) => !o && setDialog(null)}
          onDone={setNotice}
        />
      )}
    </div>
  );
}
