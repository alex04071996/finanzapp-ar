import type { AccountType } from '@finanzapp/contracts';

// Chip de tipo de cuenta (texto siempre; sin color de estado).
export function TypeChip({ type }: { type: AccountType }) {
  return (
    <span className="rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted-foreground">
      {type === 'investment' ? 'Ahorro con rendimiento' : 'Efectivo'}
    </span>
  );
}
