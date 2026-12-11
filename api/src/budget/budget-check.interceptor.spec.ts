import { lastValueFrom, of, throwError } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { BudgetCheckInterceptor } from './budget-check.interceptor';
import type { BudgetService } from './budget.service';

// Fase 8a-2 — tras una mutación exitosa evalúa los umbrales del usuario; la
// respuesta no cambia y un error del handler no dispara la evaluación.
describe('BudgetCheckInterceptor', () => {
  const ctx = (user?: { id: string }) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as unknown as ExecutionContext;
  const handler = (v: unknown): CallHandler => ({ handle: () => of(v) });

  it('evalúa después del handler y devuelve la misma respuesta', async () => {
    const order: string[] = [];
    const budget = { evaluateSafe: jest.fn(async () => void order.push('eval')) } as unknown as BudgetService;
    const res = await lastValueFrom(
      new BudgetCheckInterceptor(budget).intercept(ctx({ id: 'u1' }), { handle: () => (order.push('handler'), of({ id: 'tx' })) }),
    );
    expect(res).toEqual({ id: 'tx' });
    expect(order).toEqual(['handler', 'eval']);
    expect(budget.evaluateSafe).toHaveBeenCalledWith('u1');
  });

  it('sin usuario o si el handler falla, no evalúa', async () => {
    const budget = { evaluateSafe: jest.fn() } as unknown as BudgetService;
    await lastValueFrom(new BudgetCheckInterceptor(budget).intercept(ctx(), handler(1)));
    await expect(lastValueFrom(new BudgetCheckInterceptor(budget).intercept(ctx({ id: 'u' }), { handle: () => throwError(() => new Error('400')) }))).rejects.toThrow('400');
    expect(budget.evaluateSafe).not.toHaveBeenCalled();
  });
});
