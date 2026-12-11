import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { HealthService } from './health.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { InstanceConfigService } from './instance-config.service';
import { UpdateInstanceConfigDto } from './dto/update-instance-config.dto';
import { appEnvironment } from '../common/app-env';
import type {
  HealthResponse,
  InstanceConfig as InstanceConfigDto,
  ReauthTimeoutMinutes,
} from '@finanzapp/contracts';

// Versión del backend: la inyecta el BUILD de la imagen (ARG/ENV APP_VERSION en
// api/Dockerfile, que el script de despliegue rellena con el tag sin la 'v'). Sin
// definir (dev, compose de desarrollo) → "dev". Nunca un string fijo.
const APP_VERSION = process.env.APP_VERSION?.trim() || 'dev';

@Controller()
export class InstanceConfigController {
  constructor(
    private readonly instanceConfig: InstanceConfigService,
    private readonly prisma: PrismaService,
    private readonly healthService: HealthService,
  ) {}

  // Público (sin JwtAuthGuard): lo usa el APK para validar la conexión al
  // servidor. Fase U-1: 200 {status:'ok'} solo si la autoprueba de bcrypt pasó y
  // la BD responde; si no, 503 {status:'error'} (sin detalles) → el deploy revierte.
  // Fase 10a-1.1: + environment (APP_ENV, prod | dev). Nada más: ni BD ni IPs.
  @Get('health')
  async health(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const environment = appEnvironment();
    if (await this.healthService.check()) return { status: 'ok', version: APP_VERSION, environment };
    res.status(503);
    return { status: 'error', version: APP_VERSION, environment };
  }

  // Config de instancia + preferencias del usuario autenticado.
  private buildConfig(userId: string): Promise<InstanceConfigDto> {
    return this.instanceConfig.forUser(userId);
  }

  @UseGuards(JwtAuthGuard)
  @Get('config')
  getConfig(@CurrentUser() user: AuthUser): Promise<InstanceConfigDto> {
    return this.buildConfig(user.id);
  }

  // Fase 3a: devuelve la config COMPLETA (antes solo timezone/currency/locale,
  // aunque el móvil la tipaba como InstanceConfig). Cambio aditivo.
  @UseGuards(JwtAuthGuard)
  @Patch('config')
  async updateConfig(
    @CurrentUser() user: AuthUser,
    @Body() dto: UpdateInstanceConfigDto,
  ): Promise<InstanceConfigDto> {
    const { reauth_timeout_minutes, ...instance } = dto;
    const hasInstance =
      instance.timezone !== undefined ||
      instance.currency !== undefined ||
      instance.locale !== undefined;
    // ValidationPipe deja pasar {} al ser todos los campos opcionales; se exige
    // explícitamente al menos uno.
    if (!hasInstance && reauth_timeout_minutes === undefined) {
      throw new BadRequestException('Debes enviar al menos un campo a actualizar');
    }
    if (hasInstance) {
      await this.instanceConfig.update(instance);
    }
    if (reauth_timeout_minutes !== undefined) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { reauthTimeoutMinutes: reauth_timeout_minutes },
      });
    }
    return this.buildConfig(user.id);
  }
}
