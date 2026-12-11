import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeftRight, Download, MoreHorizontal, Plus, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Breadcrumbs, CRUMB_LINK } from '@/features/credit/shared';
import { DebitDepositForm, DebitExpenseForm, TransferForm } from '@/features/movements/forms';
import { FilteredMovements } from '@/features/movements/FilteredMovements';
import { Block, EmptyState, ErrorState, Skeleton } from '@/features/resumen/Block';
import { errorMessage } from '@/lib/api/errors';
import { dmy, todayIn } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { debitOverviewQuery } from '@/lib/queries';
import { AccountFormDialog, ArchiveAccountDialog, StatementExportDialog, SubConfigDialog, useUnarchiveAccount } from './AccountDialogs';
import { CAP_NOTE, FREQUENCY_LABELS, investmentLine, rateText } from './logic';
import { TypeChip } from './shared';
import { labelOf } from '@/lib/labels';
import { BudgetWarning, splitNotice } from '@/features/budget/BudgetWarning';

type DialogKind = 'deposit' | 'expense' | 'transfer' | 'edit' | 'archive' | 'sub' | 'statement';

const FORM_COPY = {
  deposit: { title: 'Registrar depósito', description: 'Si pasa del tope, lo que sobre va al excedente.' },
  expense: { title: 'Registrar gasto', description: 'Se descuenta primero del excedente y después del principal.' },
  transfer: { title: 'Traspaso', description: 'Mueve dinero de esta cuenta a otra de tus cuentas.' },
} as const;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="num text-right font-medium text-foreground">{children}</dd>
    </div>
  );
}

// /debit/$accountId — detalle de una cuenta de débito (Fase 3c-3). Cifras de
// GET /debit/accounts/overview (misma fuente que la lista y su Excel).
export function AccountDetailPage({ accountId }: { accountId: string }) {
  const fmt = useFormatters();
  const q = useQuery(debitOverviewQuery(true));
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [notice, setNotice] = useState('');
  const unarchive = useUnarchiveAccount(setNotice);

  if (q.isPending) {
    return (
      <div role="status" aria-label="Cargando cuenta" className="grid gap-4">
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
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const a = q.data.items.find((i) => i.id === accountId);
  if (!a) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-card border border-border bg-card py-8">
        <EmptyState>No encontramos esta cuenta.</EmptyState>
        <Link to="/debit" className={CRUMB_LINK}>
          Volver a Débito
        </Link>
      </div>
    );
  }

  const archived = Boolean(a.archived_at);
  const inv = a.investment_config;
  const sub = a.excedente;
  const done = (msg: string) => {
    setDialog(null);
    setNotice(msg);
  };
  const formDialog = dialog === 'deposit' || dialog === 'expense' || dialog === 'transfer' ? dialog : null;

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="debit" to="/debit" className={CRUMB_LINK}>
            Débito
          </Link>,
        ]}
        current={a.name}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="flex items-center gap-3 text-[1.875rem] font-semibold tracking-[-0.01em]">
              <Wallet className="size-7 text-muted-foreground" aria-hidden="true" />
              {a.name}
            </h1>
            <TypeChip type={a.type} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {inv ? investmentLine(inv) : 'Cuenta de efectivo: no genera rendimientos'} · Creada el {dmy(todayIn(undefined, new Date(a.created_at)))}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('statement')}>
            <Download aria-hidden="true" />
            Exportar estado
          </Button>
          {!archived && (
            <>
              <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('transfer')}>
                <ArrowLeftRight aria-hidden="true" />
                Traspaso
              </Button>
              <Button variant="outline" size="lg" className="h-10" onClick={() => setDialog('expense')}>
                Registrar gasto
              </Button>
              <Button size="lg" className="h-10" onClick={() => setDialog('deposit')}>
                <Plus aria-hidden="true" />
                Registrar depósito
              </Button>
            </>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon-lg" className="size-10" aria-label={`Más acciones de ${a.name}`}>
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {archived ? (
                <DropdownMenuItem onSelect={() => unarchive.mutate(a)}>Restaurar cuenta</DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => setDialog('edit')}>Editar cuenta</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setDialog('archive')}>Archivar cuenta</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {archived && (
        <p role="status" className="rounded-lg border border-border bg-muted px-4 py-3 text-sm text-muted-foreground">
          Esta cuenta está archivada: sus movimientos se conservan en solo lectura. Restáurala para operar con ella.
        </p>
      )}
      {unarchive.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo restaurar: {errorMessage(unarchive.error)}
        </p>
      )}

      {/* Fila 1: saldo · rendimientos · inversión */}
      <div className={`grid grid-cols-1 gap-4 ${inv ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
        <Block title="Saldo">
          <div className="flex flex-col gap-3">
            <span className="num text-[1.75rem] leading-tight font-semibold">{fmt.money(a.total_balance)}</span>
            {sub && (
              <dl className="grid gap-1.5">
                <Row label="Principal">{fmt.money(a.principal_balance)}</Row>
                <Row label="Excedente">{fmt.money(sub.balance)}</Row>
              </dl>
            )}
          </div>
        </Block>
        <Block title="Rendimientos">
          {a.type === 'investment' ? (
            <dl className="grid gap-1.5">
              <div className="flex flex-col gap-1">
                <dt className="text-[0.8125rem] text-muted-foreground">Mes en curso (al {dmy(q.data.month.to)})</dt>
                <dd className={`num text-[1.75rem] leading-tight font-semibold ${Number(a.interest_month) > 0 ? 'text-positive' : ''}`}>
                  {fmt.signedMoney(a.interest_month)}
                </dd>
              </div>
              <Row label="Mes anterior">{fmt.signedMoney(a.interest_prev_month)}</Row>
            </dl>
          ) : (
            <p className="text-sm text-muted-foreground">Las cuentas de efectivo no generan rendimientos.</p>
          )}
        </Block>
        {inv && (
          <Block
            title="Ahorro con rendimiento"
            action={
              !archived && (
                <Button variant="ghost" size="sm" onClick={() => setDialog('edit')}>
                  Editar
                </Button>
              )
            }
          >
            <dl className="grid gap-1.5">
              <Row label="Tasa">{rateText(inv.annual_rate)}</Row>
              <Row label="Frecuencia de pago">{labelOf(FREQUENCY_LABELS, inv.payment_frequency)}</Row>
              <Row label="Solo días hábiles">{inv.weekdays_only ? 'Sí' : 'No'}</Row>
              <Row label="Tope">{inv.cap_amount ? fmt.money(inv.cap_amount) : 'Sin tope'}</Row>
            </dl>
            {inv.cap_amount && <p className="text-[0.8125rem] text-muted-foreground">{CAP_NOTE}</p>}
          </Block>
        )}
      </div>

      {/* Excedente (solo si tiene saldo: en 0 se oculta y se reutiliza, Fix H1) */}
      {sub && (
        <Block
          title="Excedente"
          action={
            !archived && (
              <Button variant="outline" size="sm" onClick={() => setDialog('sub')}>
                Configurar rendimiento del excedente
              </Button>
            )
          }
        >
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
            <span className="num text-xl font-semibold">{fmt.money(sub.balance)}</span>
            {sub.investment_config ? (
              <span className="text-sm text-muted-foreground">{investmentLine(sub.investment_config)}</span>
            ) : (
              <span role="note" className="rounded-lg bg-warning/10 px-3 py-1.5 text-sm text-warning">
                Este excedente no genera rendimientos. Configura su tasa.
              </span>
            )}
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">
            Es lo que pasó del tope. Los gastos y traspasos lo usan primero; si se vacía, su configuración se conserva para la próxima vez.
          </p>
        </Block>
      )}

      <Block title="Movimientos de la cuenta">
        <FilteredMovements
          filter={{ account_id: a.id, source: 'debit' }}
          emptyText="Aún no hay movimientos en esta cuenta."
          loadingLabel="Cargando movimientos de la cuenta"
        />
      </Block>

      <p className="sr-only" role="status">
        {notice}
      </p>
      {/* Fase 8a-2: aviso de presupuesto tras registrar un gasto (visible). */}
      <BudgetWarning text={splitNotice(notice)[1]} />

      <Dialog open={formDialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
          {formDialog && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {FORM_COPY[formDialog].title} {formDialog === 'transfer' ? `desde ${a.name}` : `en ${a.name}`}
                </DialogTitle>
                <DialogDescription>{FORM_COPY[formDialog].description}</DialogDescription>
              </DialogHeader>
              {formDialog === 'deposit' ? (
                <DebitDepositForm defaultAccountId={a.id} onSuccess={done} onCancel={() => setDialog(null)} />
              ) : formDialog === 'expense' ? (
                <DebitExpenseForm defaultAccountId={a.id} onSuccess={done} onCancel={() => setDialog(null)} />
              ) : (
                <TransferForm defaultFromId={a.id} onSuccess={done} onCancel={() => setDialog(null)} />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
      <AccountFormDialog open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)} account={a} onSaved={setNotice} />
      {dialog === 'archive' && <ArchiveAccountDialog account={a} open onOpenChange={(o) => !o && setDialog(null)} onDone={setNotice} />}
      {sub && (
        <SubConfigDialog
          open={dialog === 'sub'}
          onOpenChange={(o) => !o && setDialog(null)}
          subId={sub.id}
          accountName={a.name}
          config={sub.investment_config}
          fallbackFrequency={inv?.payment_frequency}
          onSaved={setNotice}
        />
      )}
      <StatementExportDialog open={dialog === 'statement'} onOpenChange={(o) => !o && setDialog(null)} account={a} />
    </div>
  );
}
