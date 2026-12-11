import type { MovementDto } from '@finanzapp/contracts';
import { Badge } from '@/components/ui/badge';
import { reversalLabel } from './display';

/** Fase 12-1: "Anulada" (la original, que nunca se borra) o "Anulación" (la operación inversa). */
export function ReversalBadge({ m }: { m: MovementDto }) {
  const label = reversalLabel(m);
  if (!label) return null;
  return (
    <Badge variant="outline" className="ml-2 align-middle">
      {label}
    </Badge>
  );
}
