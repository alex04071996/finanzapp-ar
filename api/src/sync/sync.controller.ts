import { Controller, Get, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthUser } from '../auth/strategies/jwt.strategy';
import { CurrentUser } from '../common/current-user.decorator';
import { SyncService, bundleEtag, etagMatches } from './sync.service';

@UseGuards(JwtAuthGuard)
@Controller('sync')
export class SyncController {
  constructor(private readonly sync: SyncService) {}

  // Fase 6-1: paquete del móvil. ETag + If-None-Match → 304 sin cuerpo.
  @Get('bundle')
  async bundle(@CurrentUser() user: AuthUser, @Req() req: Request, @Res() res: Response): Promise<void> {
    const bundle = await this.sync.bundle(user.id);
    const etag = bundleEtag(bundle);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.status(304).end();
      return;
    }
    res.status(200).json(bundle);
  }
}
