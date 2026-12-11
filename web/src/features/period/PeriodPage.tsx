import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { ClosePeriodResponse, DebitAccountOverview, DifferenceType } from '@finanzapp/contracts';
import { cn } from 'cn';
import { PageHeader } from '@/components/layout/PageHeader';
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
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ExportButton } from '@/features/credit/shared';
import { parseMoney } from '@/features/movements/forms/validation';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { ApiRequestError } from '@/lib/api/errors';
import { periodsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, dmyInstant } from '@/lib/dates';
import { capitalize, useFormatters } from '@/lib/format';
import { currentPeriodQuery, debitOverviewQuery, afterOperation, periodsQuery } from '@/lib/queries';
import { classificationsToSave, DIFFERENCE_OPTIONS, difference, NOTES_MAX, periodName, reportedError } from './logic';

const TH = 'px-3 py-2 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase';
const TD = 'px-3 py-2.5 align-middle';
const STEPS = ['Saldos reales', 'Diferencias', 'Clasificar'] as const;

// /period — corte mensual (Fase 3c-4): asistente de 3 pasos (paridad con el
// móvil) + historial de periodos cerrados con su conciliación y Excel.
export function PeriodPage() {
  const current = useQuery(currentPeriodQuery());
  const noPeriod = current.isError && current.error instanceof ApiRequestError && current.error.status === 404;
  const p = current.data;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Corte mensual"
        description={
          p
            ? `Periodo de ${periodName(p.period_month, p.period_year)} · abierto desde ${dmy(p.start_date)}`
            : 'Compara el saldo de cada cuenta con tu banco y cierra el mes.'
        }
      />
      {current.isPending ? (
        <LoadingRows rows={4} label="Cargando periodo" />
      ) : noPeriod ? (
        <Block title="Cerrar el corte">
          <EmptyState>No hay un periodo abierto. Se abre solo al crear tu primera cuenta de débito.</EmptyState>
        </Block>
      ) : current.isError ? (
        <ErrorState error={current.error} onRetry={() => void current.refetch()} />
      ) : (
        <CloseWizard periodLabel={periodName(current.data.period_month, current.data.period_year)} />
      )}
      <History />
    </div>
  );
}

function Stepper({ step }: { step: 1 | 2 | 3 }) {
  return (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label="Pasos del corte">
      {STEPS.map((label, i) => {
        const n = (i + 1) as 1 | 2 | 3;
        return (
          <li
            key={label}
            aria-current={n === step ? 'step' : undefined}
            className={cn(
              'rounded-full border px-3 py-1',
              n === step ? 'border-transparent bg-primary font-medium text-primary-foreground' : n < step ? 'border-border text-foreground' : 'border-border text-muted-foreground',
            )}
          >
            {n}. {label}
            {n < step && <span className="sr-only"> (completado)</span>}
          </li>
        );
      })}
    </ol>
  );
}

function CloseWizard({ periodLabel }: { periodLabel: string }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const accountsQ = useQuery(debitOverviewQuery(false));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [reported, setReported] = useState<Record<string, string>>({});
  const [showErrors, setShowErrors] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<ClosePeriodResponse | null>(null);
  const [selections, setSelections] = useState<Record<string, DifferenceType | ''>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const close = useMutation({
    mutationFn: (accounts: DebitAccountOverview[]) =>
      periodsApi.close({ account_balances: accounts.map((a) => ({ account_id: a.id, reported_balance: parseMoney(reported[a.id] ?? '')! })) }),
    onSuccess: async (data) => {
      setResult(data);
      setConfirm(false);
      setStep(3);
      await afterOperation(qc);
    },
  });
  const saveClassifications = useMutation({
    mutationFn: async (items: ReturnType<typeof classificationsToSave>) => {
      const outcomes = await Promise.allSettled(items.map((i) => periodsApi.classify(result!.period_closed.id, i.accountId, i.body)));
      return { total: items.length, failed: outcomes.filter((o) => o.status === 'rejected').length };
    },
    onSuccess: async ({ total, failed }) => {
      await afterOperation(qc); // Fase 8b-1: refresco centralizado
      setNotice(
        failed
          ? `${failed} de ${total} clasificaciones no se guardaron; puedes clasificarlas desde el historial.`
          : total
            ? `${total} ${total === 1 ? 'clasificación guardada' : 'clasificaciones guardadas'}.`
            : 'Corte cerrado sin clasificar diferencias.',
      );
      if (!failed) {
        // Terminado: el asistente vuelve al paso 1 para el periodo nuevo.
        setResult(null);
        setStep(1);
        setReported({});
        setSelections({});
        setNotes({});
        setShowErrors(false);
      }
    },
  });

  if (accountsQ.isPending) return <LoadingRows rows={4} label="Cargando cuentas" />;
  if (accountsQ.isError) return <ErrorState error={accountsQ.error} onRetry={() => void accountsQ.refetch()} />;
  const accounts = accountsQ.data.items;
  if (accounts.length === 0) {
    return (
      <Block title={`Cerrar el corte de ${periodLabel}`}>
        <EmptyState>No tienes cuentas de débito activas.</EmptyState>
      </Block>
    );
  }
  const errors = Object.fromEntries(accounts.map((a) => [a.id, reportedError(reported[a.id] ?? '')]));
  const allValid = accounts.every((a) => !errors[a.id]);

  return (
    <Block title={step === 3 && result ? 'Clasificar diferencias' : `Cerrar el corte de ${periodLabel}`}>
      {notice && step === 1 && (
        <p role="status" className="rounded-lg border border-border bg-muted px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      <Stepper step={step} />

      {step === 1 && (
        <>
          <p className="text-sm text-muted-foreground">Escribe el saldo real de cada cuenta según tu banco o cartera.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className={TH}>Cuenta</th>
                  <th className={`${TH} text-right`}>Calculado</th>
                  <th className={`${TH} text-right`}>Excedente</th>
                  <th className={TH}>Saldo real</th>
                  <th className={TH}>
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const err = showErrors ? errors[a.id] : undefined;
                  const errId = `rep-err-${a.id}`;
                  return (
                    <tr key={a.id} className="border-b border-border last:border-0">
                      <td className={`${TD} font-medium`}>{a.name}</td>
                      <td className={`${TD} num text-right`}>{fmt.money(a.principal_balance)}</td>
                      <td className={`${TD} num text-right text-muted-foreground`}>{a.excedente ? fmt.money(a.excedente.balance) : '—'}</td>
                      <td className={`${TD} w-56`}>
                        <Input
                          className="num h-10"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0.00"
                          aria-label={`Saldo real de ${a.name}`}
                          aria-invalid={err ? true : undefined}
                          aria-describedby={err ? errId : undefined}
                          value={reported[a.id] ?? ''}
                          onChange={(e) => setReported((r) => ({ ...r, [a.id]: e.target.value }))}
                        />
                        {err && (
                          <p id={errId} className="mt-1 text-[0.8125rem] text-destructive">
                            {err}
                          </p>
                        )}
                      </td>
                      <td className={TD}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setReported((r) => ({ ...r, [a.id]: Number(a.principal_balance).toFixed(2) }))}
                          aria-label={`Igual al calculado: ${a.name}`}
                        >
                          Igual al calculado
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">El excedente se muestra como referencia: el corte concilia el saldo de la cuenta principal.</p>
          <div className="flex justify-end">
            <Button
              size="lg"
              className="h-10"
              onClick={() => {
                setShowErrors(true);
                if (allValid) setStep(2);
              }}
            >
              Ver diferencias
            </Button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th className={TH}>Cuenta</th>
                  <th className={`${TH} text-right`}>Calculado</th>
                  <th className={`${TH} text-right`}>Reportado</th>
                  <th className={`${TH} text-right`}>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((a) => {
                  const rep = parseMoney(reported[a.id] ?? '')!;
                  const diff = difference(rep, Number(a.principal_balance));
                  return (
                    <tr key={a.id} className="border-b border-border last:border-0">
                      <td className={`${TD} font-medium`}>{a.name}</td>
                      <td className={`${TD} num text-right`}>{fmt.money(a.principal_balance)}</td>
                      <td className={`${TD} num text-right`}>{fmt.money(rep)}</td>
                      <td className={`${TD} num text-right`}>{diff === 0 ? <span className="text-muted-foreground">Sin diferencia</span> : <span className="font-semibold">{fmt.signedMoney(diff)}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
            Al cerrar, el saldo reportado reemplaza al calculado y empieza el siguiente periodo. No se puede deshacer.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="lg" className="h-10" onClick={() => setStep(1)}>
              Volver
            </Button>
            <Button size="lg" className="h-10" onClick={() => setConfirm(true)}>
              Cerrar corte de {periodLabel.split(' ')[0]}
            </Button>
          </div>
          <AlertDialog open={confirm} onOpenChange={(o) => !close.isPending && setConfirm(o)}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>¿Cerrar el corte de {periodLabel}?</AlertDialogTitle>
                <AlertDialogDescription>
                  Los saldos reportados pasan a ser el punto de partida y los movimientos de este periodo quedan en solo lectura.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {close.isError && (
                <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {errorMessage(close.error)}
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <Button
                  aria-disabled={close.isPending || undefined}
                  onClick={() => {
                    if (!close.isPending) close.mutate(accounts);
                  }}
                >
                  {close.isPending ? 'Cerrando…' : 'Cerrar corte'}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}

      {step === 3 && result && (
        <ClassifyStep
          result={result}
          selections={selections}
          notes={notes}
          onSelect={(id, v) => setSelections((s) => ({ ...s, [id]: v }))}
          onNote={(id, v) => setNotes((s) => ({ ...s, [id]: v }))}
          busy={saveClassifications.isPending}
          error={saveClassifications.isError ? errorMessage(saveClassifications.error) : step === 3 ? notice : ''}
          onSave={() => {
            if (!saveClassifications.isPending) saveClassifications.mutate(classificationsToSave(result.reconciliation_summary, selections, notes));
          }}
        />
      )}
    </Block>
  );
}

export function DifferenceSelect({ value, onChange, label }: { value: DifferenceType | ''; onChange: (v: DifferenceType) => void; label: string }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as DifferenceType)}>
      <SelectTrigger aria-label={label} className="h-10 w-full data-[size=default]:h-10">
        <SelectValue placeholder="Sin clasificar" />
      </SelectTrigger>
      <SelectContent position="popper">
        {DIFFERENCE_OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ClassifyStep(props: {
  result: ClosePeriodResponse;
  selections: Record<string, DifferenceType | ''>;
  notes: Record<string, string>;
  onSelect: (id: string, v: DifferenceType) => void;
  onNote: (id: string, v: string) => void;
  busy: boolean;
  error: string;
  onSave: () => void;
}) {
  const fmt = useFormatters();
  const rows = props.result.reconciliation_summary.filter((r) => r.has_difference);
  const pending = classificationsToSave(props.result.reconciliation_summary, props.selections, props.notes).length;
  return (
    <>
      <p role="status" className="text-sm">
        Corte de {periodName(props.result.period_closed.period_month, props.result.period_closed.period_year)} cerrado.{' '}
        {rows.length ? 'Clasifica las diferencias (opcional): solo se guardan las que elijas.' : 'No hubo diferencias.'}
      </p>
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Cuenta</th>
                <th className={`${TH} text-right`}>Diferencia</th>
                <th className={TH}>Clasificación</th>
                <th className={TH}>Nota (opcional)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.account_id} className="border-b border-border last:border-0">
                  <td className={`${TD} font-medium`}>{r.account_name}</td>
                  <td className={`${TD} num text-right font-semibold`}>{fmt.signedMoney(r.difference)}</td>
                  <td className={`${TD} w-64`}>
                    <DifferenceSelect value={props.selections[r.account_id] ?? ''} onChange={(v) => props.onSelect(r.account_id, v)} label={`Clasificación de ${r.account_name}`} />
                  </td>
                  <td className={TD}>
                    <Input
                      className="h-10"
                      maxLength={NOTES_MAX}
                      aria-label={`Nota de ${r.account_name}`}
                      value={props.notes[r.account_id] ?? ''}
                      onChange={(e) => props.onNote(r.account_id, e.target.value)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {props.error && (
        <p role="alert" className="text-sm text-destructive">
          {props.error}
        </p>
      )}
      <div className="flex justify-end">
        <Button size="lg" className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70" aria-disabled={props.busy || undefined} onClick={props.onSave}>
          {props.busy ? 'Guardando…' : rows.length ? `Guardar clasificaciones${pending ? ` (${pending})` : ''}` : 'Listo'}
        </Button>
      </div>
    </>
  );
}

function History() {
  const fmt = useFormatters();
  const q = useQuery(periodsQuery());
  const closed = q.data?.items.filter((p) => p.status === 'closed') ?? [];
  return (
    <Block title="Historial de cortes">
      {q.isPending ? (
        <LoadingRows rows={3} label="Cargando historial" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : closed.length === 0 ? (
        <EmptyState>Aún no has cerrado ningún corte.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className={TH}>Periodo</th>
                <th className={TH}>Del – al</th>
                <th className={TH}>Cerrado el</th>
                <th className={`${TH} text-right`}>Con diferencia</th>
                <th className={`${TH} text-right`}>Diferencia total</th>
                <th className={`${TH} text-right`}>Sin clasificar</th>
                <th className={TH}>
                  <span className="sr-only">Exportar</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {closed.map((p) => (
                <tr key={p.id} className="border-b border-border last:border-0">
                  <td className={TD}>
                    <Link to="/period/$periodId" params={{ periodId: p.id }} className="inline-flex min-h-6 items-center font-medium text-link hover:underline">
                      {capitalize(periodName(p.period_month, p.period_year))}
                    </Link>
                  </td>
                  <td className={`${TD} num`}>
                    {dmy(p.start_date)} – {p.end_date ? dmy(p.end_date) : '—'}
                  </td>
                  <td className={`${TD} num`}>{p.closed_at ? dmyInstant(p.closed_at) : '—'}</td>
                  <td className={`${TD} num text-right`}>
                    {p.summary ? `${p.summary.with_difference} de ${p.summary.accounts}` : '—'}
                  </td>
                  <td className={`${TD} num text-right`}>{p.summary ? fmt.signedMoney(p.summary.total_difference) : '—'}</td>
                  <td className={`${TD} num text-right`}>{p.summary?.unclassified ?? '—'}</td>
                  <td className={`${TD} text-right`}>
                    <ExportButton label="Excel" size="sm" variant="ghost" run={() => periodsApi.export(p.id)} />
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
