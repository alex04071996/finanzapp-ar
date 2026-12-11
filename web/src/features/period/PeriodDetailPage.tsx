import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { DifferenceType } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Breadcrumbs, CRUMB_LINK, ExportButton, Stat } from '@/features/credit/shared';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { periodsApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, dmyInstant } from '@/lib/dates';
import { capitalize, useFormatters } from '@/lib/format';
import { periodReconciliationQuery, periodsQuery, afterOperation } from '@/lib/queries';
import { DifferenceSelect } from './PeriodPage';
import { DIFFERENCE_LABELS, NOTES_MAX, periodName } from './logic';

const TH = 'px-3 py-2 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase';
const TD = 'px-3 py-2.5 align-middle';

// /period/$periodId — conciliación de un corte (Fase 3c-4). Las diferencias se
// pueden clasificar (o reclasificar) aquí en cualquier momento.
export function PeriodDetailPage({ periodId }: { periodId: string }) {
  const fmt = useFormatters();
  const qc = useQueryClient();
  const list = useQuery(periodsQuery());
  const recs = useQuery(periodReconciliationQuery(periodId));
  const [edits, setEdits] = useState<Record<string, { type?: DifferenceType; notes?: string }>>({});
  const [notice, setNotice] = useState('');
  const period = list.data?.items.find((p) => p.id === periodId);

  const save = useMutation({
    mutationFn: async () => {
      const items = Object.entries(edits).filter(([id, e]) => e.type || recs.data?.find((r) => r.account_id === id)?.difference_type);
      const outcomes = await Promise.allSettled(
        items.map(([accountId, e]) => {
          const r = recs.data!.find((x) => x.account_id === accountId)!;
          const type = (e.type ?? r.difference_type)!;
          const notes = (e.notes ?? r.notes ?? '').trim();
          return periodsApi.classify(periodId, accountId, { difference_type: type, ...(notes ? { notes } : {}) });
        }),
      );
      return { total: items.length, failed: outcomes.filter((o) => o.status === 'rejected').length };
    },
    onSuccess: async ({ total, failed }) => {
      await afterOperation(qc); // Fase 8b-1: refresco centralizado
      setEdits({});
      setNotice(failed ? `${failed} de ${total} no se guardaron.` : `${total} ${total === 1 ? 'cambio guardado' : 'cambios guardados'}.`);
    },
  });

  const title = period ? capitalize(periodName(period.period_month, period.period_year)) : 'Corte';
  const rows = recs.data ?? [];
  const total = rows.reduce((a, r) => a + Number(r.difference), 0);

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs
        links={[
          <Link key="period" to="/period" className={CRUMB_LINK}>
            Corte mensual
          </Link>,
        ]}
        current={title}
      />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[1.875rem] font-semibold tracking-[-0.01em]">Corte de {title.toLowerCase()}</h1>
          {period && (
            <p className="mt-1 text-sm text-muted-foreground">
              Del <span className="num">{dmy(period.start_date)}</span> al <span className="num">{period.end_date ? dmy(period.end_date) : '—'}</span>
              {period.closed_at && <> · Cerrado el <span className="num">{dmyInstant(period.closed_at)}</span></>}
            </p>
          )}
        </div>
        <ExportButton run={() => periodsApi.export(periodId)} />
      </div>

      {recs.isPending ? (
        <LoadingRows rows={4} label="Cargando conciliación" />
      ) : recs.isError ? (
        <ErrorState error={recs.error} onRetry={() => void recs.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState>Este periodo no tiene conciliación.</EmptyState>
      ) : (
        <>
          <section aria-label="Resumen del corte" className="grid grid-cols-1 gap-4 rounded-card border border-border bg-card px-6 py-5 sm:grid-cols-3">
            <Stat label="Cuentas conciliadas" value={rows.length} />
            <Stat label="Con diferencia" value={rows.filter((r) => Number(r.difference) !== 0).length} />
            <Stat label="Diferencia total" value={fmt.signedMoney(total)} />
          </section>
          <Block title="Conciliación por cuenta">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className={TH}>Cuenta</th>
                    <th className={`${TH} text-right`}>Calculado</th>
                    <th className={`${TH} text-right`}>Reportado</th>
                    <th className={`${TH} text-right`}>Diferencia</th>
                    <th className={TH}>Clasificación</th>
                    <th className={TH}>Nota</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const hasDiff = Number(r.difference) !== 0;
                    const e = edits[r.account_id] ?? {};
                    const name = r.account_name ?? 'Cuenta';
                    return (
                      <tr key={r.id} className="border-b border-border last:border-0">
                        <td className={`${TD} font-medium`}>{name}</td>
                        <td className={`${TD} num text-right`}>{fmt.money(r.calculated_balance)}</td>
                        <td className={`${TD} num text-right`}>{fmt.money(r.reported_balance)}</td>
                        <td className={`${TD} num text-right`}>
                          {hasDiff ? <span className="font-semibold">{fmt.signedMoney(r.difference)}</span> : <span className="text-muted-foreground">Sin diferencia</span>}
                        </td>
                        <td className={`${TD} w-64`}>
                          {hasDiff ? (
                            <DifferenceSelect
                              value={e.type ?? r.difference_type ?? ''}
                              onChange={(v) => setEdits((x) => ({ ...x, [r.account_id]: { ...x[r.account_id], type: v } }))}
                              label={`Clasificación de ${name}`}
                            />
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className={TD}>
                          {hasDiff ? (
                            <Input
                              className="h-10"
                              maxLength={NOTES_MAX}
                              aria-label={`Nota de ${name}`}
                              value={e.notes ?? r.notes ?? ''}
                              onChange={(ev) => setEdits((x) => ({ ...x, [r.account_id]: { ...x[r.account_id], notes: ev.target.value } }))}
                            />
                          ) : (
                            <span className="text-muted-foreground">{r.notes ?? '—'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[0.8125rem] text-muted-foreground">
              Clasificaciones: {Object.values(DIFFERENCE_LABELS).join(' · ')}. El calculado es el saldo de la cuenta principal.
            </p>
            {save.isError && (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(save.error)}
              </p>
            )}
            <p role="status" className="text-sm">
              {notice}
            </p>
            {Object.keys(edits).length > 0 && (
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="lg" className="h-10" onClick={() => setEdits({})}>
                  Descartar
                </Button>
                <Button
                  size="lg"
                  className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
                  aria-disabled={save.isPending || undefined}
                  onClick={() => {
                    if (!save.isPending) save.mutate();
                  }}
                >
                  {save.isPending ? 'Guardando…' : 'Guardar cambios'}
                </Button>
              </div>
            )}
          </Block>
        </>
      )}
    </div>
  );
}
