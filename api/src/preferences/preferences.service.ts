import { Injectable } from '@nestjs/common';
import type { AppearancePreference, ThemeAccent, ThemeMode } from '@finanzapp/contracts';
import { PrismaService } from '../prisma/prisma.service';
import { validationError } from '../common/rejection';
import { isoStr } from '../common/serialize';
import { DEFAULT_THEME_ACCENT, DEFAULT_THEME_MODE, THEME_ACCENTS, THEME_MODES } from './theme-values';
import type { UpdateAppearanceDto } from './dto/update-appearance.dto';

// ─────────────────────────────────────────────────────────────────────────
// Fase 12-2 — apariencia por usuario (modo y acento) para la web y el teléfono. Vive en
// `users` (theme_mode, theme_accent, appearance_updated_at). Un valor que ya no esté en la
// paleta (p. ej. tras un rollback del cliente) se sirve como el valor por omisión.
// ─────────────────────────────────────────────────────────────────────────

@Injectable()
export class PreferencesService {
  constructor(private readonly prisma: PrismaService) {}

  async appearance(userId: string): Promise<AppearancePreference> {
    const u = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { themeMode: true, themeAccent: true, appearanceUpdatedAt: true },
    });
    return serializeAppearance(u);
  }

  async updateAppearance(userId: string, dto: UpdateAppearanceDto, now: Date = new Date()): Promise<AppearancePreference> {
    if (dto.mode === undefined && dto.accent === undefined) throw validationError('Indica mode o accent');
    const u = await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.mode !== undefined && { themeMode: dto.mode }),
        ...(dto.accent !== undefined && { themeAccent: dto.accent }),
        appearanceUpdatedAt: now,
      },
      select: { themeMode: true, themeAccent: true, appearanceUpdatedAt: true },
    });
    return serializeAppearance(u);
  }
}

export function serializeAppearance(u: { themeMode: string; themeAccent: string; appearanceUpdatedAt: Date | null }): AppearancePreference {
  return {
    mode: (THEME_MODES as string[]).includes(u.themeMode) ? (u.themeMode as ThemeMode) : DEFAULT_THEME_MODE,
    accent: (THEME_ACCENTS as string[]).includes(u.themeAccent) ? (u.themeAccent as ThemeAccent) : DEFAULT_THEME_ACCENT,
    updated_at: isoStr(u.appearanceUpdatedAt),
  };
}
