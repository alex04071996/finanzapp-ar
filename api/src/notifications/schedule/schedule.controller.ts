import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import type { NotificationScheduleResponse } from '@finanzapp/contracts';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/current-user.decorator';
import { AuthUser } from '../../auth/strategies/jwt.strategy';
import { ScheduleService } from './schedule.service';

class ScheduleQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

// GET /api/notifications/schedule?days=60 (Fase 5).
@UseGuards(JwtAuthGuard)
@Controller('notifications/schedule')
export class ScheduleController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get()
  get(@CurrentUser() user: AuthUser, @Query() q: ScheduleQueryDto): Promise<NotificationScheduleResponse> {
    return this.schedule.schedule(user.id, q.days ?? 60);
  }
}
