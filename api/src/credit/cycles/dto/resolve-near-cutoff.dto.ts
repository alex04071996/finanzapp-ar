import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsIn,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import type { NearCutoffAssignment } from '@finanzapp/contracts';
import { valuesOf } from '../../../common/contract-values';

type NearCutoffAction = NearCutoffAssignment['action'];
const NEAR_CUTOFF_ACTIONS = valuesOf<NearCutoffAction>({ keep_previous: true, move_to_current: true });

export class NearCutoffAssignmentDto {
  @IsUUID()
  transaction_id!: string;

  @IsIn(NEAR_CUTOFF_ACTIONS)
  action!: NearCutoffAction;
}

// Confirmación permanente (Fix I) de a qué ciclo pertenecen las compras
// near-cutoff del ciclo cerrado más reciente.
export class ResolveNearCutoffDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => NearCutoffAssignmentDto)
  assignments!: NearCutoffAssignmentDto[];
}
