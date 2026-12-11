import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { CreditSimulationRequest, CreditSimulationResponse } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { loansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy } from '@/lib/dates';
import type { Formatters } from '@/lib/format';
import { MoneyField } from '@/features/movements/forms/fields';
import { CreditFields, useCreditForm, validateCredit } from './CreditFields';
import { clean, MONEY } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — "Crédito con intereses" junto a contado y meses sin intereses (compras
// planificadas). POST /loans/simulate: no guarda nada.
// ─────────────────────────────────────────────────────────────────────────

export function CreditSimulator({ price: initialPrice, fmt }: { price: string; fmt: Formatters }) {
  const [price, setPrice] = useState(String(Number(initialPrice)));
  const [credit, setCredit] = useCreditForm('auto');
  const [errors, setErrors] = useState<{ price?: string; down?: string; rate?: string; term?: string }>({});
  const sim = useMutation({ mutationFn: (b: CreditSimulationRequest) => loansApi.simulateCredit(b) });

  function submit(e: FormEvent) {
    e.preventDefault();
    const raw = clean(price);
    const errs: typeof errors = {};
    if (!MONEY.test(raw) || Number(raw) <= 0) errs.price = 'Precio mayor a 0 con máximo 2 decimales';
    const c = validateCredit(credit, errs.price ? null : Number(raw));
    Object.assign(errs, c.errors);
    setErrors(errs);
    if (Object.keys(errs).length || !c.input || sim.isPending) return;
    sim.mutate({ price: Number(raw), ...c.input });
  }

  return (
    <section aria-label="Crédito con intereses" className="grid gap-3">
      <h3 className="text-sm font-semibold">Crédito con intereses</h3>
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <MoneyField label="Precio" value={price} onChange={setPrice} error={errors.price} />
        <CreditFields value={credit} onChange={setCredit} errors={errors} idPrefix="plan-credit" />
        <div className="flex justify-end">
          <Button type="submit" size="sm" className="aria-disabled:opacity-70" aria-disabled={sim.isPending || undefined}>
            {sim.isPending ? 'Calculando…' : 'Simular crédito'}
          </Button>
        </div>
      </form>
      {sim.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(sim.error)}
        </p>
      )}
      {sim.data && <CreditResult r={sim.data} fmt={fmt} />}
    </section>
  );
}

export function CreditResult({ r, fmt }: { r: CreditSimulationResponse; fmt: Formatters }) {
  return (
    <div aria-live="polite" className="grid gap-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted-foreground">Enganche</dt>
        <dd className="num text-right">{fmt.money(r.down_payment)}</dd>
        <dt className="text-muted-foreground">Financiado</dt>
        <dd className="num text-right">{fmt.money(r.financed)}</dd>
        <dt className="text-muted-foreground">Cuota</dt>
        <dd className="num text-right font-semibold">
          {fmt.money(r.payment)} × {r.payments}
        </dd>
        <dt className="text-muted-foreground">Intereses</dt>
        <dd className="num text-right">{fmt.money(r.total_interest)}</dd>
        <dt className="text-muted-foreground">IVA</dt>
        <dd className="num text-right">{fmt.money(r.total_vat)}</dd>
        <dt className="text-muted-foreground">Total pagado</dt>
        <dd className="num text-right font-semibold">{fmt.money(r.total_paid)}</dd>
        <dt className="text-muted-foreground">Cuesta de más</dt>
        <dd className="num text-right font-semibold text-negative">{fmt.money(r.extra_cost)}</dd>
      </dl>
      <p className="num text-[0.8125rem] text-muted-foreground">
        Pagos del {dmy(r.first_due)} al {dmy(r.last_due)}
        {r.last_payment !== r.payment ? ` · el último es de ${fmt.money(r.last_payment)} (redondeo)` : ''}. Contra contado ({fmt.money(r.price)}) y meses sin
        intereses (total igual al contado).
      </p>
    </div>
  );
}
