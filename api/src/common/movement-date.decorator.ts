import { registerDecorator, ValidationOptions } from 'class-validator';

// L-3 (Fase 13-2) — rango razonable para la fecha de un MOVIMIENTO real (débito, crédito,
// traspasos, pagos, devoluciones, aportaciones con fecha real de movimiento): entre 2000-01-01
// y hoy + 5 años. NO se aplica a calendarios de préstamos (tablas de amortización, futuras por
// diseño), metas (sin fecha límite obligatoria), vencimientos (inversiones a plazo, contratos de
// renta) ni plantillas recurrentes (que generan fechas futuras por definición) — esos siguen con
// su propio `@Matches(DATE, ...)` sin tocar. Comparación como texto (YYYY-MM-DD, zero-padded):
// el orden lexicográfico ya es el cronológico, igual que ya hace loans.service.ts.
export const MOVEMENT_DATE_MIN = '2000-01-01';

function movementDateMax(): string {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() + 5);
  return d.toISOString().slice(0, 10);
}

const FORMAT = /^\d{4}-\d{2}-\d{2}$/;

export function IsMovementDate(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      name: 'isMovementDate',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return typeof value === 'string' && FORMAT.test(value) && value >= MOVEMENT_DATE_MIN && value <= movementDateMax();
        },
        defaultMessage(): string {
          return `debe ser una fecha YYYY-MM-DD entre ${MOVEMENT_DATE_MIN} y ${movementDateMax()}`;
        },
      },
    });
  };
}
