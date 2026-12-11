import type { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from './notifications.service';

// Fase 5: ntfy retirado. send() sigue registrando la alerta (centro de alertas)
// y ya no hace ninguna petición HTTP.
describe('NotificationsService.send sin ntfy', () => {
  it('crea la alerta con sent_at y no llama a fetch', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    const create = jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'n1', ...data }));
    const upsert = jest.fn();
    const db = { scheduledNotification: { create }, notificationKey: { upsert } };
    const svc = new NotificationsService({ ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) } as unknown as PrismaService);
    const r = await svc.send({ userId: 'u1', type: 'monthly_cut_reminder', title: 'Corte', message: 'Hoy' });
    expect(create).toHaveBeenCalledTimes(1);
    expect(upsert).not.toHaveBeenCalled(); // sin referencia no hay clave enviada
    await svc.send({ userId: 'u1', type: 'dividend_due', title: 'D', message: 'x', referenceId: 'k1' });
    expect(upsert).toHaveBeenCalledTimes(1); // Fase 12-1: registra la clave enviada
    expect(r.sentAt).toBeInstanceOf(Date);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
