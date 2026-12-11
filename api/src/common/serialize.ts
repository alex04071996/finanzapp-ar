import { Prisma } from '@prisma/client';

// Helpers de serialización del contrato de cable (Fase 2). Centralizados aquí
// para que todos los serializadores emitan el mismo formato y los tipos de
// retorno cuadren con @finanzapp/contracts.
//
// Sobrecargas: con entrada no-nullable el retorno es `string` (no `string|null`),
// para que el tipo inferido cuadre exacto con el contrato cuando el campo de BD
// es NOT NULL. No es un "arreglo para compilar": refleja la realidad de la fila.

// Dinero: Decimal → string con 2 decimales (nunca float).
export function money(d: Prisma.Decimal): string;
export function money(d: Prisma.Decimal | null): string | null;
export function money(d: Prisma.Decimal | null): string | null {
  return d === null ? null : d.toFixed(2);
}

// Fecha date-only → "YYYY-MM-DD".
export function dateStr(d: Date): string;
export function dateStr(d: Date | null): string | null;
export function dateStr(d: Date | null): string | null {
  return d === null ? null : d.toISOString().slice(0, 10);
}

// Timestamp → ISO 8601 string explícito (antes se devolvía el Date crudo y Nest
// lo convertía al serializar JSON; ahora el tipo de retorno es honesto: string).
export function isoStr(d: Date): string;
export function isoStr(d: Date | null): string | null;
export function isoStr(d: Date | null): string | null {
  return d === null ? null : d.toISOString();
}
