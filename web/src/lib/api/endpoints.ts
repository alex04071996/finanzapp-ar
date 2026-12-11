import type {
  SetupRequest,
  SetupResponse,
  SetupStatusResponse,
  DismissRecurringSuggestionResponse,
  RecurringSuggestionsResponse,
  RecurringSuggestionTemplateResponse,
  ScanRecurringSuggestionsResponse,
  AppearancePreference,
  UpdateAppearanceRequest,
  CreateJobRefundRequest,
  ReverseMovementResponse,
  AccountMutationResponse,
  BrokerDepositRequest,
  BrokerDetailResponse,
  BrokerMutationResponse,
  BrokersResponse,
  ConfirmExpectedDividendRequest,
  ExpectedDividendResolutionResponse,
  ExpectedDividendsResponse,
  SkipExpectedDividendRequest,
  BrokerWithdrawalRequest,
  CreateBrokerRequest,
  CreateDividendRequest,
  CreateInstrumentRequest,
  CreateTradeRequest,
  InstrumentDto,
  InstrumentPriceDto,
  SetInstrumentPriceRequest,
  UpdateBrokerRequest,
  UpdateInstrumentRequest,
  CreateTermInvestmentRequest,
  IsrRatesResponse,
  QuoteTermInvestmentRequest,
  ReinvestTermInvestmentRequest,
  SettleTermInvestmentRequest,
  TermInvestment,
  TermInvestmentsResponse,
  TermQuoteResponse,
  CreatePropertyRequest,
  CreateRentalContractRequest,
  CreateValuationRequest,
  EndRentalContractRequest,
  LinkLoanPropertyRequest,
  NetWorthHistoryResponse,
  PropertiesResponse,
  PropertyDetailResponse,
  ReceiveDepositRequest,
  ReturnDepositRequest,
  SellPropertyRequest,
  UpdatePropertyRequest,
  UpdateRentalContractRequest,
  UpdateTermInvestmentRequest,
  ProjectionHorizon,
  ProjectionResponse,
  ProjectionSimulationResponse,
  CompletePlanRequest,
  CreatePlanContributionRequest,
  CreatePlanRequest,
  PlanDetail,
  PlansResponse,
  UpdatePlanRequest,
  BudgetMonthResponse,
  UpdateBudgetLimitsRequest,
  UpdateBudgetMonthRequest,
  ClientErrorListResponse,
  ChangePasswordRequest,
  ClassifyReconciliationRequest,
  ClosePeriodRequest,
  ClosePeriodResponse,
  CreditAdjustment,
  InvitationCode,
  MarkAllReadResponse,
  SessionSummary,
  MonthlyPeriod,
  MonthlyReconciliation,
  ReconcileCardRequest,
  ReconcileCardResponse,
  SecurityQuestionItem,
  SecurityQuestionsStatus,
  SetupSecurityQuestionsRequest,
  UpdateProfileRequest,
  AuthUser,
  CashbackInfo,
  CreateCardRequest,
  CreditCycle,
  CreditOverviewResponse,
  CycleInstallmentsResponse,
  NearCutoffAssignment,
  PaginatedResponse,
  ReconcileCashbackRequest,
  RedeemResponse,
  ResolveNearCutoffResponse,
  UpdateCardRequest,
  StatsMonthResponse,
  ConfirmOccurrenceRequest,
  ConfirmOccurrenceResponse,
  CreateRecurringTemplateRequest,
  PendingOccurrencesResponse,
  RecurringPreviewRequest,
  RecurringPreviewResponse,
  RecurringTemplate,
  RecurringTemplateDetail,
  SkipOccurrenceResponse,
  UpdateRecurringTemplateRequest,
  StatsTrendResponse,
  CategorizeMovementsRequest,
  CategorizeMovementsResponse,
  MovementSource,
  UpdateMovementCategoryRequest,
  LinkMovementJobRequest,
  LinkMovementJobResponse,
  UpdateMovementCategoryResponse,
  CreateCreditTransactionRequest,
  CreateAccountRequest,
  CreateDebitTransactionRequest,
  DebitOverviewResponse,
  DebitStatementQuery,
  UpdateAccountRequest,
  UpdateInvestmentConfigRequest,
  CreditCard,
  CreditCycleWithBalance,
  CreditTransaction,
  DebitAccount,
  DebitTransaction,
  MovementsExportQuery,
  PaymentRequest,
  PaymentResponse,
  TransferRequest,
  TransferResponse,
  UpdateCreditTransactionRequest,
  UpdateDebitTransactionRequest,
  InstanceConfig,
  LoginRequest,
  CreateLoanPrepaymentRequest,
  CreateLoanReconciliationRequest,
  CreateLoanRequest,
  CancelLoanGivenRequest,
  CollectLoanGivenRequest,
  CreateLoanCollectionRequest,
  CreateLoanGivenRequest,
  CreditSimulationRequest,
  CreditSimulationResponse,
  CreditSimulationInput,
  LoanGiven,
  LoansGivenResponse,
  UpdateLoanGivenRequest,
  LoanDetail,
  LoanPreviewRequest,
  LoanPreviewResponse,
  LoanScheduleRow,
  LoansResponse,
  UpdateLoanRequest,
  MessageResponse,
  MovementsQuery,
  MovementsResponse,
  ReauthRequest,
  ReauthResponse,
  SeriesRange,
  SummaryResponse,
  SummarySeriesResponse,
  UnreadNotificationsResponse,
  UpdateConfigRequest,
  WebLoginResponse,
  HealthResponse,
  CancelJobRequest,
  Client,
  ClientsResponse,
  CreateClientRequest,
  CreateJobPaymentRequest,
  CreateJobRequest,
  JobDetail,
  JobKind,
  JobsResponse,
  JobStatusFilter,
  TermStatusFilter,
  QuickSaleRequest,
  UpdateClientRequest,
  UpdateJobRequest,
} from '@finanzapp/contracts';
import { apiDownload, apiRequest, type RequestOptions } from './client';
import { getDeviceId } from '../device-id';

// Endpoints del API. Todos los tipos vienen de @finanzapp/contracts: la web NO
// define tipos de API propios (lo vigila `npm run check:contracts`).

type Bg = Pick<RequestOptions, 'background' | 'signal'>;

// Fase 13-1 — modo instalación (públicos): crear el administrador con el token del log.
export const setupApi = {
  status: () => apiRequest<SetupStatusResponse>('/api/setup/status', { auth: false }),
  create: (body: SetupRequest) => apiRequest<SetupResponse>('/api/setup', { method: 'POST', body, auth: false }),
};

export const authApi = {
  login: (body: Omit<LoginRequest, 'device_type'>) =>
    apiRequest<WebLoginResponse>('/api/auth/login', {
      method: 'POST',
      // Fase 4: device_id del navegador → un login nuevo reemplaza su sesión anterior.
      body: { ...body, device_type: 'web', device_id: getDeviceId() } satisfies LoginRequest,
      auth: false,
    }),
  me: (opts?: Bg) => apiRequest<AuthUser>('/api/auth/me', opts),
  logout: () => apiRequest<MessageResponse>('/api/auth/logout', { method: 'POST' }),
  reauth: (body: ReauthRequest) =>
    apiRequest<ReauthResponse>('/api/auth/reauth', { method: 'POST', body }),
  // ── Fase 3c-4: Ajustes. Cambiar usuario/correo/contraseña cierra TODAS las sesiones. ──
  updateProfile: (body: UpdateProfileRequest) =>
    apiRequest<AccountMutationResponse>('/api/auth/profile', { method: 'PATCH', body }),
  changePassword: (body: ChangePasswordRequest) =>
    apiRequest<AccountMutationResponse>('/api/auth/password', { method: 'PATCH', body }),
  securityQuestions: (opts?: Bg) => apiRequest<SecurityQuestionItem[]>('/api/auth/security-questions', opts),
  securityStatus: (opts?: Bg) => apiRequest<SecurityQuestionsStatus>('/api/auth/security-questions/status', opts),
  setSecurityQuestions: (body: SetupSecurityQuestionsRequest) =>
    apiRequest<SecurityQuestionsStatus>('/api/auth/security-questions', { method: 'POST', body }),
  invitations: (opts?: Bg) => apiRequest<InvitationCode[]>('/api/admin/invitation-codes', opts),
  createInvitation: () => apiRequest<Pick<InvitationCode, 'id' | 'code' | 'created_at'>>('/api/admin/invitation-codes', { method: 'POST' }),
  // Fase 13-2 (M-1/L-5): lista de sesiones activas, con revocación individual.
  sessions: (opts?: Bg) => apiRequest<SessionSummary[]>('/api/auth/sessions', opts),
  revokeSession: (id: string) => apiRequest<void>(`/api/auth/sessions/${id}`, { method: 'DELETE' }),
};

export const configApi = {
  // Público (Fase 10a-1.1): estado, versión y entorno del servidor.
  health: (opts?: Bg) => apiRequest<HealthResponse>('/api/health', { ...opts, auth: false }),
  get: (opts?: Bg) => apiRequest<InstanceConfig>('/api/config', opts),
  update: (body: UpdateConfigRequest) =>
    apiRequest<InstanceConfig>('/api/config', { method: 'PATCH', body }),
};

// Fase 12-2: apariencia por usuario (modo y acento), compartida con el teléfono.
export const preferencesApi = {
  appearance: (opts?: Bg) => apiRequest<AppearancePreference>('/api/preferences/appearance', opts),
  updateAppearance: (body: UpdateAppearanceRequest) =>
    apiRequest<AppearancePreference>('/api/preferences/appearance', { method: 'PUT', body }),
};

export const notificationsApi = {
  unread: (opts?: Bg) => apiRequest<UnreadNotificationsResponse>('/api/notifications', opts),
  markRead: (id: string) => apiRequest<unknown>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PUT' }),
  markAllRead: () => apiRequest<MarkAllReadResponse>('/api/notifications/read-all', { method: 'PUT' }),
};

// ── Fase 3c-4: corte mensual ──
export const periodsApi = {
  current: (opts?: Bg) => apiRequest<MonthlyPeriod>('/api/debit/periods/current', opts),
  list: (opts?: Bg) => apiRequest<PaginatedResponse<MonthlyPeriod>>('/api/debit/periods?limit=60', opts),
  close: (body: ClosePeriodRequest) =>
    apiRequest<ClosePeriodResponse>('/api/debit/periods/current/close', { method: 'POST', body }),
  classify: (periodId: string, accountId: string, body: ClassifyReconciliationRequest) =>
    apiRequest<MonthlyReconciliation>(
      `/api/debit/periods/${encodeURIComponent(periodId)}/reconciliation/${encodeURIComponent(accountId)}`,
      { method: 'POST', body },
    ),
  reconciliation: (periodId: string, opts?: Bg) =>
    apiRequest<MonthlyReconciliation[]>(`/api/debit/periods/${encodeURIComponent(periodId)}/reconciliation`, opts),
  export: (periodId: string) => apiDownload(`/api/debit/periods/${encodeURIComponent(periodId)}/export`, 'corte.xlsx'),
};

export const summaryApi = {
  get: (opts?: Bg) => apiRequest<SummaryResponse>('/api/summary', opts),
  series: (range: SeriesRange, opts?: Bg) =>
    apiRequest<SummarySeriesResponse>(`/api/summary/series?range=${range}`, opts),
  netWorth: (opts?: Bg) => apiRequest<NetWorthHistoryResponse>('/api/summary/net-worth', opts), // Fase 10a-2
};

// Serializa MovementsQuery a query string (arrays como parámetros repetidos).
export function movementsQs(q: MovementsQuery | MovementsExportQuery): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)));
    else p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const movementsApi = {
  list: (q: MovementsQuery, opts?: Bg) =>
    apiRequest<MovementsResponse>(`/api/movements${movementsQs(q)}`, opts),
  // Excel con los mismos filtros (sin paginación). 422 EXPORT_TOO_LARGE si excede el tope.
  export: (q: MovementsExportQuery) =>
    apiDownload(`/api/movements/export${movementsQs(q)}`, 'movimientos.xlsx'),
  // Fase 7a-1: solo la categoría (también en movimientos bloqueados).
  setCategory: (source: MovementSource, id: string, body: UpdateMovementCategoryRequest) =>
    apiRequest<UpdateMovementCategoryResponse>(
      `/api/movements/${source}/${encodeURIComponent(id)}/category`,
      { method: 'PATCH', body },
    ),
  // Fase 11-2: ligar un gasto o compra a un trabajo o venta (también bloqueados).
  setJob: (source: MovementSource, id: string, body: LinkMovementJobRequest) =>
    apiRequest<LinkMovementJobResponse>(`/api/movements/${source}/${encodeURIComponent(id)}/job`, { method: 'PATCH', body }),
  // Fase 12-1: anular un pago de tarjeta o un traspaso (operación inversa ligada, fechada hoy).
  reverse: (id: string) =>
    apiRequest<ReverseMovementResponse>(`/api/movements/debit/${encodeURIComponent(id)}/reverse`, { method: 'POST' }),
  // Fase 7a-1: clasificación masiva (lista o filtro; dry_run para contar).
  categorize: (body: CategorizeMovementsRequest) =>
    apiRequest<CategorizeMovementsResponse>('/api/movements/categorize', { method: 'POST', body }),
};

// ── Débito (Fase 3c-1: formularios de registro y acciones sobre movimientos) ──
export const debitApi = {
  accounts: (includeArchived: boolean, opts?: Bg) =>
    apiRequest<DebitAccount[]>(`/api/debit/accounts${includeArchived ? '?include_archived=true' : ''}`, opts),
  createTransaction: (body: CreateDebitTransactionRequest) =>
    apiRequest<unknown>('/api/debit/transactions', { method: 'POST', body }),
  updateTransaction: (id: string, body: UpdateDebitTransactionRequest) =>
    apiRequest<DebitTransaction>(`/api/debit/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  deleteTransaction: (id: string) =>
    apiRequest<MessageResponse>(`/api/debit/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  transfer: (body: TransferRequest) =>
    apiRequest<TransferResponse>('/api/debit/accounts/transfer', { method: 'POST', body }),
  // ── Fase 3c-3: página Débito ──
  overview: (includeArchived: boolean, opts?: Bg) =>
    apiRequest<DebitOverviewResponse>(`/api/debit/accounts/overview${includeArchived ? '?include_archived=true' : ''}`, opts),
  createAccount: (body: CreateAccountRequest) => apiRequest<DebitAccount>('/api/debit/accounts', { method: 'POST', body }),
  updateAccount: (id: string, body: UpdateAccountRequest) =>
    apiRequest<DebitAccount>(`/api/debit/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  // Tasa/frecuencia/días hábiles de un apartado (principal o excedente). No toca el tope.
  configureInvestment: (id: string, body: UpdateInvestmentConfigRequest) =>
    apiRequest<DebitAccount>(`/api/debit/accounts/${encodeURIComponent(id)}/investment-config`, { method: 'PATCH', body }),
  // DELETE archiva (Fix H1): 409 si el principal o el excedente tienen saldo.
  archiveAccount: (id: string) =>
    apiRequest<MessageResponse>(`/api/debit/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  unarchiveAccount: (id: string) =>
    apiRequest<DebitAccount>(`/api/debit/accounts/${encodeURIComponent(id)}/unarchive`, { method: 'POST' }),
  exportAccounts: (includeArchived: boolean) =>
    apiDownload(`/api/debit/accounts/export${includeArchived ? '?include_archived=true' : ''}`, 'cuentas.xlsx'),
  exportStatement: (id: string, q: DebitStatementQuery) =>
    apiDownload(
      `/api/debit/accounts/${encodeURIComponent(id)}/statement/export?from=${encodeURIComponent(q.from)}&to=${encodeURIComponent(q.to)}`,
      'estado_de_cuenta.xlsx',
    ),
};

// ── Crédito ──
export const creditApi = {
  cards: (includeArchived: boolean, opts?: Bg) =>
    apiRequest<CreditCard[]>(`/api/credit/cards${includeArchived ? '?include_archived=true' : ''}`, opts),
  currentCycle: (cardId: string, opts?: Bg) =>
    apiRequest<CreditCycleWithBalance>(`/api/credit/cards/${encodeURIComponent(cardId)}/cycles/current`, opts),
  createTransaction: (body: CreateCreditTransactionRequest) =>
    apiRequest<CreditTransaction>('/api/credit/transactions', { method: 'POST', body }),
  updateTransaction: (id: string, body: UpdateCreditTransactionRequest) =>
    apiRequest<CreditTransaction>(`/api/credit/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  deleteTransaction: (id: string) =>
    apiRequest<MessageResponse>(`/api/credit/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  payment: (cardId: string, body: PaymentRequest) =>
    apiRequest<PaymentResponse>(`/api/credit/cards/${encodeURIComponent(cardId)}/payment`, { method: 'POST', body }),
  // ── Fase 3c-2 ──
  overview: (includeArchived: boolean, opts?: Bg) =>
    apiRequest<CreditOverviewResponse>(`/api/credit/cards/overview${includeArchived ? '?include_archived=true' : ''}`, opts),
  card: (cardId: string, opts?: Bg) => apiRequest<CreditCard>(`/api/credit/cards/${encodeURIComponent(cardId)}`, opts),
  createCard: (body: CreateCardRequest) => apiRequest<CreditCard>('/api/credit/cards', { method: 'POST', body }),
  updateCard: (cardId: string, body: UpdateCardRequest) =>
    apiRequest<CreditCard>(`/api/credit/cards/${encodeURIComponent(cardId)}`, { method: 'PATCH', body }),
  // DELETE archiva (Fix H1): 409 si la tarjeta tiene deuda.
  archiveCard: (cardId: string) =>
    apiRequest<MessageResponse>(`/api/credit/cards/${encodeURIComponent(cardId)}`, { method: 'DELETE' }),
  unarchiveCard: (cardId: string) =>
    apiRequest<CreditCard>(`/api/credit/cards/${encodeURIComponent(cardId)}/unarchive`, { method: 'POST' }),
  cycles: (cardId: string, limit: number, offset: number, opts?: Bg) =>
    apiRequest<PaginatedResponse<CreditCycle>>(
      `/api/credit/cards/${encodeURIComponent(cardId)}/cycles?limit=${limit}&offset=${offset}`,
      opts,
    ),
  resolveNearCutoff: (cardId: string, assignments: NearCutoffAssignment[]) =>
    apiRequest<ResolveNearCutoffResponse>(`/api/credit/cards/${encodeURIComponent(cardId)}/near-cutoff/resolve`, {
      method: 'POST',
      body: { assignments },
    }),
  cashback: (cardId: string, opts?: Bg) =>
    apiRequest<CashbackInfo>(`/api/credit/cards/${encodeURIComponent(cardId)}/cashback`, opts),
  redeemCashback: (cardId: string) =>
    apiRequest<RedeemResponse>(`/api/credit/cards/${encodeURIComponent(cardId)}/cashback/redeem`, { method: 'POST' }),
  reconcileCashback: (cardId: string, body: ReconcileCashbackRequest) =>
    apiRequest<CashbackInfo>(`/api/credit/cards/${encodeURIComponent(cardId)}/cashback/reconcile`, { method: 'POST', body }),
  cycleInstallments: (cardId: string, cycleId: string, opts?: Bg) =>
    apiRequest<CycleInstallmentsResponse>(
      `/api/credit/cards/${encodeURIComponent(cardId)}/cycles/${encodeURIComponent(cycleId)}/installments`,
      opts,
    ),
  // Fase 3c-4: conciliación con el banco (ajuste auditable e inmutable).
  reconcile: (cardId: string, body: ReconcileCardRequest) =>
    apiRequest<ReconcileCardResponse>(`/api/credit/cards/${encodeURIComponent(cardId)}/reconcile`, { method: 'POST', body }),
  adjustments: (cardId: string, opts?: Bg) =>
    apiRequest<CreditAdjustment[]>(`/api/credit/cards/${encodeURIComponent(cardId)}/adjustments`, opts),
  exportCards: (includeArchived: boolean) =>
    apiDownload(`/api/credit/cards/export${includeArchived ? '?include_archived=true' : ''}`, 'tarjetas.xlsx'),
  // cycleId: id del ciclo o "current".
  exportCycle: (cardId: string, cycleId: string) =>
    apiDownload(
      `/api/credit/cards/${encodeURIComponent(cardId)}/cycles/${encodeURIComponent(cycleId)}/export`,
      'estado_de_ciclo.xlsx',
    ),
};

// ── Estadísticas (Fase 7a-2; solo lectura) ──
export const statsApi = {
  month: (month: string | undefined, opts?: Bg) =>
    apiRequest<StatsMonthResponse>(`/api/stats/month${month ? `?month=${encodeURIComponent(month)}` : ''}`, opts),
  trend: (to: string, months: number, opts?: Bg) =>
    apiRequest<StatsTrendResponse>(`/api/stats/trend?to=${encodeURIComponent(to)}&months=${months}`, opts),
  export: (month: string) =>
    apiDownload(`/api/stats/export?month=${encodeURIComponent(month)}`, `estadisticas_${month}.xlsx`),
};

// ── Recurrentes (Fase 8a-1) ──
const rec = (id: string) => `/api/recurring/templates/${encodeURIComponent(id)}`;
export const recurringApi = {
  templates: (opts?: Bg) => apiRequest<RecurringTemplate[]>('/api/recurring/templates', opts),
  detail: (id: string, opts?: Bg) => apiRequest<RecurringTemplateDetail>(rec(id), opts),
  create: (body: CreateRecurringTemplateRequest) => apiRequest<RecurringTemplate>('/api/recurring/templates', { method: 'POST', body }),
  update: (id: string, body: UpdateRecurringTemplateRequest) => apiRequest<RecurringTemplate>(rec(id), { method: 'PATCH', body }),
  pause: (id: string) => apiRequest<RecurringTemplate>(`${rec(id)}/pause`, { method: 'POST' }),
  resume: (id: string) => apiRequest<RecurringTemplate>(`${rec(id)}/resume`, { method: 'POST' }),
  remove: (id: string) => apiRequest<{ message: string; archived: boolean }>(rec(id), { method: 'DELETE' }),
  preview: (body: RecurringPreviewRequest) => apiRequest<RecurringPreviewResponse>('/api/recurring/preview', { method: 'POST', body }),
  pending: (opts?: Bg) => apiRequest<PendingOccurrencesResponse>('/api/recurring/occurrences', opts),
  confirm: (templateId: string, date: string, body: ConfirmOccurrenceRequest) =>
    apiRequest<ConfirmOccurrenceResponse>(`${rec(templateId)}/occurrences/${encodeURIComponent(date)}/confirm`, { method: 'POST', body }),
  skip: (templateId: string, date: string) =>
    apiRequest<SkipOccurrenceResponse>(`${rec(templateId)}/occurrences/${encodeURIComponent(date)}/skip`, { method: 'POST' }),
  // Fase 12-3: recurrentes detectados (aceptar = prellenado; nada se crea solo).
  suggestions: (opts?: Bg) => apiRequest<RecurringSuggestionsResponse>('/api/recurring/suggestions', opts),
  scanSuggestions: () => apiRequest<ScanRecurringSuggestionsResponse>('/api/recurring/suggestions/scan', { method: 'POST' }),
  suggestionTemplate: (id: string) => apiRequest<RecurringSuggestionTemplateResponse>(`/api/recurring/suggestions/${encodeURIComponent(id)}/template`),
  dismissSuggestion: (id: string) =>
    apiRequest<DismissRecurringSuggestionResponse>(`/api/recurring/suggestions/${encodeURIComponent(id)}/dismiss`, { method: 'POST' }),
};

// Fix C1 — errores del APK (solo lectura; el teléfono los envía al sincronizar).
export const clientErrorsApi = {
  list: (opts?: Bg) => apiRequest<ClientErrorListResponse>('/api/client-errors', opts),
};

// Fase 8a-2 — presupuesto mensual (gestión solo en la web).
export const budgetApi = {
  month: (month: string | undefined, opts?: Bg) =>
    apiRequest<BudgetMonthResponse>(`/api/budget${month ? `?month=${encodeURIComponent(month)}` : ''}`, opts),
  updateLimits: (body: UpdateBudgetLimitsRequest) => apiRequest<BudgetMonthResponse>('/api/budget/limits', { method: 'PUT', body }),
  updateMonth: (month: string, body: UpdateBudgetMonthRequest) =>
    apiRequest<BudgetMonthResponse>(`/api/budget/months/${encodeURIComponent(month)}`, { method: 'PUT', body }),
  export: (month: string) => apiDownload(`/api/budget/export?month=${encodeURIComponent(month)}`, `presupuesto_${month}.xlsx`),
};

// Fase 8b-1 — metas y compras planificadas (apartados virtuales).
const plan = (id: string) => `/api/plans/${encodeURIComponent(id)}`;
export const plansApi = {
  list: (opts?: Bg) => apiRequest<PlansResponse>('/api/plans', opts),
  detail: (id: string, opts?: Bg) => apiRequest<PlanDetail>(plan(id), opts),
  create: (body: CreatePlanRequest) => apiRequest<PlanDetail>('/api/plans', { method: 'POST', body }),
  update: (id: string, body: UpdatePlanRequest) => apiRequest<PlanDetail>(plan(id), { method: 'PATCH', body }),
  remove: (id: string) => apiRequest<void>(plan(id), { method: 'DELETE' }),
  reorder: (ids: string[]) => apiRequest<PlansResponse>('/api/plans/order', { method: 'PUT', body: { ids } }),
  contribute: (id: string, body: CreatePlanContributionRequest) => apiRequest<PlanDetail>(`${plan(id)}/contributions`, { method: 'POST', body }),
  removeContribution: (id: string, cid: string) => apiRequest<PlanDetail>(`${plan(id)}/contributions/${encodeURIComponent(cid)}`, { method: 'DELETE' }),
  complete: (id: string, body: CompletePlanRequest) => apiRequest<PlanDetail>(`${plan(id)}/complete`, { method: 'POST', body }),
  cancel: (id: string) => apiRequest<PlanDetail>(`${plan(id)}/cancel`, { method: 'POST' }),
  reactivate: (id: string) => apiRequest<PlanDetail>(`${plan(id)}/reactivate`, { method: 'POST' }),
  export: () => apiDownload('/api/plans/export', 'metas.xlsx'),
};

// Fase 8b-2 — proyección de flujo, prioridad de metas y simulador.
export const projectionApi = {
  get: (horizon: ProjectionHorizon, opts?: Bg) => apiRequest<ProjectionResponse>(`/api/projection?horizon=${horizon}`, opts),
  simulate: (q: { horizon: ProjectionHorizon; month: string; amount?: number; plan_id?: string; credit?: CreditSimulationInput }, opts?: Bg) => {
    const qs = new URLSearchParams({ horizon: String(q.horizon), month: q.month });
    if (q.amount !== undefined) qs.set('amount', String(q.amount));
    if (q.plan_id) qs.set('plan_id', q.plan_id);
    // Fase 9-2: compra a crédito superpuesta (no guarda nada).
    if (q.credit) {
      qs.set('credit_down', String(q.credit.down_payment));
      qs.set('credit_rate', String(q.credit.annual_rate));
      qs.set('credit_term', String(q.credit.term_payments));
      qs.set('credit_frequency', q.credit.frequency);
      qs.set('credit_vat', String(q.credit.vat_on_interest));
    }
    return apiRequest<ProjectionSimulationResponse>(`/api/projection/simulate?${qs.toString()}`, opts);
  },
  settings: (cushion: number) => apiRequest<ProjectionResponse>('/api/projection/settings', { method: 'PUT', body: { cushion } }),
  export: (horizon: ProjectionHorizon) => apiDownload(`/api/projection/export?horizon=${horizon}`, `proyeccion_${horizon}m.xlsx`),
};

// Fase 9-1 — préstamos recibidos (gestión en la web).
const loan = (id: string) => `/api/loans/${encodeURIComponent(id)}`;
export const loansApi = {
  list: (opts?: Bg) => apiRequest<LoansResponse>('/api/loans', opts),
  detail: (id: string, opts?: Bg) => apiRequest<LoanDetail>(loan(id), opts),
  preview: (body: LoanPreviewRequest, opts?: Bg) => apiRequest<LoanPreviewResponse>('/api/loans/preview', { method: 'POST', body, ...opts }),
  create: (body: CreateLoanRequest) => apiRequest<LoanDetail>('/api/loans', { method: 'POST', body }),
  update: (id: string, body: UpdateLoanRequest) => apiRequest<LoanDetail>(loan(id), { method: 'PATCH', body }),
  prepayPreview: (id: string, body: Omit<CreateLoanPrepaymentRequest, 'dry_run'>, opts?: Bg) =>
    apiRequest<{ schedule: LoanScheduleRow[]; outstanding: string }>(`${loan(id)}/prepayments`, { method: 'POST', body: { ...body, dry_run: true }, ...opts }),
  prepay: (id: string, body: Omit<CreateLoanPrepaymentRequest, 'dry_run'>) => apiRequest<LoanDetail>(`${loan(id)}/prepayments`, { method: 'POST', body }),
  reconcile: (id: string, body: CreateLoanReconciliationRequest) => apiRequest<LoanDetail>(`${loan(id)}/reconciliations`, { method: 'POST', body }),
  export: (id: string) => apiDownload(`${loan(id)}/export`, 'prestamo.xlsx'),
  // Fase 9-2 — lista completa (recibidos y otorgados), otorgados y simulador de crédito.
  exportList: () => apiDownload('/api/loans/export', 'prestamos.xlsx'),
  simulateCredit: (body: CreditSimulationRequest, opts?: Bg) =>
    apiRequest<CreditSimulationResponse>('/api/loans/simulate', { method: 'POST', body, ...opts }),
  givenList: (opts?: Bg) => apiRequest<LoansGivenResponse>('/api/loans/given', opts),
  givenCreate: (body: CreateLoanGivenRequest) => apiRequest<LoanGiven>('/api/loans/given', { method: 'POST', body }),
  givenUpdate: (id: string, body: UpdateLoanGivenRequest) => apiRequest<LoanGiven>(given(id), { method: 'PATCH', body }),
  givenCollect: (id: string, body: CreateLoanCollectionRequest) => apiRequest<LoanGiven>(`${given(id)}/collections`, { method: 'POST', body }),
  givenCollectRest: (id: string, body: CollectLoanGivenRequest) => apiRequest<LoanGiven>(`${given(id)}/collect`, { method: 'POST', body }),
  givenCancel: (id: string, body: CancelLoanGivenRequest) => apiRequest<LoanGiven>(`${given(id)}/cancel`, { method: 'POST', body }),
};
const given = (id: string) => `/api/loans/given/${encodeURIComponent(id)}`;

// Fase 10a-1 — inversiones a plazo y tasas de ISR por ejercicio.
const term = (id: string) => `/api/investments/${encodeURIComponent(id)}`;
export type TermListStatus = TermStatusFilter;
export const investmentsApi = {
  list: (status: TermListStatus = 'all', opts?: Bg) => apiRequest<TermInvestmentsResponse>(`/api/investments?status=${status}`, opts),
  quote: (body: QuoteTermInvestmentRequest, opts?: Bg) => apiRequest<TermQuoteResponse>('/api/investments/quote', { method: 'POST', body, ...opts }),
  create: (body: CreateTermInvestmentRequest) => apiRequest<TermInvestment>('/api/investments', { method: 'POST', body }),
  detail: (id: string, opts?: Bg) => apiRequest<TermInvestment>(term(id), opts),
  update: (id: string, body: UpdateTermInvestmentRequest) => apiRequest<TermInvestment>(term(id), { method: 'PATCH', body }),
  remove: (id: string) => apiRequest<void>(term(id), { method: 'DELETE' }),
  settle: (id: string, body: SettleTermInvestmentRequest) => apiRequest<TermInvestment>(`${term(id)}/settle`, { method: 'POST', body }),
  reinvest: (id: string, body: ReinvestTermInvestmentRequest) => apiRequest<TermInvestment>(`${term(id)}/reinvest`, { method: 'POST', body }),
  exportList: () => apiDownload('/api/investments/export', 'inversiones.xlsx'),
  isrRates: (opts?: Bg) => apiRequest<IsrRatesResponse>('/api/investments/isr-rates', opts),
  upsertIsrRate: (year: number, rate: number) => apiRequest<IsrRatesResponse>(`/api/investments/isr-rates/${year}`, { method: 'PUT', body: { rate } }),
  deleteIsrRate: (year: number) => apiRequest<IsrRatesResponse>(`/api/investments/isr-rates/${year}`, { method: 'DELETE' }),
};

// ── Fase 10a-2: inmuebles, avalúos, contratos de renta y depósitos en garantía ──
const prop = (id: string) => `/api/properties/${encodeURIComponent(id)}`;
const rc = (id: string) => `/api/rental-contracts/${encodeURIComponent(id)}`;
export const propertiesApi = {
  list: (opts?: Bg) => apiRequest<PropertiesResponse>('/api/properties', opts),
  detail: (id: string, period: { from?: string; to?: string } = {}, opts?: Bg) => {
    const p = new URLSearchParams();
    if (period.from) p.set('from', period.from);
    if (period.to) p.set('to', period.to);
    const qs = p.toString();
    return apiRequest<PropertyDetailResponse>(`${prop(id)}${qs ? `?${qs}` : ''}`, opts);
  },
  create: (body: CreatePropertyRequest) => apiRequest<PropertyDetailResponse>('/api/properties', { method: 'POST', body }),
  update: (id: string, body: UpdatePropertyRequest) => apiRequest<PropertyDetailResponse>(prop(id), { method: 'PATCH', body }),
  remove: (id: string) => apiRequest<void>(prop(id), { method: 'DELETE' }),
  addValuation: (id: string, body: CreateValuationRequest) => apiRequest<PropertyDetailResponse>(`${prop(id)}/valuations`, { method: 'POST', body }),
  removeValuation: (id: string, valuationId: string) =>
    apiRequest<PropertyDetailResponse>(`${prop(id)}/valuations/${encodeURIComponent(valuationId)}`, { method: 'DELETE' }),
  sell: (id: string, body: SellPropertyRequest) => apiRequest<PropertyDetailResponse>(`${prop(id)}/sell`, { method: 'POST', body }),
  createContract: (id: string, body: CreateRentalContractRequest) => apiRequest<PropertyDetailResponse>(`${prop(id)}/contracts`, { method: 'POST', body }),
  updateContract: (id: string, body: UpdateRentalContractRequest) => apiRequest<PropertyDetailResponse>(rc(id), { method: 'PATCH', body }),
  endContract: (id: string, body: EndRentalContractRequest) => apiRequest<PropertyDetailResponse>(`${rc(id)}/end`, { method: 'POST', body }),
  receiveDeposit: (id: string, body: ReceiveDepositRequest) => apiRequest<PropertyDetailResponse>(`${rc(id)}/deposit/receive`, { method: 'POST', body }),
  returnDeposit: (id: string, body: ReturnDepositRequest) => apiRequest<PropertyDetailResponse>(`${rc(id)}/deposit/return`, { method: 'POST', body }),
  linkLoan: (loanId: string, body: LinkLoanPropertyRequest) =>
    apiRequest<{ loan_id: string; property_id: string | null }>(`/api/loans/${encodeURIComponent(loanId)}/property`, { method: 'PUT', body }),
  exportAll: () => apiDownload('/api/properties/export', 'inmuebles.xlsx'),
};

// ── Fase 10b: bolsa (casas de bolsa, instrumentos, operaciones, dividendos y precios) ──
const brk = (id: string) => `/api/brokers/${encodeURIComponent(id)}`;
const enc = encodeURIComponent;
export const brokersApi = {
  list: (opts?: Bg) => apiRequest<BrokersResponse>('/api/brokers', opts),
  detail: (id: string, opts?: Bg) => apiRequest<BrokerDetailResponse>(brk(id), opts),
  create: (body: CreateBrokerRequest) => apiRequest<BrokerDetailResponse>('/api/brokers', { method: 'POST', body }),
  update: (id: string, body: UpdateBrokerRequest) => apiRequest<BrokerDetailResponse>(brk(id), { method: 'PATCH', body }),
  remove: (id: string) => apiRequest<{ archived: boolean }>(brk(id), { method: 'DELETE' }),
  deposit: (id: string, body: BrokerDepositRequest) => apiRequest<BrokerMutationResponse>(`${brk(id)}/deposit`, { method: 'POST', body }),
  withdraw: (id: string, body: BrokerWithdrawalRequest) => apiRequest<BrokerMutationResponse>(`${brk(id)}/withdraw`, { method: 'POST', body }),
  trade: (id: string, body: CreateTradeRequest) => apiRequest<BrokerMutationResponse>(`${brk(id)}/trades`, { method: 'POST', body }),
  dividend: (id: string, body: CreateDividendRequest) => apiRequest<BrokerMutationResponse>(`${brk(id)}/dividends`, { method: 'POST', body }),
  removeCashMovement: (id: string) => apiRequest<BrokerMutationResponse>(`/api/broker-cash-movements/${enc(id)}`, { method: 'DELETE' }),
  removeTrade: (id: string) => apiRequest<BrokerMutationResponse>(`/api/trades/${enc(id)}`, { method: 'DELETE' }),
  removeDividend: (id: string) => apiRequest<BrokerMutationResponse>(`/api/dividends/${enc(id)}`, { method: 'DELETE' }),
  createInstrument: (body: CreateInstrumentRequest) => apiRequest<InstrumentDto>('/api/instruments', { method: 'POST', body }),
  updateInstrument: (id: string, body: UpdateInstrumentRequest) => apiRequest<InstrumentDto>(`/api/instruments/${enc(id)}`, { method: 'PATCH', body }),
  removeInstrument: (id: string) => apiRequest<void>(`/api/instruments/${enc(id)}`, { method: 'DELETE' }),
  setPrice: (instrumentId: string, body: SetInstrumentPriceRequest) => apiRequest<InstrumentPriceDto>(`/api/instruments/${enc(instrumentId)}/prices`, { method: 'POST', body }),
  removePrice: (id: string) => apiRequest<void>(`/api/instrument-prices/${enc(id)}`, { method: 'DELETE' }),
  exportAll: () => apiDownload('/api/brokers/export', 'bolsa.xlsx'),
  // Fase 10b-1: dividendos esperados.
  expectedDividends: (opts?: Bg) => apiRequest<ExpectedDividendsResponse>('/api/brokers/expected-dividends', opts),
  confirmExpected: (id: string, body: ConfirmExpectedDividendRequest) => apiRequest<ExpectedDividendResolutionResponse>(`${brk(id)}/expected-dividends/confirm`, { method: 'POST', body }),
  skipExpected: (id: string, body: SkipExpectedDividendRequest) => apiRequest<ExpectedDividendResolutionResponse>(`${brk(id)}/expected-dividends/skip`, { method: 'POST', body }),
};

// Fase 11-1 — ingresos extra: clientes, trabajos, cobros y registro rápido.
const job = (id: string) => `/api/jobs/${enc(id)}`;
export type JobListStatus = JobStatusFilter;
// Fase 11-2: filtros por tipo y origen ('' = sin origen).
export interface JobListFilters {
  kind?: JobKind;
  origin?: string;
}
const jobFiltersQs = (f: JobListFilters) =>
  `${f.kind ? `&kind=${f.kind}` : ''}${f.origin !== undefined ? `&origin=${encodeURIComponent(f.origin)}` : ''}`;
export const jobsApi = {
  list: (status: JobListStatus = 'all', opts?: Bg, filters: JobListFilters = {}) => apiRequest<JobsResponse>(`/api/jobs?status=${status}${jobFiltersQs(filters)}`, opts),
  detail: (id: string, opts?: Bg) => apiRequest<JobDetail>(job(id), opts),
  create: (body: CreateJobRequest) => apiRequest<JobDetail>('/api/jobs', { method: 'POST', body }),
  update: (id: string, body: UpdateJobRequest) => apiRequest<JobDetail>(job(id), { method: 'PATCH', body }),
  cancel: (id: string, body: CancelJobRequest) => apiRequest<JobDetail>(`${job(id)}/cancel`, { method: 'POST', body }),
  remove: (id: string) => apiRequest<{ message: string }>(job(id), { method: 'DELETE' }),
  addPayment: (id: string, body: CreateJobPaymentRequest) => apiRequest<JobDetail>(`${job(id)}/payments`, { method: 'POST', body }),
  removePayment: (id: string, paymentId: string) => apiRequest<JobDetail>(`${job(id)}/payments/${enc(paymentId)}`, { method: 'DELETE' }),
  // Fase 12-1: devolución de un trabajo o venta cobrado (y borrarla para corregir).
  addRefund: (id: string, body: CreateJobRefundRequest) => apiRequest<JobDetail>(`${job(id)}/refunds`, { method: 'POST', body }),
  removeRefund: (id: string, refundId: string) => apiRequest<JobDetail>(`${job(id)}/refunds/${enc(refundId)}`, { method: 'DELETE' }),
  quickSale: (body: QuickSaleRequest) => apiRequest<JobDetail>('/api/jobs/quick-sale', { method: 'POST', body }),
  exportAll: (filters: JobListFilters = {}) => apiDownload(`/api/jobs/export?status=all${jobFiltersQs(filters)}`, 'ingresos_extra.xlsx'),
  clients: (opts?: Bg) => apiRequest<ClientsResponse>('/api/clients', opts),
  createClient: (body: CreateClientRequest) => apiRequest<Client>('/api/clients', { method: 'POST', body }),
  updateClient: (id: string, body: UpdateClientRequest) => apiRequest<Client>(`/api/clients/${enc(id)}`, { method: 'PATCH', body }),
  removeClient: (id: string) => apiRequest<{ message: string }>(`/api/clients/${enc(id)}`, { method: 'DELETE' }),
};
