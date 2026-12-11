import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Download, Plus } from 'lucide-react';
import type { PropertiesResponse, Property } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { saveBlob } from '@/lib/api/client';
import { propertiesApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { propertiesQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from '@/features/resumen/Block';
import { PropertyFormDialog } from './PropertyDialogs';
import { propertyStatusLabel, propertyTypeLabel } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — "Inversiones → Inmuebles": valor vigente (avalúo más reciente),
// capital (valor − saldo de los préstamos vinculados) y renta vigente. Su valor
// entra al patrimonio total, no a la posición neta.
// ─────────────────────────────────────────────────────────────────────────

export function PropertiesSection() {
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const q = useQuery(propertiesQuery());
  const exporter = useMutation({ mutationFn: propertiesApi.exportAll, onSuccess: ({ blob, filename }) => saveBlob(blob, filename) });
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button size="lg" className="h-10" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" />
          Nuevo inmueble
        </Button>
        <Button
          variant="outline"
          size="lg"
          className="h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
          aria-disabled={exporter.isPending || undefined}
          onClick={() => !exporter.isPending && exporter.mutate()}
        >
          <Download aria-hidden="true" />
          {exporter.isPending ? 'Exportando…' : 'Exportar inmuebles'}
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
        <Block title="Inmuebles">
          <LoadingRows rows={3} label="Cargando inmuebles" />
        </Block>
      ) : q.isError ? (
        <Block title="Inmuebles">
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        </Block>
      ) : (
        <>
          <Totals data={q.data} />
          <PropertyList title={`Activos (${q.data.totals.active_count})`} items={q.data.items.filter((p) => p.status === 'active')} empty="No tienes inmuebles. Registra una casa, departamento o terreno con «Nuevo inmueble»." />
          {q.data.items.some((p) => p.status === 'sold') && <PropertyList title="Vendidos" items={q.data.items.filter((p) => p.status === 'sold')} empty="" />}
        </>
      )}
      <PropertyFormDialog open={creating} onOpenChange={setCreating} onSaved={setNotice} />
    </div>
  );
}

function Totals({ data }: { data: PropertiesResponse }) {
  const fmt = useFormatters();
  const items: [string, string][] = [
    ['Valor vigente', fmt.money(data.totals.value)],
    ['Saldo de préstamos vinculados', fmt.money(data.totals.loans_outstanding)],
    ['Tu capital', fmt.money(data.totals.equity)],
  ];
  if (Number(data.totals.deposits_held) > 0) items.push(['Depósitos por devolver', fmt.money(data.totals.deposits_held)]);
  return (
    <Block title="Resumen de inmuebles">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-x-10 gap-y-4">
        {items.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="text-[0.8125rem] text-muted-foreground">{label}</dt>
            <dd className="num text-2xl font-semibold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[0.8125rem] text-muted-foreground">El valor de tus inmuebles entra a tu patrimonio total (Inicio); tu posición neta no cambia.</p>
    </Block>
  );
}

function PropertyList({ title, items, empty }: { title: string; items: Property[]; empty: string }) {
  const fmt = useFormatters();
  return (
    <Block title={title}>
      {items.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <ul className="divide-y divide-border" aria-label={title}>
          {items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Link to="/investments/properties/$propertyId" params={{ propertyId: p.id }} className="text-base font-semibold text-link hover:underline">
                    {p.name}
                  </Link>
                  <Badge variant="outline">{propertyTypeLabel(p.type)}</Badge>
                  {p.status !== 'active' && <Badge variant="secondary">{propertyStatusLabel(p.status)}</Badge>}
                </div>
                {p.location && <p className="text-[0.8125rem] text-muted-foreground">{p.location}</p>}
                <p className="num text-sm text-foreground">
                  {p.status === 'active'
                    ? `Valor ${fmt.money(p.current_value)} (al ${dmy(p.current_value_date)}) · capital ${fmt.money(p.equity)}`
                    : `Vendido el ${p.sold_at ? dmy(p.sold_at) : '—'} en ${fmt.money(p.sale_price ?? '0')} · ${Number(p.gain) < 0 ? 'pérdida' : 'ganancia'} ${fmt.signedMoney(Number(p.gain ?? 0))}`}
                </p>
                {p.active_contract && (
                  <p className="num text-[0.8125rem] text-muted-foreground">
                    Renta {fmt.money(p.active_contract.amount)} el día {p.active_contract.payment_day} · {p.active_contract.tenant}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Block>
  );
}
