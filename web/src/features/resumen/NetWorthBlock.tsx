import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { NetWorthBreakdown } from '@finanzapp/contracts';
import { dmy } from '@/lib/dates';
import { capitalize, monthName, useFormatters, type Formatters } from '@/lib/format';
import { netWorthQuery } from '@/lib/queries';
import { Block, EmptyState, ErrorState, LoadingRows } from './Block';
import { Sparkline } from './Sparkline';

// ─────────────────────────────────────────────────────────────────────────
// Fase 10a-2 — "Patrimonio total" (aparte de la liquidez neta). Fase 10b:
// liquidez neta + a plazo + efectivo en casas de bolsa + acciones (valor de mercado,
// con la fecha del precio; sin precio = costo) + por cobrar + inmuebles − préstamos
// recibidos − depósitos en garantía por devolver. Evolución = foto del día 1 de cada
// mes (antes de v1.20.0 no hay dato: queda en blanco) + hoy.
// ─────────────────────────────────────────────────────────────────────────

export function NetWorthBlock() {
  const fmt = useFormatters();
  const q = useQuery(netWorthQuery());
  const [asTable, setAsTable] = useState(false);
  return (
    <Block
      title="Patrimonio total"
      action={
        q.data && (
          <button
            type="button"
            aria-pressed={asTable}
            onClick={() => setAsTable((v) => !v)}
            className="inline-flex min-h-6 cursor-pointer items-center text-sm font-medium text-link hover:underline"
          >
            {asTable ? 'Ver desglose' : 'Ver evolución'}
          </button>
        )
      }
    >
      {q.isPending ? (
        <LoadingRows rows={3} label="Cargando patrimonio total" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <>
          <p className="num text-2xl font-semibold text-foreground">{fmt.money(q.data.current.total)}</p>
          {asTable ? <Evolution points={q.data.points} fmt={fmt} /> : <Breakdown b={q.data.current} fmt={fmt} />}
          <Sparkline values={q.data.points.map((p) => (p.net_worth === null ? null : Number(p.net_worth)))} color="var(--kpi-net)" />
          <p className="text-xs text-muted-foreground">
            Incluye lo invertido (<Link to="/investments" className="text-link hover:underline">a plazo</Link>,{' '}
            <Link to="/investments" search={{ tab: 'brokers' }} className="text-link hover:underline">bolsa</Link>),{' '}
            <Link to="/investments" search={{ tab: 'properties' }} className="text-link hover:underline">inmuebles</Link> y préstamos; tu liquidez neta no.
          </p>
        </>
      )}
    </Block>
  );
}

export function Breakdown({ b, fmt }: { b: NetWorthBreakdown; fmt: Formatters }) {
  // Fase 10b: la liquidez neta (ya sin tarjetas) encabeza; servidores < v1.21.0: disponible y tarjetas.
  const v21 = b.liquidity_net !== undefined;
  const stocksLabel = `Acciones${b.stocks_price_date ? ` (precio al ${dmy(b.stocks_price_date)})` : ''}${b.stocks_unpriced ? ` · ${b.stocks_unpriced} al costo` : ''}`;
  const assets: [string, string][] = v21
    ? [
        ['Liquidez neta', b.liquidity_net!],
        ['A plazo', b.term],
        ['Efectivo en casas de bolsa', b.broker_cash ?? '0'],
        [stocksLabel, b.stocks ?? '0'],
        // Fase 11-1: el por cobrar de trabajos va aparte del de préstamos (servidores < v1.23.0 no lo mandan).
        [b.jobs_receivable !== undefined ? 'Por cobrar de préstamos' : 'Por cobrar', b.receivable],
        ...(b.jobs_receivable !== undefined ? [['Por cobrar de trabajos', b.jobs_receivable] as [string, string]] : []),
        ['Inmuebles', b.properties],
      ]
    : [
        ['Disponible', b.available],
        ['A plazo', b.term],
        ['Por cobrar', b.receivable],
        ['Inmuebles', b.properties],
      ];
  const liabilities: [string, string][] = [
    ['Préstamos recibidos', b.loans_received],
    ...(v21 ? [] : [['Tarjetas', b.cards] as [string, string]]),
    ['Depósitos por devolver', b.deposits_held],
  ];
  const rows = (list: [string, string][], sign: '+' | '−') =>
    list.map(([label, v]) => (
      <div key={label} className="contents">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="num text-right text-foreground">{sign === '−' && Number(v) > 0 ? `−${fmt.money(v)}` : fmt.money(v)}</dd>
      </div>
    ));
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[0.8125rem]">
      {rows(assets, '+')}
      <div className="col-span-2 my-0.5 border-t border-border" aria-hidden="true" />
      {rows(liabilities, '−')}
    </dl>
  );
}

function Evolution({ points, fmt }: { points: { month: string; date: string; net_worth: string | null; live: boolean }[]; fmt: Formatters }) {
  const shown = points.slice(-7);
  if (shown.every((p) => p.net_worth === null || p.live) && shown.length <= 1) return <EmptyState>La evolución empieza con la foto del próximo día 1.</EmptyState>;
  return (
    <table className="w-full text-[0.8125rem]">
      <caption className="sr-only">Patrimonio total al día 1 de cada mes y hoy</caption>
      <tbody>
        {[...shown].reverse().map((p) => (
          <tr key={`${p.date}-${p.live}`} className="border-b border-border last:border-0">
            <th scope="row" className="py-1 text-left font-normal text-muted-foreground">
              {p.live ? `Hoy (${dmy(p.date)})` : `${capitalize(monthName(p.month))} ${p.month.slice(0, 4)}`}
            </th>
            <td className="num py-1 text-right text-foreground">{p.net_worth === null ? <span className="text-muted-foreground">Sin dato</span> : fmt.money(p.net_worth)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
