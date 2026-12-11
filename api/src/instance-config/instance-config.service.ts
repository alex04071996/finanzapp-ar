import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InstanceConfig } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { getAppTimeZone, isValidTimeZone, setAppTimeZone } from '../common/timezone';
import { validationError } from '../common/rejection';
import { UpdateInstanceConfigDto } from './dto/update-instance-config.dto';
import type { InstanceConfig as InstanceConfigDto, ReauthTimeoutMinutes } from '@finanzapp/contracts';

const CONFIG_ID = 'default';

// Evento emitido cuando cambia la timezone; lo escucha TasksService para
// recargar los cron jobs sin que InstanceConfig dependa del Scheduler (v1.2-B).
export const CONFIG_TIMEZONE_CHANGED = 'config.timezone.changed';

// Config de la instancia cacheada en memoria. get() no toca la BD; update()
// persiste y recarga la caché. La fila única id='default' se garantiza en el
// arranque (resiliente: si falta, se crea con los defaults del schema).
@Injectable()
export class InstanceConfigService implements OnModuleInit {
  private config!: InstanceConfig;

  constructor(
    private readonly prisma: PrismaService,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async onModuleInit(): Promise<void> {
    // upsert en vez de findUnique: una instalación nueva sin el INSERT manual
    // de la migración igual arranca con la config por defecto.
    this.config = await this.prisma.instanceConfig.upsert({
      where: { id: CONFIG_ID },
      update: {},
      create: { id: CONFIG_ID },
    });
    applyTimeZone(this.config.timezone); // Fase 13-1: fechas civiles en la zona de la instancia
  }

  get(): InstanceConfig {
    return this.config;
  }

  // GET /api/config (y sección `config` del paquete de sync, Fase 6-1): config de
  // instancia + preferencias del usuario autenticado.
  async forUser(userId: string): Promise<InstanceConfigDto> {
    const { timezone, currency, locale } = this.config;
    const dbUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordIsDefault: true, reauthTimeoutMinutes: true },
    });
    return {
      timezone,
      currency,
      locale,
      password_is_default: dbUser?.passwordIsDefault ?? false,
      reauth_timeout_minutes: (dbUser?.reauthTimeoutMinutes ?? 30) as ReauthTimeoutMinutes,
    };
  }

  async update(data: UpdateInstanceConfigDto): Promise<InstanceConfig> {
    // Fase 13-1: solo zonas IANA que Intl conoce (las fechas civiles salen de ella).
    if (data.timezone !== undefined && !isValidTimeZone(data.timezone)) throw validationError('timezone no es una zona horaria IANA válida');
    const prevTimezone = this.config.timezone;
    this.config = await this.prisma.instanceConfig.upsert({
      where: { id: CONFIG_ID },
      update: data,
      create: { id: CONFIG_ID, ...data },
    });
    // Si la timezone cambió, avisar al scheduler para que recargue sus jobs.
    if (this.config.timezone !== prevTimezone) {
      applyTimeZone(this.config.timezone);
      this.eventEmitter.emit(CONFIG_TIMEZONE_CHANGED, this.config.timezone);
    }
    return this.config;
  }
}

// Zona inválida guardada (p. ej. a mano): se conserva la anterior y se avisa en el log.
function applyTimeZone(timeZone: string): void {
  try {
    setAppTimeZone(timeZone);
  } catch (e) {
    new Logger('InstanceConfig').error(`[Config] ${(e as Error).message}; se usa ${getAppTimeZone()}`);
  }
}
