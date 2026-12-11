import { useId, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CreditCard, DebitAccount } from '@finanzapp/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useFormatters } from '@/lib/format';
import { creditCardsQuery, debitAccountsQuery, jobsQuery, propertiesQuery } from '@/lib/queries';

// ─────────────────────────────────────────────────────────────────────────
// Piezas compartidas de los formularios de registro (Fase 3c-1). Cada campo
// asocia su etiqueta (htmlFor) y su error (aria-describedby + aria-invalid);
// los errores se anuncian (role="alert") solo tras intentar guardar.
// ─────────────────────────────────────────────────────────────────────────

export interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  children: (a11y: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}

export function Field({ label, error, hint, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy })}
      {hint && (
        <p id={hintId} className="text-[0.8125rem] text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

// < 768 px: 44 px de alto (objetivo táctil, Fase 3c-4); escritorio 40 px.
const CONTROL = 'h-11 w-full data-[size=default]:h-11 md:h-10 md:data-[size=default]:h-10';

export function MoneyField(props: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  hint?: ReactNode;
  autoFocus?: boolean;
}) {
  return (
    <Field label={props.label ?? 'Monto'} error={props.error} hint={props.hint}>
      {(a) => (
        <Input
          {...a}
          className={`${CONTROL} num`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={props.value}
          autoFocus={props.autoFocus}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function DateField(props: { label?: string; value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <Field label={props.label ?? 'Fecha'} error={props.error}>
      {(a) => (
        <Input {...a} type="date" className={CONTROL} value={props.value} onChange={(e) => props.onChange(e.target.value)} />
      )}
    </Field>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
  maxLength?: number;
  placeholder?: string;
  hint?: ReactNode;
}) {
  return (
    <Field label={props.label} error={props.error} hint={props.hint}>
      {(a) => (
        <Input
          {...a}
          className={CONTROL}
          value={props.value}
          maxLength={props.maxLength}
          placeholder={props.placeholder}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export interface Option {
  value: string;
  label: string;
  detail?: string; // p. ej. saldo, a la derecha
}

// Controlado siempre (value="" = sin selección: Radix muestra el placeholder).
export function SelectField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  placeholder: string;
  error?: string;
  hint?: ReactNode;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <Field label={props.label} error={props.error} hint={props.hint}>
      {(a) => (
        <Select value={props.value} onValueChange={props.onChange} disabled={props.disabled || props.loading}>
          <SelectTrigger {...a} className={CONTROL}>
            <SelectValue placeholder={props.loading ? 'Cargando…' : props.placeholder} />
          </SelectTrigger>
          <SelectContent position="popper">
            {props.options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                <span className="flex w-full items-center justify-between gap-4">
                  <span>{o.label}</span>
                  {o.detail && <span className="num text-muted-foreground">{o.detail}</span>}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}

// Cuentas de débito activas (los formularios no operan con archivadas). Los
// sub-apartados no se eligen: el backend enruta por PF1/tope desde el principal.
export function useAccountOptions(): { options: Option[]; accounts: DebitAccount[]; loading: boolean } {
  const fmt = useFormatters();
  const q = useQuery(debitAccountsQuery(false));
  const accounts = (q.data ?? []).filter((a) => !a.is_sub_account && !a.archived_at);
  return {
    accounts,
    loading: q.isPending,
    options: accounts.map((a) => ({ value: a.id, label: a.name, detail: fmt.money(a.total_balance) })),
  };
}

export function useCardOptions(): { options: Option[]; cards: CreditCard[]; loading: boolean } {
  const q = useQuery(creditCardsQuery(false));
  const cards = (q.data ?? []).filter((c) => !c.archived_at);
  return { cards, loading: q.isPending, options: cards.map((c) => ({ value: c.id, label: c.name })) };
}

// Fase 10a-2: inmueble opcional de un gasto (débito o tarjeta). Solo aparece si hay
// inmuebles activos (o el gasto ya está ligado a uno vendido); "" = sin inmueble.
const NO_PROPERTY = '__none__';
export function PropertyField({ value, onChange, current }: { value: string; onChange: (v: string) => void; current?: { id: string; name: string } | null }) {
  const q = useQuery(propertiesQuery());
  const active = (q.data?.items ?? []).filter((p) => p.status === 'active');
  const options: Option[] = [{ value: NO_PROPERTY, label: 'Sin inmueble' }, ...active.map((p) => ({ value: p.id, label: p.name }))];
  if (current && !active.some((p) => p.id === current.id)) options.push({ value: current.id, label: `${current.name} (vendido)` });
  if (options.length === 1) return null;
  return (
    <SelectField
      label="Inmueble (opcional)"
      value={value || NO_PROPERTY}
      onChange={(v) => onChange(v === NO_PROPERTY ? '' : v)}
      options={options}
      placeholder="Sin inmueble"
      hint="El gasto conserva su categoría y cuenta en la rentabilidad del inmueble."
    />
  );
}

/** Cuerpo del inmueble: alta → solo si se eligió; edición → solo si cambió (null = desligar). */
export function propertyBody(value: string, original?: string | null): { property_id?: string | null } {
  if (original === undefined) return value ? { property_id: value } : {};
  return (value || null) === (original ?? null) ? {} : { property_id: value || null };
}

// Fase 11-1: trabajo opcional de un gasto (débito o tarjeta) = costo ligado. Solo aparece
// si hay trabajos (abiertos o cobrados; o el gasto ya está ligado a uno cancelado); "" = ninguno.
// Fase 11-2: también ventas ("Trabajo o venta"); las ventas de artículo se marcan.
export const NO_JOB = '__none__';
export function useJobOptions(current?: { id: string; name: string } | null): { options: Option[]; loading: boolean } {
  const q = useQuery(jobsQuery());
  const usable = (q.data?.items ?? []).filter((j) => j.status !== 'cancelled');
  const options: Option[] = [
    { value: NO_JOB, label: 'Ninguno' },
    ...usable.map((j) => ({ value: j.id, label: [j.kind === 'item' ? `Venta: ${j.description}` : j.description, j.client?.name].filter(Boolean).join(' · ') })),
  ];
  if (current && !usable.some((j) => j.id === current.id)) options.push({ value: current.id, label: `${current.name} (cancelado)` });
  return { options, loading: q.isPending };
}

export function JobField({ value, onChange, current }: { value: string; onChange: (v: string) => void; current?: { id: string; name: string } | null }) {
  const { options } = useJobOptions(current);
  if (options.length === 1) return null;
  return (
    <SelectField
      label="Trabajo o venta (opcional)"
      value={value || NO_JOB}
      onChange={(v) => onChange(v === NO_JOB ? '' : v)}
      options={options}
      placeholder="Ninguno"
      hint="Cuenta como costo (resta de su ganancia neta); el gasto conserva su categoría y no se duplica."
    />
  );
}

/** Cuerpo del trabajo: alta → solo si se eligió; edición → solo si cambió (null = desligar). */
export function jobBody(value: string, original?: string | null): { job_id?: string | null } {
  if (original === undefined) return value ? { job_id: value } : {};
  return (value || null) === (original ?? null) ? {} : { job_id: value || null };
}

// Error de servidor (o "operación cancelada" de la confirmación de contraseña):
// se anuncia y el formulario conserva lo escrito.
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {message}
    </p>
  );
}

export function FormActions(props: { busy: boolean; submitLabel: string; onCancel?: () => void }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 pt-1">
      {props.onCancel && (
        <Button type="button" variant="outline" size="lg" className="h-11 md:h-10" onClick={props.onCancel} disabled={props.busy}>
          Cancelar
        </Button>
      )}
      {/* Sin `disabled` mientras guarda (el foco se perdería); un doble envío se ignora. */}
      <Button
        type="submit"
        size="lg"
        className="h-11 min-w-32 md:h-10 aria-disabled:cursor-progress aria-disabled:opacity-70"
        aria-disabled={props.busy || undefined}
        aria-busy={props.busy || undefined}
        onClick={(e) => {
          if (props.busy) e.preventDefault();
        }}
      >
        {props.busy ? 'Guardando…' : props.submitLabel}
      </Button>
    </div>
  );
}
