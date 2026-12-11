import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MovementDto, Plan, PlanKind } from '@finanzapp/contracts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { movementsApi, plansApi } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/api/errors';
import { dmy, useToday } from '@/lib/dates';
import { useFormatters } from '@/lib/format';
import { afterOperation } from '@/lib/queries';
import { Segmented } from '@/features/debit/AccountDialogs';
import { DateField, Field, FormActions, FormError, MoneyField, TextField } from '@/features/movements/forms/fields';
import { KIND_LABELS } from './logic';

// ─────────────────────────────────────────────────────────────────────────
// Fase 8b-1 — diálogos de metas: crear/editar, aportar/retirar y cerrar una
// compra vinculándola a un movimiento real. Todo es virtual: nada mueve dinero.
// ─────────────────────────────────────────────────────────────────────────

const MONEY = /^\d{1,10}(\.\d{1,2})?$/;
const clean = (s: string) => s.replace(/,/g, '').trim();

function useOp<T>(fn: (v: T) => Promise<unknown>, onDone: (m: string) => void, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await afterOperation(qc);
      onDone(message);
    },
  });
}

// ── Crear / editar ──
export function PlanFormDialog({ open, onOpenChange, plan, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; plan?: Plan; onSaved: (m: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{plan ? `Editar: ${plan.name}` : 'Nueva meta'}</DialogTitle>
          <DialogDescription>El dinero no se mueve: lo que apartes es un registro para saber cuánto llevas.</DialogDescription>
        </DialogHeader>
        {open && <PlanForm plan={plan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function PlanForm({ plan, onCancel, onDone }: { plan?: Plan; onCancel: () => void; onDone: (m: string) => void }) {
  const [kind, setKind] = useState<PlanKind>(plan?.kind ?? 'saving');
  const [name, setName] = useState(plan?.name ?? '');
  const [amount, setAmount] = useState(plan ? String(Number(plan.target_amount)) : '');
  const [date, setDate] = useState(plan?.target_date ?? '');
  const [note, setNote] = useState(plan?.note ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(
    (body: { name: string; target_amount: number; target_date: string | null; note: string | null }) =>
      plan ? plansApi.update(plan.id, body) : plansApi.create({ ...body, kind }),
    onDone,
    plan ? 'Meta actualizada' : 'Meta creada',
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Escribe un nombre';
    if (!MONEY.test(clean(amount)) || Number(clean(amount)) <= 0) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) errs.date = 'Fecha inválida';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({ name: name.trim(), target_amount: Number(clean(amount)), target_date: date || null, note: note.trim() || null });
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {!plan && (
        <Segmented<PlanKind>
          legend="Tipo"
          name="plan-kind"
          value={kind}
          onChange={setKind}
          options={(Object.keys(KIND_LABELS) as PlanKind[]).map((k) => ({ value: k, label: KIND_LABELS[k] }))}
        />
      )}
      <TextField label="Nombre" value={name} onChange={setName} error={errors.name} maxLength={120} placeholder={kind === 'purchase' ? 'Ej. Pantalla, refrigerador' : 'Ej. Viaje, fondo de emergencia'} />
      <div className="grid gap-4 sm:grid-cols-2">
        <MoneyField label={kind === 'purchase' ? 'Precio (contado)' : 'Monto objetivo'} value={amount} onChange={setAmount} error={errors.amount} />
        <DateField label="Fecha deseada (opcional)" value={date} onChange={setDate} error={errors.date} />
      </div>
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={500} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={plan ? 'Guardar cambios' : 'Crear meta'} onCancel={onCancel} />
    </form>
  );
}

// ── Aportar / retirar ──
export function ContributionDialog({
  plan,
  mode,
  onOpenChange,
  onSaved,
}: {
  plan: Plan | null;
  mode: 'add' | 'withdraw';
  onOpenChange: (o: boolean) => void;
  onSaved: (m: string) => void;
}) {
  return (
    <Dialog open={plan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{mode === 'add' ? 'Aportar' : 'Retirar'}: {plan?.name}</DialogTitle>
          <DialogDescription>
            {mode === 'add' ? 'Registra lo que apartaste para esta meta.' : 'Registra lo que tomaste de lo apartado.'} No mueve dinero entre cuentas.
          </DialogDescription>
        </DialogHeader>
        {plan && <ContributionForm plan={plan} mode={mode} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

function ContributionForm({ plan, mode, onCancel, onDone }: { plan: Plan; mode: 'add' | 'withdraw'; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const [amount, setAmount] = useState(mode === 'add' && plan.suggestion.monthly ? String(Number(plan.suggestion.monthly)) : '');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useOp(
    (body: { amount: number; date: string; note: string | null }) => plansApi.contribute(plan.id, body),
    onDone,
    mode === 'add' ? `Aportación registrada: ${plan.name}` : `Retiro registrado: ${plan.name}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    const v = Number(clean(amount));
    if (!MONEY.test(clean(amount)) || v <= 0) errs.amount = 'Monto mayor a 0 con máximo 2 decimales';
    else if (mode === 'withdraw' && v > Number(plan.saved)) errs.amount = `No puede superar lo apartado (${fmt.money(plan.saved)})`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) errs.date = 'Fecha de hoy o anterior';
    setErrors(errs);
    if (Object.keys(errs).length || save.isPending) return;
    save.mutate({ amount: mode === 'add' ? v : -v, date, note: note.trim() || null });
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <MoneyField
        value={amount}
        onChange={setAmount}
        error={errors.amount}
        autoFocus
        hint={mode === 'add' ? `Apartado: ${fmt.money(plan.saved)} de ${fmt.money(plan.target_amount)}` : `Disponible para retirar: ${fmt.money(plan.saved)}`}
      />
      <DateField label="Fecha" value={date} onChange={setDate} error={errors.date} />
      <TextField label="Nota (opcional)" value={note} onChange={setNote} maxLength={255} />
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={mode === 'add' ? 'Registrar aportación' : 'Registrar retiro'} onCancel={onCancel} />
    </form>
  );
}

// ── Cumplir / cerrar compra ──
export function CompletePlanDialog({ plan, onOpenChange, onSaved }: { plan: Plan | null; onOpenChange: (o: boolean) => void; onSaved: (m: string) => void }) {
  return (
    <Dialog open={plan !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{plan?.kind === 'purchase' ? `Cerrar compra: ${plan?.name}` : `Marcar cumplida: ${plan?.name}`}</DialogTitle>
          <DialogDescription>
            Se libera lo apartado ({plan ? plan.saved : ''}) y sus aportaciones recurrentes se pausan.
            {plan?.kind === 'purchase' ? ' Vincúlala al gasto o compra real para tener el registro.' : ''}
          </DialogDescription>
        </DialogHeader>
        {plan && <CompleteForm plan={plan} onCancel={() => onOpenChange(false)} onDone={(m) => (onOpenChange(false), onSaved(m))} />}
      </DialogContent>
    </Dialog>
  );
}

const NONE = '';
/** YYYY-MM-DD menos n días (fechas civiles, en UTC). */
const minusDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
function CompleteForm({ plan, onCancel, onDone }: { plan: Plan; onCancel: () => void; onDone: (m: string) => void }) {
  const fmt = useFormatters();
  const today = useToday();
  const [picked, setPicked] = useState<string>(NONE);
  const [q, setQ] = useState('');
  const recent = useQuery({
    queryKey: ['movements', 'plan-link', q],
    enabled: plan.kind === 'purchase',
    queryFn: () => movementsApi.list({ kind: ['expense'], from: minusDays(today, 90), to: today, q: q.trim() || undefined, limit: 30 }),
  });
  const items: MovementDto[] = (recent.data?.items ?? []).filter((m) => m.kind === 'expense');
  const save = useOp(
    (movement: { source: 'credit' | 'debit'; id: string } | null) => plansApi.complete(plan.id, { movement }),
    onDone,
    plan.kind === 'purchase' ? `Compra cerrada: ${plan.name}` : `Meta cumplida: ${plan.name}`,
  );
  function submit(e: FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    const m = items.find((i) => `${i.source}:${i.id}` === picked);
    save.mutate(m ? { source: m.source, id: m.id } : null);
  }
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {plan.kind === 'purchase' && (
        <>
          <TextField label="Buscar el movimiento (últimos 90 días)" value={q} onChange={setQ} placeholder="Descripción" />
          <Field label="Movimiento de la compra">
            {(a) => (
              <div {...a} role="radiogroup" className="grid max-h-64 gap-1 overflow-y-auto rounded-lg border border-border p-1">
                <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                  <input type="radio" name="plan-movement" value={NONE} checked={picked === NONE} onChange={() => setPicked(NONE)} />
                  Sin vincular
                </label>
                {items.map((m) => (
                  <label key={`${m.source}:${m.id}`} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-muted">
                    <input type="radio" name="plan-movement" value={`${m.source}:${m.id}`} checked={picked === `${m.source}:${m.id}`} onChange={() => setPicked(`${m.source}:${m.id}`)} />
                    <span className="flex-1 truncate">
                      <span className="num text-muted-foreground">{dmy(m.date)}</span> · {m.description} · {m.account.name}
                    </span>
                    <span className="num">{fmt.money(m.amount)}</span>
                  </label>
                ))}
                {recent.isPending && <p className="px-2 py-1 text-sm text-muted-foreground">Cargando…</p>}
              </div>
            )}
          </Field>
        </>
      )}
      <FormError message={save.isError ? errorMessage(save.error) : null} />
      <FormActions busy={save.isPending} submitLabel={plan.kind === 'purchase' ? 'Cerrar compra' : 'Marcar cumplida'} onCancel={onCancel} />
    </form>
  );
}
