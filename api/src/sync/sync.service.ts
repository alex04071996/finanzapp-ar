import { InvestmentsService } from '../investments/investments.service';
import { PropertiesService } from '../properties/properties.service';
import { BrokersService } from '../brokers/brokers.service';
import { JobsService } from '../jobs/jobs.service';
import { PreferencesService } from '../preferences/preferences.service';
import { LoansService } from '../loans/loans.service';
import { ProjectionService } from '../projection/projection.service';
import { PlansService } from '../plans/plans.service';
import { BudgetService } from '../budget/budget.service';
import { RecurringTemplatesService } from '../recurring/recurring-templates.service';
import { RecurringOccurrencesService } from '../recurring/recurring-occurrences.service';
import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import type { MovementDto, SyncBundleResponse, SyncMovementsWindowDays } from '@finanzapp/contracts';
import { addDays, civilToday } from '../common/timezone';
import { dateStr } from '../common/serialize';
import { CardsService } from '../credit/cards/cards.service';
import { CreditOverviewService } from '../credit/overview/credit-overview.service';
import { DebitOverviewService } from '../debit/overview/debit-overview.service';
import { InstanceConfigService } from '../instance-config/instance-config.service';
import { MovementsService } from '../movements/movements.service';
import type { MovementsQueryDto } from '../movements/dto/movements-query.dto';
import { NotificationsService, serializeNotification } from '../notifications/notifications.service';
import { SummaryService } from '../summary/summary.service';

// ─────────────────────────────────────────────────────────────────────────
// Fase 6-1 — paquete de sincronización del móvil (GET /api/sync/bundle).
// Solo COMPONE los servicios de los endpoints individuales (mismas fórmulas y
// serializadores; contrato: sync.d.ts). Lo que el teléfono guarda (decisión a):
// config, tarjetas (overview), ciclo actual de cada tarjeta activa (con sus
// planes a meses), saldos (overview de débito) y 90 días de movimientos del feed.
// ─────────────────────────────────────────────────────────────────────────

export const SYNC_WINDOW_DAYS: SyncMovementsWindowDays = 90;
const FEED_PAGE = 100; // máximo del feed

@Injectable()
export class SyncService {
  constructor(
    private readonly config: InstanceConfigService,
    private readonly creditOverview: CreditOverviewService,
    private readonly cards: CardsService,
    private readonly debitOverview: DebitOverviewService,
    private readonly movements: MovementsService,
    private readonly summary: SummaryService,
    private readonly notifications: NotificationsService,
    private readonly recurringTemplates: RecurringTemplatesService, // Fase 8a-1
    private readonly recurringOccurrences: RecurringOccurrencesService,
    private readonly budget: BudgetService, // Fase 8a-2
    private readonly plans: PlansService, // Fase 8b-1
    private readonly projection: ProjectionService, // Fase 8b-2
    private readonly loans: LoansService, // Fase 9-1
    private readonly investments: InvestmentsService, // Fase 10a-1
    private readonly properties: PropertiesService, // Fase 10a-2
    private readonly brokers: BrokersService, // Fase 10b
    private readonly jobs: JobsService, // Fase 11-1
    private readonly preferences: PreferencesService, // Fase 12-2
  ) {}

  async bundle(userId: string, now: Date = new Date()): Promise<SyncBundleResponse> {
    const today = civilToday(now);
    const window = { from: dateStr(addDays(today, -(SYNC_WINDOW_DAYS - 1))), to: dateStr(today) };

    const [config, credit, debit, movements, summary, unread, templates, pending, budget, plans, projection, loans, investments, properties, brokers, jobs, history, appearance] = await Promise.all([
      this.config.forUser(userId),
      this.creditOverview.overview(userId, false),
      this.debitOverview.overview(userId, false),
      this.allMovements(userId, window),
      this.summary.getSnapshot(userId), // Fase 6-3 (= GET /api/summary)
      this.notifications.getUnread(userId), // Fase 6-3 (= GET /api/notifications)
      this.recurringTemplates.list(userId, now), // Fase 8a-1 (= GET /api/recurring/templates)
      this.recurringOccurrences.pending(userId, now), // (= GET /api/recurring/occurrences)
      this.budget.month(userId, undefined, now), // Fase 8a-2 (= GET /api/budget, mes en curso)
      this.plans.list(userId, now), // Fase 8b-1 (= GET /api/plans)
      this.projection.projection(userId, 3, now), // Fase 8b-2 (= GET /api/projection?horizon=3)
      this.loans.syncSection(userId, now), // Fase 9-1 (= GET /api/loans + GET /api/loans/:id)
      this.investments.list(userId, 'all', now), // Fase 10a-1 (= GET /api/investments)
      this.properties.syncSection(userId, now), // Fase 10a-2 (= GET /api/properties + GET /api/properties/:id)
      this.brokers.list(userId, now), // Fase 10b (= GET /api/brokers; 10b-1: + dividendos esperados)
      this.jobs.syncSection(userId, now), // Fase 11-1 (= GET /api/jobs + /api/clients + GET /api/jobs/:id)
      this.notifications.getHistory(userId), // Fase 12-1 (historial de GET /api/notifications)
      this.preferences.appearance(userId), // Fase 12-2 (= GET /api/preferences/appearance)
    ]);
    // Ciclo actual de cada tarjeta activa (= GET /credit/cards/:id/cycles/current).
    const current_cycles = await Promise.all(credit.items.map((c) => this.cards.getCurrentCycle(userId, c.id)));

    return {
      server_time: now.toISOString(),
      as_of: window.to,
      window,
      config,
      credit,
      current_cycles,
      debit,
      movements,
      summary,
      alerts: { count: unread.length, notifications: unread.map(serializeNotification), history: history.map(serializeNotification) }, // Fase 12-1: + historial
      recurring: { templates, pending },
      budget,
      plans,
      projection,
      loans,
      investments,
      properties,
      brokers,
      jobs,
      appearance,
    };
  }

  // Todas las páginas del feed en la ventana (= GET /api/movements?from&to, date_desc).
  async allMovements(userId: string, window: { from: string; to: string }): Promise<MovementDto[]> {
    const out: MovementDto[] = [];
    let cursor: string | undefined;
    do {
      const q = { from: window.from, to: window.to, sort: 'date_desc', limit: FEED_PAGE, cursor } as MovementsQueryDto;
      const page = await this.movements.list(userId, q);
      out.push(...page.items);
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
    return out;
  }
}

// ETag del paquete: hash del contenido SIN server_time (cambia en cada llamada).
export function bundleEtag(bundle: SyncBundleResponse): string {
  const { server_time: _ignored, ...content } = bundle;
  return `"${createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 32)}"`;
}

// ¿If-None-Match coincide con el ETag? (lista separada por comas, W/ opcional, *).
export function etagMatches(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const values = (Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch).split(',').map((v) => v.trim());
  return values.some((v) => v === '*' || v.replace(/^W\//, '') === etag);
}
