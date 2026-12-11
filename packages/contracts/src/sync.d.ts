import type { LoansSyncSection } from './loans';
import type { JobsSyncSection } from './jobs';
import type { ProjectionResponse } from './projection';
import type { PlansResponse } from './plans';
import type { BudgetMonthResponse } from './budget';
import type { SyncRecurringSection } from './recurring';
import type { InstanceConfig } from './config';
import type { CreditCycleWithBalance, CreditOverviewResponse } from './credit';
import type { DebitOverviewResponse } from './debit';
import type { MovementDto } from './movements';
import type { UnreadNotificationsResponse } from './notifications';
import type { SummaryResponse } from './summary';
import type { TermInvestmentsResponse } from './investments';
import type { PropertiesResponse, PropertyDetailResponse } from './properties';
import type { BrokersResponse } from './brokers';
import type { AppearancePreference } from './preferences';

// ─────────────── Paquete de sincronización del móvil (Fase 6-1) ───────────────
// GET /api/sync/bundle — todo lo que el teléfono guarda para funcionar sin
// conexión (decisión a de la Fase 6), en una sola respuesta. Cada sección es la
// MISMA respuesta que su endpoint individual (mismos servicios y serializadores):
//   config         = GET /api/config
//   credit         = GET /api/credit/cards/overview          (tarjetas activas)
//   current_cycles = GET /api/credit/cards/:id/cycles/current por tarjeta activa
//                    (incluye active_installment_plans: planes a meses)
//   debit          = GET /api/debit/accounts/overview        (saldos)
//   movements      = items de GET /api/movements?from=window.from&to=window.to
//                    (orden date_desc, todas las páginas)
//   summary        = GET /api/summary         (Fase 6-3: Inicio completo sin conexión)
//   alerts         = GET /api/notifications   (Fase 6-3: alertas no leídas, solo lectura)
// Secciones añadidas después: opcionales para el cliente (un paquete guardado por
// una versión anterior del servidor no las trae).
// Caché: ETag (hash del paquete sin server_time) + If-None-Match → 304 sin cuerpo.
export type SyncMovementsWindowDays = 90;

export interface SyncBundleResponse {
  server_time: string; // ISO: instante en que se generó
  as_of: string; // YYYY-MM-DD: fecha civil de la instancia ("hoy") a la que corresponden los datos
  window: { from: string; to: string }; // ventana de movimientos (90 días contando hoy)
  config: InstanceConfig;
  credit: CreditOverviewResponse;
  current_cycles: CreditCycleWithBalance[];
  debit: DebitOverviewResponse;
  movements: MovementDto[];
  summary?: SummaryResponse;
  alerts?: UnreadNotificationsResponse;
  recurring?: SyncRecurringSection; // Fase 8a-1: plantillas y ocurrencias por confirmar
  budget?: BudgetMonthResponse; // Fase 8a-2: presupuesto del mes en curso (= GET /api/budget)
  plans?: PlansResponse; // Fase 8b-1: metas y disponible sin comprometer (= GET /api/plans)
  projection?: ProjectionResponse; // Fase 8b-2: proyección a 3 meses (= GET /api/projection?horizon=3)
  loans?: LoansSyncSection; // Fase 9-1: préstamos recibidos (= GET /api/loans + GET /api/loans/:id)
  investments?: TermInvestmentsResponse; // Fase 10a-1: inversiones a plazo (= GET /api/investments)
  // Fase 10a-2: inmuebles (= GET /api/properties + GET /api/properties/:id de cada uno).
  properties?: { list: PropertiesResponse; details: Record<string, PropertyDetailResponse> };
  brokers?: BrokersResponse; // Fase 10b: casas de bolsa y posiciones (= GET /api/brokers)
  jobs?: JobsSyncSection; // Fase 11-1: trabajos, clientes y detalle de abiertos y recientes
  appearance?: AppearancePreference; // Fase 12-2: modo y acento (= GET /api/preferences/appearance)
}
