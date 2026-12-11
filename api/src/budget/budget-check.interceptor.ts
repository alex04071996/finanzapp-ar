import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { mergeMap, type Observable } from 'rxjs';
import type { AuthUser } from '../auth/strategies/jwt.strategy';
import { BudgetService } from './budget.service';

// Fase 8a-2 — tras una mutación EXITOSA que mueve gasto (compra, gasto de
// débito, categorizar, conciliación, confirmar recurrente) evalúa los umbrales
// del presupuesto del mes en curso. Nunca cambia la respuesta ni la falla.
@Injectable()
export class BudgetCheckInterceptor implements NestInterceptor {
  constructor(private readonly budget: BudgetService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    return next.handle().pipe(
      mergeMap(async (body) => {
        if (user?.id) await this.budget.evaluateSafe(user.id);
        return body;
      }),
    );
  }
}
