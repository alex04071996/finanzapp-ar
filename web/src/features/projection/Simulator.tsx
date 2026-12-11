import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CartesianGrid, Legend as RLegend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CircleCheck, TriangleAlert } from 'lucide-react';
import type { CreditSimulationInput, ProjectionResponse, ProjectionSimulationResponse } from '@finanzapp/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { projectionApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import type { Formatters } from '@/lib/format';
import { plansQuery } from '@/lib/queries';
import { Block } from '@/features/resumen/Block';
import { FormActions, FormError, MoneyField, SelectField } from '@/features/movements/forms/fields';
import { axisTick, monthLabel, monthLong, yDomain } from '@/features/stats/charts';
import { useNoTabStops } from '@/features/stats/useNoTabStops';
import { CreditFields, useCreditForm, validateCredit } from '@/features/loans/CreditFields';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-2 — simulador "¿Y si…?": una compra (monto libre o una compra
// planificada) de contado en un mes elegido contra 3–24 meses sin intereses,
// sobre la proyección. Fase 9-2: también a CRÉDITO con intereses (enganche en el
// mes de compra y cuotas de la tabla). Solo simula: GET, no guarda nada.
// ─────────────────────────────────────────────────────────────────────────

const FREE = '__free__';

export function Simulator({ p, fmt }: { p: ProjectionResponse; fmt: Formatters }) {
  const plans = useQuery(plansQuery());
  const purchases = (plans.data?.items ?? []).filter((x) => x.status === 'active' && x.kind === 'purchase');
  const [planId, setPlanId] = useState(FREE);
  const [amount, setAmount] = useState('');
  const [month, setMonth] = useState(p.months[0]?.month ?? '');
  const [errors, setErrors] = useState<{ amount?: string; down?: string; rate?: string; term?: string }>({});
  const [withCredit, setWithCredit] = useState(false);
  const [credit, setCredit] = useCreditForm('auto');
  const [params, setParams] = useState<{ amount?: number; plan_id?: string; month: string; credit?: CreditSimulationInput } | null>(null);
  const sim = useQuery({
    queryKey: ['projection', 'simulate', p.horizon, params],
    enabled: params !== null,
    retry: false,
    queryFn: () => projectionApi.simulate({ horizon: p.horizon, ...params! }),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const raw = amount.replace(/,/g, '').trim();
    const errs: typeof errors = {};
    if (planId === FREE && (!/^\d{1,10}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0)) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    if (planId !== FREE && raw && !/^\d{1,10}(\.\d{1,2})?$/.test(raw)) errs.amount = 'Monto con máximo 2 decimales';
    let creditInput: CreditSimulationInput | undefined;
    if (withCredit) {
      const price = raw ? Number(raw) : (purchases.find((x) => x.id === planId) ? Number(purchases.find((x) => x.id === planId)!.target_amount) : null);
      const c = validateCredit(credit, price);
      Object.assign(errs, c.errors);
      creditInput = c.input ?? undefined;
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setParams({ month, ...(planId !== FREE ? { plan_id: planId } : {}), ...(raw ? { amount: Number(raw) } : {}), ...(creditInput ? { credit: creditInput } : {}) });
  }

  return (
    <Block title="¿Y si…? Simular una compra">
      <p className="text-sm text-muted-foreground">Compara pagar de contado contra meses sin intereses sobre tu proyección. Solo simula: no guarda nada.</p>
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            label="Compra"
            value={planId}
            onChange={(v) => {
              setPlanId(v);
              const plan = purchases.find((x) => x.id === v);
              setAmount(plan ? String(Number(plan.target_amount)) : '');
            }}
            options={[{ value: FREE, label: 'Monto libre' }, ...purchases.map((x) => ({ value: x.id, label: `${x.name} (meta de compra)` }))]}
            placeholder="Elige"
          />
          <SelectField label="Mes de la compra" value={month} onChange={setMonth} options={p.months.map((m) => ({ value: m.month, label: monthLong(m.month) }))} placeholder="Mes" />
        </div>
        <MoneyField
          label="Precio de contado"
          value={amount}
          onChange={setAmount}
          error={errors.amount}
          hint={planId !== FREE ? 'Lo apartado para esta meta se libera al comprar (vuelve a tu disponible).' : undefined}
        />
        <div className="flex items-start gap-2">
          <Checkbox id="sim-credit" checked={withCredit} onCheckedChange={(c) => setWithCredit(c === true)} />
          <Label htmlFor="sim-credit" className="grid gap-1 leading-snug font-normal">
            <span className="font-medium">Comparar también a crédito con intereses</span>
            <span className="text-[0.8125rem] text-muted-foreground">Enganche en el mes de la compra y cuotas de la tabla en su mes.</span>
          </Label>
        </div>
        {withCredit && <CreditFields value={credit} onChange={setCredit} errors={errors} idPrefix="sim" />}
        <FormError message={sim.isError ? errorMessage(sim.error) : null} />
        <FormActions busy={sim.isFetching} submitLabel="Simular" />
      </form>
      {sim.data && <SimulationResult r={sim.data} fmt={fmt} />}
    </Block>
  );
}

function SimulationResult({ r, fmt }: { r: ProjectionSimulationResponse; fmt: Formatters }) {
  const baseMin = Math.min(...r.base_balances.map(Number));
  const [shown, setShown] = useState<string>('1');
  const c = r.credit ?? null;
  return (
    <section aria-label="Resultado de la simulación" className="grid gap-2">
      <OverlayChart r={r} fmt={fmt} shown={shown} onPick={setShown} />
      <p className="text-sm">
        {fmt.money(r.amount)} en {monthLong(r.month)}
        {r.plan ? ` · ${r.plan.name} (se liberan ${fmt.money(r.plan.released)} apartados)` : ''}. Sin la compra, tu saldo mínimo sería {fmt.money(baseMin)}.
      </p>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-[0.8125rem] text-muted-foreground">
            <th className="py-1.5 font-medium">Forma de pago</th>
            <th className="py-1.5 text-right font-medium">Pago mensual</th>
            <th className="py-1.5 text-right font-medium">Saldo mínimo</th>
            <th className="py-1.5 pl-3 font-medium">Colchón</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {r.options.map((o) => (
            <tr key={o.installments}>
              <td className="py-1.5">
                {o.installments === 1 ? 'Contado' : `${o.installments} meses sin intereses`}
                {o.beyond_horizon > 0 && <span className="block text-xs text-muted-foreground">{o.beyond_horizon} cuota(s) después del horizonte</span>}
              </td>
              <td className="num py-1.5 pl-3 text-right whitespace-nowrap">{fmt.money(o.monthly)}</td>
              <td className={`num py-1.5 pl-3 text-right whitespace-nowrap ${Number(o.min_balance) < 0 ? 'text-negative' : ''}`}>
                {fmt.money(o.min_balance)}
                <span className="block text-xs text-muted-foreground">{monthLong(o.min_month)}</span>
              </td>
              <td className="py-1.5 pl-3">
                {o.below_cushion_months.length ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
                    <TriangleAlert className="size-3" aria-hidden="true" /> {o.below_cushion_months.length} mes(es) bajo colchón
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-positive">
                    <CircleCheck className="size-3" aria-hidden="true" /> Sin meses bajo colchón
                  </span>
                )}
              </td>
            </tr>
          ))}
          {c && (
            <tr>
              <td className="py-1.5">
                Crédito: {c.payments} pagos
                <span className="block text-xs text-muted-foreground">
                  Enganche {fmt.money(c.down_payment)} · total {fmt.money(c.total_paid)} (intereses {fmt.money(c.total_interest)}, IVA {fmt.money(c.total_vat)})
                  {c.beyond_horizon > 0 ? ` · ${c.beyond_horizon} cuota(s) después del horizonte` : ''}
                </span>
              </td>
              <td className="num py-1.5 pl-3 text-right whitespace-nowrap">{fmt.money(c.payment)}</td>
              <td className={`num py-1.5 pl-3 text-right whitespace-nowrap ${Number(c.min_balance) < 0 ? 'text-negative' : ''}`}>
                {fmt.money(c.min_balance)}
                <span className="block text-xs text-muted-foreground">{monthLong(c.min_month)}</span>
              </td>
              <td className="py-1.5 pl-3">
                {c.below_cushion_months.length ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-warning">
                    <TriangleAlert className="size-3" aria-hidden="true" /> {c.below_cushion_months.length} mes(es) bajo colchón
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs text-positive">
                    <CircleCheck className="size-3" aria-hidden="true" /> Sin meses bajo colchón
                  </span>
                )}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  );
}

// Saldo proyectado sin la compra contra la forma de pago elegida (superpuestos).
function OverlayChart({ r, fmt, shown, onPick }: { r: ProjectionSimulationResponse; fmt: Formatters; shown: string; onPick: (k: string) => void }) {
  const ref = useNoTabStops<HTMLDivElement>();
  const optLabel = (n: number) => (n === 1 ? 'Contado' : `${n} meses sin intereses`);
  const choices = [
    ...r.options.map((o) => ({ key: String(o.installments), label: optLabel(o.installments), balances: o.balances, min_balance: o.min_balance, min_month: o.min_month })),
    ...(r.credit ? [{ key: 'credit', label: `Crédito (${r.credit.payments} pagos)`, balances: r.credit.balances, min_balance: r.credit.min_balance, min_month: r.credit.min_month }] : []),
  ];
  const opt = choices.find((o) => o.key === shown) ?? choices[0]!;
  const label = opt.label;
  const rows = r.months.map((m, k) => ({ month: m, base: Number(r.base_balances[k]), sim: Number(opt.balances[k]) }));
  const cushion = Number(r.cushion);
  const { ticks, domain } = yDomain([...rows.flatMap((x) => [x.base, x.sim]), cushion]);
  return (
    <figure className="m-0 grid gap-2">
      <label className="flex items-center gap-2 text-sm">
        Superponer:
        <select className="h-9 rounded-md border border-control bg-background px-2" value={opt.key} onChange={(e) => onPick(e.target.value)}>
          {choices.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <div ref={ref} className="h-56" role="img" aria-label={`Saldo proyectado sin la compra y con ${label}; mínimo con ${label}: ${fmt.money(opt.min_balance)} en ${monthLong(opt.min_month)}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 28, bottom: 0, left: 0 }} accessibilityLayer={false}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="month" tickFormatter={monthLabel} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
            <YAxis domain={domain} ticks={ticks} tickFormatter={(v: number) => fmt.compact(v)} tick={axisTick} axisLine={false} tickLine={false} width={56} />
            {cushion > 0 && <ReferenceLine y={cushion} stroke="var(--warning)" strokeDasharray="6 4" />}
            <Tooltip formatter={(v) => fmt.money(Number(v))} labelFormatter={(m) => monthLong(String(m))} />
            <RLegend formatter={(value) => <span className="text-foreground">{value}</span>} />
            <Line dataKey="base" name="Sin la compra" stroke="var(--muted-foreground)" strokeDasharray="4 3" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line dataKey="sim" name={label} stroke="var(--series-1)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
