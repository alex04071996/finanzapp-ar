import { useState } from 'react';
import type { CreditKind, CreditSimulationInput, LoanFrequency } from '@finanzapp/contracts';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field, MoneyField, SelectField } from '@/features/movements/forms/fields';
import { clean, LOAN_FREQUENCY_LABELS, MONEY, VAT_DEFAULT } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 9-2 — campos del crédito con intereses (simulador de compras planificadas
// y "¿y si…?" de la proyección). El IVA sobre intereses se propone según el tipo
// hasta que el usuario lo cambia. Las cuentas las hace el servidor (motor de la 9-1).
// ─────────────────────────────────────────────────────────────────────────

export const CREDIT_KIND_LABELS: Record<CreditKind, string> = {
  auto: 'Automotriz',
  personal: 'Personal',
  payroll: 'De nómina',
  mortgage: 'Hipotecario',
};

export interface CreditForm {
  kind: CreditKind;
  down: string;
  rate: string;
  term: string;
  frequency: LoanFrequency;
  vat: boolean;
  vatTouched: boolean;
}

export const emptyCredit = (kind: CreditKind = 'auto'): CreditForm => ({ kind, down: '0', rate: '', term: '', frequency: 'monthly', vat: VAT_DEFAULT[kind], vatTouched: false });

/** Valida contra el precio; devuelve la entrada del servidor o los errores por campo. */
export function validateCredit(f: CreditForm, price: number | null): { input: CreditSimulationInput | null; errors: Partial<Record<'down' | 'rate' | 'term', string>> } {
  const errors: Partial<Record<'down' | 'rate' | 'term', string>> = {};
  const down = Number(clean(f.down || '0'));
  if (!MONEY.test(clean(f.down || '0'))) errors.down = 'Enganche de 0 o más con máximo 2 decimales';
  else if (price !== null && down >= price) errors.down = 'El enganche debe ser menor al precio';
  const rate = Number(clean(f.rate));
  if (!/^\d{1,4}(\.\d{1,4})?$/.test(clean(f.rate)) || rate > 1000) errors.rate = 'Tasa anual entre 0 y 1000 %';
  const term = Number(f.term);
  if (!/^\d{1,4}$/.test(f.term.trim()) || term < 1 || term > 1200) errors.term = 'Entre 1 y 1200 pagos';
  if (Object.keys(errors).length) return { input: null, errors };
  return { input: { down_payment: down, annual_rate: rate, term_payments: term, frequency: f.frequency, vat_on_interest: f.vat }, errors };
}

export function CreditFields({ value, onChange, errors, idPrefix }: { value: CreditForm; onChange: (f: CreditForm) => void; errors: Partial<Record<'down' | 'rate' | 'term', string>>; idPrefix: string }) {
  const set = <K extends keyof CreditForm>(k: K, v: CreditForm[K]) => onChange({ ...value, [k]: v });
  return (
    <div className="grid gap-3">
      <div className="grid items-start gap-3 sm:grid-cols-3">
        <SelectField
          label="Tipo de crédito"
          value={value.kind}
          onChange={(v) => {
            const kind = v as CreditKind;
            onChange({ ...value, kind, vat: value.vatTouched ? value.vat : VAT_DEFAULT[kind] });
          }}
          options={(Object.keys(CREDIT_KIND_LABELS) as CreditKind[]).map((k) => ({ value: k, label: CREDIT_KIND_LABELS[k] }))}
          placeholder="Tipo"
        />
        <MoneyField label="Enganche" value={value.down} onChange={(v) => set('down', v)} error={errors.down} />
        <SelectField
          label="Frecuencia"
          value={value.frequency}
          onChange={(v) => set('frequency', v as LoanFrequency)}
          options={(Object.keys(LOAN_FREQUENCY_LABELS) as LoanFrequency[]).map((f) => ({ value: f, label: LOAN_FREQUENCY_LABELS[f] }))}
          placeholder="Frecuencia"
        />
      </div>
      <div className="grid items-start gap-3 sm:grid-cols-2">
        <Field label="Tasa anual (%)" error={errors.rate}>
          {(a) => <Input {...a} className="num h-11 md:h-10" inputMode="decimal" autoComplete="off" placeholder="Ej. 13.5" value={value.rate} onChange={(e) => set('rate', e.target.value)} />}
        </Field>
        <Field label="Número de pagos" error={errors.term}>
          {(a) => <Input {...a} className="num h-11 md:h-10" inputMode="numeric" autoComplete="off" placeholder="Ej. 48" value={value.term} onChange={(e) => set('term', e.target.value)} />}
        </Field>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox id={`${idPrefix}-vat`} checked={value.vat} onCheckedChange={(c) => onChange({ ...value, vat: c === true, vatTouched: true })} />
        <Label htmlFor={`${idPrefix}-vat`} className="grid gap-1 leading-snug font-normal">
          <span className="font-medium">IVA sobre intereses (16 %)</span>
          <span className="text-[0.8125rem] text-muted-foreground">Automotriz, personal y nómina sí; hipotecario no. El primer pago cae el día 15 del mes siguiente a la compra.</span>
        </Label>
      </div>
    </div>
  );
}

export function useCreditForm(kind?: CreditKind) {
  return useState<CreditForm>(() => emptyCredit(kind));
}
