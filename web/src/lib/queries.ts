import { infiniteQueryOptions, queryOptions, type QueryClient } from '@tanstack/react-query';
import type { MovementsFilter, SeriesRange } from '@finanzapp/contracts';
import { preferencesApi, authApi, brokersApi, jobsApi, type JobListFilters, type JobListStatus, budgetApi, clientErrorsApi, investmentsApi, propertiesApi, type TermListStatus, loansApi, plansApi, projectionApi, configApi, creditApi, debitApi, movementsApi, notificationsApi, periodsApi, recurringApi, statsApi, summaryApi } from './api/endpoints';
import { queryRequestOptions } from './query';
import { parseEnvironment, serverUrl, writeLastKnown } from './server-env';

// Fábricas de queries compartidas: mismas claves → misma caché entre bloques
// (p. ej. el contador de la barra y el bloque "Alertas" del Resumen).
export const configQuery = () =>
  queryOptions({ queryKey: ['config'], queryFn: (ctx) => configApi.get(queryRequestOptions(ctx)) });

// Fase 10a-1.1: entorno del servidor (franja DESARROLLO y Ajustes). Cada minuto;
// cada respuesta queda como "último valor conocido" para cuando no haya conexión.
export const healthQuery = () =>
  queryOptions({
    queryKey: ['health'],
    queryFn: async (ctx) => {
      const h = await configApi.health(queryRequestOptions(ctx));
      writeLastKnown(serverUrl(), parseEnvironment(h));
      return h;
    },
    refetchInterval: 60_000,
    retry: false,
  });

export const summaryQuery = () =>
  queryOptions({ queryKey: ['summary'], queryFn: (ctx) => summaryApi.get(queryRequestOptions(ctx)) });

export const seriesQuery = (range: SeriesRange) =>
  queryOptions({
    queryKey: ['summary', 'series', range],
    queryFn: (ctx) => summaryApi.series(range, queryRequestOptions(ctx)),
  });

export const recentMovementsQuery = (limit: number) =>
  queryOptions({
    queryKey: ['movements', 'recent', limit],
    queryFn: (ctx) => movementsApi.list({ limit }, queryRequestOptions(ctx)),
  });

export const unreadNotificationsQuery = () =>
  queryOptions({
    queryKey: ['notifications', 'unread'],
    queryFn: (ctx) => notificationsApi.unread(queryRequestOptions(ctx)),
  });

// ── Fase 3c-1 ──
export const MOVEMENTS_PAGE = 50;

// Feed paginado por cursor ("Cargar más"). La clave incluye los filtros.
export const movementsInfiniteQuery = (filter: MovementsFilter) =>
  infiniteQueryOptions({
    queryKey: ['movements', 'feed', filter],
    initialPageParam: undefined as string | undefined,
    queryFn: (ctx) =>
      movementsApi.list({ ...filter, cursor: ctx.pageParam, limit: MOVEMENTS_PAGE }, queryRequestOptions(ctx)),
    getNextPageParam: (last) => last.next_cursor ?? undefined,
  });

// Listas para los selectores. includeArchived: filtros de Movimientos (historial);
// sin archivadas: formularios de registro (no se opera con archivadas).
export const debitAccountsQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['debit', 'accounts', { includeArchived }],
    queryFn: (ctx) => debitApi.accounts(includeArchived, queryRequestOptions(ctx)),
  });

export const creditCardsQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['credit', 'cards', { includeArchived }],
    queryFn: (ctx) => creditApi.cards(includeArchived, queryRequestOptions(ctx)),
  });

export const currentCycleQuery = (cardId: string) =>
  queryOptions({
    queryKey: ['credit', 'cycle', cardId, 'current'],
    queryFn: (ctx) => creditApi.currentCycle(cardId, queryRequestOptions(ctx)),
  });

// Tras registrar/editar/borrar un movimiento: todo lo que depende de saldos.
// ['summary'] incluye las series (['summary','series',…]); ['notifications']
// recoge el aviso "Excedente creado"; débito y crédito, las listas y ciclos.
// Fase 8b-1 — refresco CENTRALIZADO tras cualquier operación: se invalidan todas
// las consultas de datos (solo se vuelven a pedir las que están en pantalla); se
// conservan configuración, sesión y la bitácora de errores. Las pantallas no
// llaman `invalidateQueries` por su cuenta (guarda en lib/refresh.test.ts).
export const STABLE_QUERY_ROOTS = new Set(['config', 'auth', 'client-errors', 'health']);

export function afterOperation(qc: QueryClient): Promise<void> {
  return qc.invalidateQueries({ predicate: (q) => !STABLE_QUERY_ROOTS.has(String(q.queryKey[0])) });
}

// ── Fase 3c-4: conciliación, corte y ajustes ──
export const creditAdjustmentsQuery = (cardId: string) =>
  queryOptions({
    queryKey: ['credit', 'adjustments', cardId],
    queryFn: (ctx) => creditApi.adjustments(cardId, queryRequestOptions(ctx)),
  });

// 404 = no hay periodo abierto (usuario sin cuentas): se trata como "sin periodo".
export const currentPeriodQuery = () =>
  queryOptions({
    queryKey: ['debit', 'periods', 'current'],
    queryFn: (ctx) => periodsApi.current(queryRequestOptions(ctx)),
  });

export const periodsQuery = () =>
  queryOptions({
    queryKey: ['debit', 'periods', 'list'],
    queryFn: (ctx) => periodsApi.list(queryRequestOptions(ctx)),
  });

export const periodReconciliationQuery = (periodId: string) =>
  queryOptions({
    queryKey: ['debit', 'periods', 'reconciliation', periodId],
    queryFn: (ctx) => periodsApi.reconciliation(periodId, queryRequestOptions(ctx)),
  });

// Fase 12-2: apariencia guardada en el servidor (la aplica useAppearanceSync).
export const appearanceQuery = () =>
  queryOptions({ queryKey: ['preferences', 'appearance'], queryFn: (ctx) => preferencesApi.appearance(queryRequestOptions(ctx)) });

export const meQuery = () =>
  queryOptions({ queryKey: ['auth', 'me'], queryFn: (ctx) => authApi.me(queryRequestOptions(ctx)) });

export const securityStatusQuery = () =>
  queryOptions({ queryKey: ['auth', 'security', 'status'], queryFn: (ctx) => authApi.securityStatus(queryRequestOptions(ctx)) });

export const securityQuestionsQuery = () =>
  queryOptions({ queryKey: ['auth', 'security', 'questions'], queryFn: (ctx) => authApi.securityQuestions(queryRequestOptions(ctx)) });

// Fase 8a-2: presupuesto de un mes (sin mes = el en curso).
export const budgetQuery = (month?: string) =>
  queryOptions({ queryKey: ['budget', month ?? 'current'], queryFn: (ctx) => budgetApi.month(month, queryRequestOptions(ctx)) });

// Fase 8b-1: metas y disponible sin comprometer.
export const plansQuery = () => queryOptions({ queryKey: ['plans'], queryFn: (ctx) => plansApi.list(queryRequestOptions(ctx)) });
export const planDetailQuery = (id: string) =>
  queryOptions({ queryKey: ['plans', id], queryFn: (ctx) => plansApi.detail(id, queryRequestOptions(ctx)) });

// Fase 8b-2: proyección (la sección del Resumen usa el horizonte de 3 meses).
export const projectionQuery = (horizon: 3 | 6 | 12) =>
  queryOptions({ queryKey: ['projection', horizon], queryFn: (ctx) => projectionApi.get(horizon, queryRequestOptions(ctx)) });

// Fase 9-1: préstamos recibidos.
export const loansQuery = () => queryOptions({ queryKey: ['loans'], queryFn: (ctx) => loansApi.list(queryRequestOptions(ctx)) });
export const loansGivenQuery = () =>
  queryOptions({ queryKey: ['loans', 'given'], queryFn: (ctx) => loansApi.givenList(queryRequestOptions(ctx)) }); // Fase 9-2
export const loanDetailQuery = (id: string) =>
  queryOptions({ queryKey: ['loans', id], queryFn: (ctx) => loansApi.detail(id, queryRequestOptions(ctx)) });

// Fase 11-1: ingresos extra (trabajos, detalle y clientes).
export const jobsQuery = (status: JobListStatus = 'all', filters: JobListFilters = {}) =>
  queryOptions({
    queryKey: ['jobs', 'list', status, filters.kind ?? null, filters.origin ?? null],
    queryFn: (ctx) => jobsApi.list(status, queryRequestOptions(ctx), filters),
  });
export const jobDetailQuery = (id: string) =>
  queryOptions({ queryKey: ['jobs', 'detail', id], queryFn: (ctx) => jobsApi.detail(id, queryRequestOptions(ctx)) });
export const clientsQuery = () => queryOptions({ queryKey: ['jobs', 'clients'], queryFn: (ctx) => jobsApi.clients(queryRequestOptions(ctx)) });

// Fase 10a-1: inversiones a plazo y tasas de ISR.
export const investmentsQuery = (status: TermListStatus = 'all') =>
  queryOptions({ queryKey: ['investments', status], queryFn: (ctx) => investmentsApi.list(status, queryRequestOptions(ctx)) });
export const investmentDetailQuery = (id: string) =>
  queryOptions({ queryKey: ['investments', 'detail', id], queryFn: (ctx) => investmentsApi.detail(id, queryRequestOptions(ctx)) });
// Fase 10a-2: inmuebles y patrimonio total.
export const propertiesQuery = () => queryOptions({ queryKey: ['properties'], queryFn: (ctx) => propertiesApi.list(queryRequestOptions(ctx)) });
export const propertyDetailQuery = (id: string, period: { from?: string; to?: string } = {}) =>
  queryOptions({
    queryKey: ['properties', 'detail', id, period.from ?? '', period.to ?? ''],
    queryFn: (ctx) => propertiesApi.detail(id, period, queryRequestOptions(ctx)),
    placeholderData: (prev) => prev,
  });
// Fase 10b — bolsa.
export const brokersQuery = () => queryOptions({ queryKey: ['brokers'], queryFn: (ctx) => brokersApi.list(queryRequestOptions(ctx)) });
export const brokerDetailQuery = (id: string) => queryOptions({ queryKey: ['brokers', 'detail', id], queryFn: (ctx) => brokersApi.detail(id, queryRequestOptions(ctx)) });
export const netWorthQuery = () => queryOptions({ queryKey: ['summary', 'net-worth'], queryFn: (ctx) => summaryApi.netWorth(queryRequestOptions(ctx)) });
export const isrRatesQuery = () => queryOptions({ queryKey: ['isr-rates'], queryFn: (ctx) => investmentsApi.isrRates(queryRequestOptions(ctx)) });

export const clientErrorsQuery = () =>
  queryOptions({ queryKey: ['client-errors'], queryFn: (ctx) => clientErrorsApi.list(queryRequestOptions(ctx)) });

export const invitationsQuery = () =>
  queryOptions({ queryKey: ['auth', 'invitations'], queryFn: (ctx) => authApi.invitations(queryRequestOptions(ctx)) });

export const sessionsQuery = () =>
  queryOptions({ queryKey: ['auth', 'sessions'], queryFn: (ctx) => authApi.sessions(queryRequestOptions(ctx)) });

// ── Fase 3c-3: Débito ──
export const debitOverviewQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['debit', 'overview', { includeArchived }],
    queryFn: (ctx) => debitApi.overview(includeArchived, queryRequestOptions(ctx)),
  });

// ── Fase 3c-2: Crédito ──
export const creditOverviewQuery = (includeArchived = false) =>
  queryOptions({
    queryKey: ['credit', 'overview', { includeArchived }],
    queryFn: (ctx) => creditApi.overview(includeArchived, queryRequestOptions(ctx)),
  });

export const creditCardQuery = (cardId: string) =>
  queryOptions({
    queryKey: ['credit', 'card', cardId],
    queryFn: (ctx) => creditApi.card(cardId, queryRequestOptions(ctx)),
  });

export const CYCLES_PAGE = 100;
export const creditCyclesQuery = (cardId: string) =>
  queryOptions({
    queryKey: ['credit', 'cycles', cardId],
    queryFn: (ctx) => creditApi.cycles(cardId, CYCLES_PAGE, 0, queryRequestOptions(ctx)),
  });

export const cashbackQuery = (cardId: string) =>
  queryOptions({
    queryKey: ['credit', 'cashback', cardId],
    queryFn: (ctx) => creditApi.cashback(cardId, queryRequestOptions(ctx)),
  });

export const cycleInstallmentsQuery = (cardId: string, cycleId: string) =>
  queryOptions({
    queryKey: ['credit', 'cycle', cardId, cycleId, 'installments'],
    queryFn: (ctx) => creditApi.cycleInstallments(cardId, cycleId, queryRequestOptions(ctx)),
  });

// ── Fase 7a-2: estadísticas (las invalida ['stats'] tras registrar movimientos) ──
export const statsMonthQuery = (month: string | undefined) =>
  queryOptions({
    queryKey: ['stats', 'month', month ?? 'current'],
    queryFn: (ctx) => statsApi.month(month, queryRequestOptions(ctx)),
  });

export const statsTrendQuery = (to: string, months = 12) =>
  queryOptions({
    queryKey: ['stats', 'trend', to, months],
    queryFn: (ctx) => statsApi.trend(to, months, queryRequestOptions(ctx)),
  });

// ── Fase 8a-1: recurrentes (las invalida ['recurring'] tras registrar movimientos) ──
export const recurringTemplatesQuery = () =>
  queryOptions({ queryKey: ['recurring', 'templates'], queryFn: (ctx) => recurringApi.templates(queryRequestOptions(ctx)) });

export const recurringDetailQuery = (id: string) =>
  queryOptions({ queryKey: ['recurring', 'templates', id], queryFn: (ctx) => recurringApi.detail(id, queryRequestOptions(ctx)) });

// Fase 12-3: sugerencias de recurrentes (pendientes; las que ya tienen plantilla no salen).
export const recurringSuggestionsQuery = () =>
  queryOptions({ queryKey: ['recurring', 'suggestions'], queryFn: (ctx) => recurringApi.suggestions(queryRequestOptions(ctx)) });

export const recurringPendingQuery = () =>
  queryOptions({ queryKey: ['recurring', 'pending'], queryFn: (ctx) => recurringApi.pending(queryRequestOptions(ctx)) });
