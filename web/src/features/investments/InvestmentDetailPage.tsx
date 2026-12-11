import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import type { TermInvestment } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/layout/PageHeader';
import { dmy } from '@/lib/dates';
import { useFormatters, type Formatters } from '@/lib/format';
import { investmentDetailQuery } from '@/lib/queries';
import { Block, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { EstimateTable } from './InvestmentDialogs';
import { InvestmentActions, MaturityText, ResultText, useInvestmentDialogs } from './InvestmentsPage';
import { termStatusLabel, termTypeLabel } from './logic';

// Fase 10a-1 — detalle de una inversión a plazo: términos, devengado e ISR
// estimados (por ejercicio) y, si ya se cerró, lo realmente recibido.
export function InvestmentDetailPage({ investmentId }: { investmentId: string }) {
  const fmt = useFormatters();
  const q = useQuery(investmentDetailQuery(investmentId));
  const [notice, setNotice] = useState('');
  const dialogs = useInvestmentDialogs(setNotice);

  return (
    <div className="flex flex-col gap-5">
      <Link to="/investments" className="flex w-fit items-center gap-1 text-sm text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Inversiones
      </Link>
      {q.isPending ? (
        <Block title="Inversión">
          <LoadingRows rows={4} label="Cargando inversión" />
        </Block>
      ) : q.isError ? (
        <Block title="Inversión">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <PageHeader title={`${q.data.institution}${q.data.name ? ` · ${q.data.name}` : ''}`} description={`${termTypeLabel(q.data.type)} · ${termStatusLabel(q.data.status)}`} />
            <InvestmentActions t={q.data} onAction={(a) => dialogs.open(a, q.data)} />
          </div>
          {notice && (
            <p role="status" className="rounded-lg border border-border bg-muted px-3 py-2 text-sm">
              {notice}
            </p>
          )}
          <Terms t={q.data} fmt={fmt} />
          <Block title={q.data.status === 'active' ? 'Estimado' : 'Estimado original'}>
            {q.data.status === 'active' && (
              <dl className="num grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-8 gap-y-3">
                <Item label={`Devengado a hoy (${q.data.estimate.days_elapsed} de ${q.data.estimate.days_total} días)`} value={fmt.money(q.data.estimate.accrued_gross)} />
                <Item label="ISR a hoy" value={fmt.money(q.data.estimate.accrued_isr)} />
                <Item label="Devengado neto" value={fmt.money(q.data.estimate.accrued_net)} />
                <Item label="Total al vencer" value={fmt.money(q.data.estimate.expected_total)} />
              </dl>
            )}
            <EstimateTable e={q.data.estimate} fmt={fmt} caption="Al vencimiento. El ISR se estima sobre el capital con la tasa de cada ejercicio; el banco puede retener otro monto." />
          </Block>
          {q.data.status !== 'active' && (
            <Block title="Cierre">
              <dl className="num grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-8 gap-y-3">
                <Item label={q.data.status === 'withdrawn' ? 'Retiro anticipado' : 'Vencimiento registrado'} value={q.data.closed_at ? dmy(q.data.closed_at) : '—'} />
                <Item label="Recibido" value={fmt.money(q.data.received_amount ?? '0')} />
                <Item label="En la cuenta" value={q.data.payout_account?.name ?? '—'} />
                <div className="flex flex-col gap-0.5">
                  <dt className="text-[0.8125rem] text-muted-foreground">Resultado</dt>
                  <dd className="font-semibold">
                    <ResultText t={q.data} fmt={fmt} />
                  </dd>
                </div>
              </dl>
              {q.data.renewed_to_id && (
                <Link to="/investments/$investmentId" params={{ investmentId: q.data.renewed_to_id }} className="text-sm text-link hover:underline">
                  Ver la inversión en la que se reinvirtió
                </Link>
              )}
            </Block>
          )}
        </>
      )}
      {dialogs.dialogs}
    </div>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
      <dd className="font-semibold text-foreground">{value}</dd>
    </div>
  );
}

function Terms({ t, fmt }: { t: TermInvestment; fmt: Formatters }) {
  return (
    <Block title="Términos">
      <dl className="num grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-x-8 gap-y-3">
        <Item label={t.type === 'DESCUENTO' ? 'Precio pagado' : 'Monto invertido'} value={fmt.money(t.amount)} />
        {t.type === 'DESCUENTO' && <Item label="Títulos × valor nominal" value={`${t.titles ?? 0} × ${fmt.money(t.face_value ?? '0')}`} />}
        <Item label="Tasa anual" value={`${Number(t.annual_rate).toFixed(2)} % (base ${t.day_basis})`} />
        <Item label="Inicio" value={dmy(t.start_date)} />
        <Item label="Vencimiento" value={dmy(t.maturity_date)} />
        <Item label="Cuenta de origen" value={`${t.source_account.name}${t.source_account.archived ? ' (archivada)' : ''}`} />
      </dl>
      {t.status === 'active' && (
        <p className="text-sm">
          <MaturityText t={t} />
        </p>
      )}
      <div className="flex flex-wrap gap-2 text-[0.8125rem] text-muted-foreground">
        {!t.outflow_recorded && <Badge variant="outline">Registrada sin salida de la cuenta</Badge>}
        {t.renewed_from_id && (
          <Link to="/investments/$investmentId" params={{ investmentId: t.renewed_from_id }} className="text-link hover:underline">
            Viene de una reinversión
          </Link>
        )}
        {t.note && <span>{t.note}</span>}
      </div>
    </Block>
  );
}
