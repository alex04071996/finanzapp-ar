import { Injectable, NotFoundException } from '@nestjs/common';
import {
  CreditCard,
  CreditCycle,
  DebitAccount,
  InvestmentConfig,
  NotificationType,
  ScheduledNotification,
} from '@prisma/client';
import type { Notification as NotificationDto } from '@finanzapp/contracts';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isoStr } from '../common/serialize';

// Fase 12-1 — historial: se conservan las 30 leídas más recientes por usuario; las más antiguas se
// borran (las alertas son avisos derivados, no historia financiera). Las no leídas nunca se borran.
export const READ_HISTORY_KEEP = 30;

// Serializa sin exponer user_id (GET /notifications y paquete de sync, Fase 6-3).
export function serializeNotification(n: ScheduledNotification): NotificationDto {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    message: n.message,
    scheduled_for: isoStr(n.scheduledFor),
    sent_at: isoStr(n.sentAt),
    read_at: isoStr(n.readAt),
    reference_id: n.referenceId,
    reference_type: n.referenceType,
    created_at: isoStr(n.createdAt),
  };
}

export interface SendPayload {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  referenceId?: string;
  referenceType?: string;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  // MÉTODO A — registro central de alertas (centro de alertas de la web y el APK).
  // Fase 5: ntfy RETIRADO; los avisos al teléfono son notificaciones LOCALES que
  // el APK programa con GET /notifications/schedule. sent_at = momento en que la
  // alerta quedó disponible en el centro de alertas.
  // Fase 12-1: con referencia, también registra la clave enviada (notification_keys): las
  // comprobaciones de "ya se avisó" la consultan a ella, no a la alerta (que se puede borrar).
  async send(payload: SendPayload): Promise<ScheduledNotification> {
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const n = await tx.scheduledNotification.create({
        data: {
          userId: payload.userId,
          type: payload.type,
          title: payload.title,
          message: payload.message,
          referenceId: payload.referenceId ?? null,
          referenceType: payload.referenceType ?? null,
          scheduledFor: now,
          sentAt: now,
        },
      });
      if (payload.referenceId) {
        await tx.notificationKey.upsert({
          where: { userId_type_referenceId: { userId: payload.userId, type: payload.type, referenceId: payload.referenceId } },
          create: { userId: payload.userId, type: payload.type, referenceId: payload.referenceId, lastSentAt: now },
          update: { lastSentAt: now },
        });
      }
      return n;
    });
  }

  // Fase 12-1 — historial: las leídas, de la más reciente a la más antigua.
  getHistory(userId: string): Promise<ScheduledNotification[]> {
    return this.prisma.scheduledNotification.findMany({
      where: { userId, readAt: { not: null } },
      orderBy: [{ readAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: READ_HISTORY_KEEP,
    });
  }

  /** Borra las leídas que pasan de las 30 más recientes (de un usuario o de todos). Devuelve cuántas. */
  async pruneHistory(userId?: string, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<number> {
    return db.$executeRaw`
      DELETE FROM scheduled_notifications n
       USING (
         SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY read_at DESC, created_at DESC, id DESC) AS rn
           FROM scheduled_notifications
          WHERE read_at IS NOT NULL ${userId ? Prisma.sql`AND user_id = ${userId}` : Prisma.empty}
       ) x
       WHERE n.id = x.id AND x.rn > ${READ_HISTORY_KEEP}`;
  }

  /** Leer NO resuelve: solo cambia read_at (el pendiente sigue en su lista hasta confirmarlo u omitirlo). */
  async markReadByReference(userId: string, type: NotificationType, referenceId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.scheduledNotification.updateMany({ where: { userId, type, referenceId, readAt: null }, data: { readAt: new Date() } });
      await this.pruneHistory(userId, tx);
      return r.count;
    });
  }

  // MÉTODO B
  getUnread(userId: string): Promise<ScheduledNotification[]> {
    return this.prisma.scheduledNotification.findMany({
      where: { userId, readAt: null },
      orderBy: { scheduledFor: 'desc' },
      take: 50,
    });
  }

  // MÉTODO C
  async markRead(notificationId: string, userId: string): Promise<ScheduledNotification> {
    const notif = await this.prisma.scheduledNotification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notif) {
      throw new NotFoundException('Notificación no encontrada');
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.scheduledNotification.update({
        where: { id: notificationId },
        data: { readAt: notif.readAt ?? new Date() },
      });
      await this.pruneHistory(userId, tx);
      return updated;
    });
  }

  // MÉTODO D
  async markAllRead(userId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.scheduledNotification.updateMany({
        where: { userId, readAt: null },
        data: { readAt: new Date() },
      });
      await this.pruneHistory(userId, tx);
      return result.count;
    });
  }

  // ════════════════ MÉTODO E — helpers de contenido ════════════════

  sendCreditPaymentReminder(
    userId: string,
    card: CreditCard,
    daysUntilPayment: number,
    deudaAnterior: string,
  ) {
    return this.send({
      userId,
      type: NotificationType.credit_payment_reminder,
      title: `Pago pendiente — ${card.name}`,
      message: `Tienes $${deudaAnterior} del ciclo anterior pendientes de pago. Fecha límite en ${daysUntilPayment} día(s).`,
      referenceId: card.id,
      referenceType: 'credit_card',
    });
  }

  sendCutOffProximityCheck(
    userId: string,
    card: CreditCard,
    transactions: unknown[],
  ) {
    return this.send({
      userId,
      type: NotificationType.cut_off_proximity_check,
      title: `Compras cerca del corte — ${card.name}`,
      message: `Tienes ${transactions.length} compra(s) registrada(s) cerca del día de corte. Verifica a qué ciclo pertenecen.`,
      referenceId: card.id,
      referenceType: 'credit_card',
    });
  }

  sendMonthlyReminder(userId: string) {
    return this.send({
      userId,
      type: NotificationType.monthly_cut_reminder,
      title: 'Corte mensual disponible',
      message:
        'Es momento de registrar tus saldos reales y cerrar el periodo mensual de débito.',
    });
  }

  sendSubAccountCreated(
    userId: string,
    parentAccount: DebitAccount & { investmentConfig: InvestmentConfig | null },
  ) {
    const cap = parentAccount.investmentConfig?.capAmount?.toFixed(2) ?? '—';
    return this.send({
      userId,
      type: NotificationType.sub_account_created,
      title: `Sub-apartado creado — ${parentAccount.name}`,
      message: `Tu inversión superó el tope de $${cap}. Se creó "${parentAccount.name} — Excedente". Configura su tasa de rendimiento en la app.`,
      referenceId: parentAccount.id,
      referenceType: 'debit_account',
    });
  }

  sendPostPaymentReconciliation(
    userId: string,
    card: CreditCard,
    cycle: CreditCycle,
  ) {
    return this.send({
      userId,
      type: NotificationType.post_payment_reconciliation,
      title: `Confirma tu saldo — ${card.name}`,
      message: `El periodo de pago terminó con diferencia en tu tarjeta ${card.name}. ¿El saldo pendiente coincide con lo que muestra tu banco?`,
      referenceId: cycle.id,
      referenceType: 'credit_cycle',
    });
  }

  // Fase 13-2 (M-1): primer inicio de sesión desde un device_id nuevo.
  sendNewDeviceLogin(userId: string, sessionId: string, deviceType: string) {
    return this.send({
      userId,
      type: NotificationType.new_device_login,
      title: 'Nuevo dispositivo inició sesión',
      message: `Se inició sesión desde un dispositivo (${deviceType}) que no habíamos visto antes. Si no fuiste tú, revisa tus sesiones activas en Ajustes y cambia tu contraseña.`,
      referenceId: sessionId,
      referenceType: 'session',
    });
  }
}
