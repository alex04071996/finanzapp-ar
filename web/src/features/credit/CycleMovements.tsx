import { FilteredMovements } from '@/features/movements/FilteredMovements';

// Compras y pagos de un ciclo (Fase 3c-2): filtrados por cycle_id (compras del
// ciclo + pagos ligados a la tarjeta dentro del periodo). En un ciclo cerrado
// todo queda en solo lectura, por las reglas del servidor.
export function CycleMovements({ cycleId, emptyText }: { cycleId: string; emptyText: string }) {
  return <FilteredMovements filter={{ cycle_id: cycleId }} emptyText={emptyText} loadingLabel="Cargando movimientos del ciclo" />;
}
