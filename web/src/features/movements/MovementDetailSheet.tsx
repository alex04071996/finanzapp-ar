import { Link } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Lock, Pencil, Trash2 } from 'lucide-react';
import type { MovementDto } from '@finanzapp/contracts';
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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { creditApi, debitApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { categoryLabel, KIND_LABELS } from '@/lib/labels';
import { isExpenseCategory } from '@finanzapp/labels';
import { CategoryPicker } from './CategoryPicker';
import { JobLinkPicker } from './JobLinkPicker';
import { ReverseAction } from './ReverseAction';
import { afterOperation } from '@/lib/queries';
import { CreditPurchaseForm, DebitDepositForm, DebitExpenseForm } from './forms';
import { accountDisplay, amountDisplay, sourceLabel } from './display';
import { labelOf } from '@/lib/labels';

// ─────────────────────────────────────────────────────────────────────────
// Detalle de un movimiento (Fase 3c-1) con Editar y Eliminar. Reglas vigentes
// (las del servidor; el feed las expone en editable/lock_reason):
//  - con operation_id, la OPERACIÓN es la unidad (editar re-enruta, borrar
//    revierte todas sus partes); 409 si revertir deja una cuenta en negativo;
//  - crédito solo en ciclo abierto; nada archivado; débito solo depósito/gasto
//    fuera de un periodo cerrado.
// Los errores del servidor se muestran tal cual. Si pide confirmar la
// contraseña, el modal se abre encima y lo escrito se conserva.
// ─────────────────────────────────────────────────────────────────────────

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-foreground">{children}</dd>
    </>
  );
}

function EditForm({ m, onDone, onCancel }: { m: MovementDto; onDone: (msg: string) => void; onCancel: () => void }) {
  if (m.source === 'credit') {
    return (
      <CreditPurchaseForm
        edit={{
          id: m.id,
          cardName: m.account.name,
          values: {
            amount: m.amount,
            description: m.description,
            transaction_date: m.date,
            is_installment: m.installment !== null,
            total_installments: m.installment ? String(m.installment.total) : '',
            has_cashback: m.cashback !== null,
            cashback_percentage: m.cashback ? m.cashback.percentage : '',
            category: m.category && isExpenseCategory(m.category) ? m.category : '',
          },
          property: m.property ?? null,
          job: m.job ?? null, // Fase 11-1
        }}
        onSuccess={onDone}
        onCancel={onCancel}
      />
    );
  }
  const edit = {
    id: m.id,
    accountName: m.account.name,
    amount: m.amount,
    description: m.description,
    date: m.date,
    parts: m.legs.length,
    category: m.category,
    property: m.property ?? null,
    job: m.job ?? null, // Fase 11-1
  };
  return m.kind === 'income' ? (
    <DebitDepositForm edit={edit} onSuccess={onDone} onCancel={onCancel} />
  ) : (
    <DebitExpenseForm edit={edit} onSuccess={onDone} onCancel={onCancel} />
  );
}

export function MovementDetailSheet({
  movement: m,
  onClose,
  onDone,
}: {
  movement: MovementDto | null;
  onClose: () => void;
  onDone: (message: string) => void; // tras editar/eliminar
}) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const [mode, setMode] = useState<'view' | 'edit'>('view');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const remove = useMutation({
    mutationFn: (x: MovementDto) =>
      x.source === 'credit' ? creditApi.deleteTransaction(x.id) : debitApi.deleteTransaction(x.id),
    onSuccess: async () => {
      await afterOperation(qc);
      setConfirmOpen(false);
      onDone('Movimiento eliminado');
    },
  });

  function close(open: boolean) {
    if (open) return;
    setMode('view');
    remove.reset();
    onClose();
  }

  const amt = m ? amountDisplay(m, fmt) : null;
  const reversibleKind = m?.source === 'debit' && (m.kind === 'card_payment' || m.kind === 'transfer');
  const parts = m?.legs.length ?? 0;

  return (
    <Sheet open={m !== null} onOpenChange={close}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        {m && amt && (
          <>
            <SheetHeader>
              <SheetTitle>{mode === 'edit' ? 'Editar movimiento' : m.description}</SheetTitle>
              <SheetDescription>
                {labelOf(KIND_LABELS, m.kind, 'Movimiento')} · {sourceLabel(m)} · {dmy(m.date)}
              </SheetDescription>
            </SheetHeader>

            <div className="grid gap-5 px-4 pb-6">
              {mode === 'edit' ? (
                <EditForm
                  m={m}
                  onCancel={() => setMode('view')}
                  onDone={(msg) => {
                    setMode('view');
                    onDone(msg);
                  }}
                />
              ) : (
                <>
                  <p className={`num text-3xl font-semibold ${amt.tone === 'positive' ? 'text-positive' : 'text-foreground'}`}>
                    <span aria-hidden="true">{amt.text}</span>
                    <span className="sr-only">{amt.sr}</span>
                  </p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                    <Row label={m.source === 'credit' ? 'Tarjeta' : 'Cuenta'}>{accountDisplay(m)}</Row>
                    {/* Fase 7a-1: las derivadas (rendimientos, ajustes) se muestran; las demás se eligen abajo. */}
                    {!m.categorizable && m.category && <Row label="Categoría">{categoryLabel(m.category)}</Row>}
                    {m.installment && (
                      <Row label="A meses">
                        {m.installment.total} meses · {fmt.money(m.installment.amount)}/mes
                      </Row>
                    )}
                    {m.cashback && (
                      <Row label="Cashback">
                        {Number(m.cashback.percentage)}% · {fmt.money(m.cashback.amount)}
                      </Row>
                    )}
                    {m.property && (
                      <Row label="Inmueble">
                        <Link to="/investments/properties/$propertyId" params={{ propertyId: m.property.id }} className="text-link hover:underline">
                          {m.property.name}
                        </Link>
                      </Row>
                    )}
                    {m.broker && (
                      <Row label="Casa de bolsa">
                        <Link to="/investments/brokers/$brokerId" params={{ brokerId: m.broker.id }} className="text-link hover:underline">
                          {m.broker.name}
                        </Link>
                      </Row>
                    )}
                    {m.job && (
                      <Row label={m.kind === 'expense' ? 'Costo de' : 'Trabajo'}>
                        <Link to="/income/$jobId" params={{ jobId: m.job.id }} className="text-link hover:underline">
                          {m.job.name}
                        </Link>
                      </Row>
                    )}
                    {m.recurring && (
                      <Row label="Recurrente">
                        {m.recurring.description} · {dmy(m.recurring.due_date)}
                      </Row>
                    )}
                    <Row label="Registrado">{new Date(m.created_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}</Row>
                  </dl>

                  {m.categorizable && <CategoryPicker key={`${m.source}-${m.id}`} m={m} />}
                  {/* Fase 11-2: gasto o compra → costo de un trabajo o venta (también bloqueado). */}
                  {m.categorizable && m.kind === 'expense' && <JobLinkPicker key={`job-${m.source}-${m.id}`} m={m} />}

                  {parts > 1 && (
                    <section aria-label="Partes de la operación" className="grid gap-2 rounded-lg border border-border p-3">
                      <h3 className="text-sm font-semibold">Operación en {parts} partes</h3>
                      <ul className="grid gap-1 text-sm">
                        {m.legs.map((l, i) => (
                          <li key={`${l.account.id}-${i}`} className="flex justify-between gap-4">
                            <span className="text-muted-foreground">
                              {l.flow === 'out' ? 'Sale de' : 'Entra a'} <span className="text-foreground">{l.account.name}</span>
                            </span>
                            <span className="num font-medium">{fmt.money(l.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Fase 12-1: un pago de tarjeta o un traspaso se ANULA (operación inversa), no se edita. */}
                  {reversibleKind ? (
                    <ReverseAction key={`rev-${m.id}`} m={m} onDone={onDone} />
                  ) : m.editable ? (
                    <div className="flex flex-wrap gap-2">
                      <Button size="lg" className="h-10" onClick={() => setMode('edit')}>
                        <Pencil aria-hidden="true" />
                        Editar
                      </Button>
                      <Button variant="destructive" size="lg" className="h-10" onClick={() => setConfirmOpen(true)}>
                        <Trash2 aria-hidden="true" />
                        Eliminar
                      </Button>
                    </div>
                  ) : (
                    <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
                      <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      <span>
                        No se puede editar ni eliminar: {m.lock_reason ?? 'no lo permiten las reglas vigentes'}.
                        {m.categorizable && ' Solo la categoría se puede cambiar.'}
                      </span>
                    </p>
                  )}
                </>
              )}
            </div>

            <AlertDialog
              open={confirmOpen}
              onOpenChange={(o) => {
                if (!remove.isPending) setConfirmOpen(o);
                if (!o) remove.reset();
              }}
            >
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>¿Eliminar este movimiento?</AlertDialogTitle>
                  <AlertDialogDescription>
                    {parts > 1
                      ? `Es una operación en ${parts} partes: se revertirán todas en sus cuentas.`
                      : m.source === 'credit'
                        ? 'Se quitará de la tarjeta y se revertirá su cashback.'
                        : 'Se revertirá su efecto en el saldo de la cuenta.'}{' '}
                    Esta acción no se puede deshacer.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {remove.isError && (
                  <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {errorMessage(remove.error)}
                  </p>
                )}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
                  <Button variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate(m)}>
                    {remove.isPending ? 'Eliminando…' : 'Eliminar'}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
