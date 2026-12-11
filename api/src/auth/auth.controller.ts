import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { DeviceType } from '@prisma/client';
import { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SetSecurityQuestionsDto } from './dto/security-questions.dto';
import { RegisterDto } from './dto/register.dto';
import {
  RecoveryFindDto,
  RecoveryResetDto,
  RecoveryVerifyDto,
} from './dto/recovery.dto';
import { ReauthDto } from './dto/reauth.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthUser } from './strategies/jwt.strategy';
import {
  REFRESH_COOKIE,
  REFRESH_COOKIE_PATH,
  refreshCookieOptions,
  SkipReauth,
} from './auth.constants';
import type {
  LoginResponse,
  MessageResponse,
  ReauthResponse,
  RefreshResponse,
  SessionSummary,
  WebLoginResponse,
} from '@finanzapp/contracts';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // Rate limiting SOLO aquí: 5 req/min por IP (ttl en ms para throttler v6).
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(ThrottlerGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse | WebLoginResponse> {
    const result = await this.authService.login(
      dto.username,
      dto.password,
      dto.device_type,
      dto.device_id,
    );

    // Web (Fase 3a): el refresh token viaja SOLO en la cookie HttpOnly
    // (SameSite=Strict, path /api/auth); nunca en el body, para que el JS de
    // la página no pueda leerlo. Móvil: en el body, como siempre.
    if (dto.device_type === DeviceType.web) {
      res.cookie(REFRESH_COOKIE, result.refresh_token, refreshCookieOptions());
      return { access_token: result.access_token, expires_in: result.expires_in };
    }

    return result;
  }

  // Registro público por código de invitación. Rate limit: 3/hora por IP.
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  @UseGuards(ThrottlerGuard)
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  // ── Recuperación de contraseña (públicos, 5/hora por IP cada uno) ──
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @UseGuards(ThrottlerGuard)
  @Post('recovery/find')
  @HttpCode(HttpStatus.OK)
  recoveryFind(@Body() dto: RecoveryFindDto) {
    return this.authService.recoveryFind(dto);
  }

  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @UseGuards(ThrottlerGuard)
  @Post('recovery/verify')
  @HttpCode(HttpStatus.OK)
  recoveryVerify(@Body() dto: RecoveryVerifyDto) {
    return this.authService.recoveryVerify(dto);
  }

  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @UseGuards(ThrottlerGuard)
  @Post('recovery/reset')
  @HttpCode(HttpStatus.OK)
  recoveryReset(@Body() dto: RecoveryResetDto) {
    return this.authService.recoveryReset(dto);
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RefreshResponse> {
    // Fase 4: la web (cookie) rota SIEMPRE y recibe la cookie renovada; el móvil
    // (body) rota solo si lo pide (rotate=true, APK ≥ 1.3.0).
    const fromCookie = !dto.refresh_token;
    const token = dto.refresh_token ?? req.cookies?.[REFRESH_COOKIE];
    if (!token) {
      throw new UnauthorizedException('Falta el refresh token');
    }
    const result = await this.authService.refresh(token, fromCookie || dto.rotate === true);
    if (fromCookie && result.refresh_token) {
      res.cookie(REFRESH_COOKIE, result.refresh_token, refreshCookieOptions());
      return { access_token: result.access_token, expires_in: result.expires_in };
    }
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @SkipReauth()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MessageResponse> {
    const user = req.user as AuthUser;
    await this.authService.logout(user.id, user.sessionId);
    // clearCookie solo borra si path coincide: el actual (/api/auth) y, por
    // higiene, el de cookies emitidas antes de la Fase 3a (path /).
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
    res.clearCookie(REFRESH_COOKIE);
    return { message: 'Sesión cerrada correctamente' };
  }

  // Fase 13-2 (M-1/L-5): lista de sesiones activas (Ajustes → web).
  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  listSessions(@Req() req: Request): Promise<SessionSummary[]> {
    const user = req.user as AuthUser;
    return this.authService.listSessions(user.id, user.sessionId);
  }

  // Revocación individual (M-1/L-5): cerrar sesión en OTRO dispositivo.
  @UseGuards(JwtAuthGuard)
  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeSession(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const user = req.user as AuthUser;
    await this.authService.revokeSession(user.id, id);
  }

  // Confirmación de contraseña tras inactividad (Fase 3a). Exenta del bloqueo
  // (es la forma de levantarlo). Rate limit 5/min por IP.
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @UseGuards(ThrottlerGuard, JwtAuthGuard)
  @SkipReauth()
  @Post('reauth')
  @HttpCode(HttpStatus.OK)
  reauth(@Req() req: Request, @Body() dto: ReauthDto): Promise<ReauthResponse> {
    const user = req.user as AuthUser;
    return this.authService.reauth(user.id, user.sessionId, dto.password);
  }

  @UseGuards(JwtAuthGuard)
  @Get('me')
  me(@Req() req: Request) {
    const user = req.user as AuthUser;
    return this.authService.getProfile(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('profile')
  updateProfile(@Req() req: Request, @Body() dto: UpdateProfileDto) {
    const user = req.user as AuthUser;
    return this.authService.updateProfile(user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('password')
  changePassword(@Req() req: Request, @Body() dto: ChangePasswordDto) {
    const user = req.user as AuthUser;
    return this.authService.changePassword(user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('security-questions')
  getSecurityQuestions(@Req() req: Request) {
    const user = req.user as AuthUser;
    return this.authService.getSecurityQuestions(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('security-questions/status')
  getSecurityQuestionsStatus(@Req() req: Request) {
    const user = req.user as AuthUser;
    return this.authService.getSecurityQuestionsStatus(user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Post('security-questions')
  @HttpCode(HttpStatus.OK)
  setSecurityQuestions(
    @Req() req: Request,
    @Body() dto: SetSecurityQuestionsDto,
  ) {
    const user = req.user as AuthUser;
    return this.authService.setSecurityQuestions(user.id, dto);
  }
}
