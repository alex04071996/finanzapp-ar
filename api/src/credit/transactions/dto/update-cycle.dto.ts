import { IsUUID } from 'class-validator';

// Reasignación de una transacción near-cutoff a otro ciclo de la misma tarjeta.
export class UpdateCycleDto {
  @IsUUID()
  cycle_id!: string;
}
