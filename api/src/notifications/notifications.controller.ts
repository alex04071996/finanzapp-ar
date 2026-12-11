import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../common/current-user.decorator';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { NotificationsService, serializeNotification as serialize } from './notifications.service';
import { ReadByReferenceDto } from './read-by-reference.dto';
import type {
  Notification as NotificationDto,
  UnreadNotificationsResponse,
  MarkAllReadResponse,
} from '@finanzapp/contracts';

@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
  ): Promise<UnreadNotificationsResponse> {
    const [items, history] = await Promise.all([this.notifications.getUnread(user.id), this.notifications.getHistory(user.id)]);
    return { count: items.length, notifications: items.map(serialize), history: history.map(serialize) };
  }

  // Fase 12-1: al tocar un aviso local del teléfono (leer no resuelve el pendiente).
  @Put('read-by-reference')
  async markReadByReference(
    @CurrentUser() user: AuthUser,
    @Body() dto: ReadByReferenceDto,
  ): Promise<MarkAllReadResponse> {
    return { marked: await this.notifications.markReadByReference(user.id, dto.type, dto.reference_id) };
  }

  @Put('read-all')
  async markAllRead(
    @CurrentUser() user: AuthUser,
  ): Promise<MarkAllReadResponse> {
    return { marked: await this.notifications.markAllRead(user.id) };
  }

  @Put(':id/read')
  async markRead(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<NotificationDto> {
    return serialize(await this.notifications.markRead(id, user.id));
  }
}
