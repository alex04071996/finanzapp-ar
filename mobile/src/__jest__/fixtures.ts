import type {
  BrokersResponse,
  BudgetLine,
  BudgetMonthResponse,
  CreditCard,
  CreditCycleWithBalance,
  DebitAccount,
  DebitTransaction,
  ExpectedDividendsResponse,
  InstanceConfig,
  JobDetail,
  JobsResponse,
  ClientsResponse,
  LoanDetail,
  LoansGivenResponse,
  LoansResponse,
  PaginatedResponse,
  PendingOccurrencesResponse,
  PlansResponse,
  PropertiesResponse,
  RecurringTemplate,
  SecurityQuestionsStatus,
  TermInvestment,
  TermInvestmentsResponse,
  UnreadNotificationsResponse,
} from '@finanzapp/contracts';

// ─────────────────────────────────────────────────────────────────────────
// Fix EXPO-1 — datos FICTICIOS (tipados con el contrato) para la prueba de
// navegación con las rutas reales (navigation.jest.tsx): un elemento por sección,
// para abrir su raíz y su pantalla de detalle. Clave = ruta del API (sin query).
// ─────────────────────────────────────────────────────────────────────────

const AT = '2026-11-01T12:00:00.000Z';
const ACC = { id: 'a1', name: 'Cuenta Prueba', archived: false };

export const IDS = { card: 'c1', account: 'a1', loan: 'l1', investment: 'i1', template: 't1', due: '2026-11-28', job: 'j1' };

const card: CreditCard = {
  id: IDS.card,
  name: 'Tarjeta Prueba',
  cut_off_day: 10,
  payment_due_day: 30,
  reminder_days_before: 3,
  cashback_balance: '0.00',
  created_at: AT,
  current_cycle: { cycle_id: 'cy1', end_date: '2026-12-10', payment_due: '2026-12-30', total_charged: '250.00' },
  archived_at: null,
};

const cycle: CreditCycleWithBalance = {
  id: 'cy1',
  card_id: IDS.card,
  start_date: '2026-11-11',
  end_date: '2026-12-10',
  payment_due: '2026-12-30',
  total_charged: '250.00',
  total_paid: '0.00',
  status: 'open',
  closed_at: null,
  transactions: [
    {
      id: 'ct1',
      card_id: IDS.card,
      cycle_id: 'cy1',
      amount: '250.00',
      description: 'Compra de prueba',
      transaction_date: '2026-11-20',
      is_installment: false,
      total_installments: null,
      installments_remaining: null,
      installment_amount: null,
      has_cashback: false,
      cashback_percentage: null,
      cashback_amount: null,
      category: 'SUPERMERCADO',
      created_at: AT,
    },
  ],
  near_cutoff_warning: false,
  deuda_ciclo_anterior: '0.00',
  ciclo_anterior_id: null,
  ciclo_anterior_payment_due: null,
  deuda_ciclo_actual: '250.00',
  deuda_total: '250.00',
  current_cycle_id: 'cy1',
  near_cutoff_transactions: [],
  active_installment_plans: [],
};

const account: DebitAccount = {
  id: IDS.account,
  name: 'Cuenta Prueba',
  type: 'cash',
  current_balance: '1000.00',
  is_sub_account: false,
  parent_id: null,
  created_at: AT,
  updated_at: AT,
  investment_config: null,
  sub_account: null,
  total_balance: '1000.00',
  archived_at: null,
};

const debitTxs: PaginatedResponse<DebitTransaction> = {
  total: 1,
  limit: 30,
  offset: 0,
  items: [
    {
      id: 'dt1',
      account_id: IDS.account,
      type: 'expense',
      amount: '120.00',
      description: 'Gasto de prueba',
      transaction_date: '2026-11-25',
      created_at: AT,
      operation_id: null,
      credit_card_id: null,
      category: 'RESTAURANTES_CAFES',
    },
  ],
};

const loan: LoanDetail = {
  id: IDS.loan,
  kind: 'personal',
  lender: 'Banco Prueba',
  principal: '10000.00',
  annual_rate: '24.00',
  term_payments: 12,
  frequency: 'monthly',
  vat_on_interest: true,
  first_payment_date: '2026-12-15',
  disbursement_date: '2026-11-15',
  account: ACC,
  register_disbursement: false,
  status: 'active',
  note: null,
  outstanding: '10000.00',
  paid_principal: '0.00',
  paid_interest: '0.00',
  paid_vat: '0.00',
  payments_made: 0,
  payments_left: 12,
  current_payment: '960.00',
  next_due: '2026-12-15',
  last_due: '2027-11-15',
  template_id: null,
  property_id: null,
  paid_off_at: null,
  created_at: AT,
  schedule: [
    { number: 1, due_date: '2026-12-15', payment: '960.00', principal: '760.00', interest: '200.00', vat: '0.00', balance: '9240.00', paid: false },
  ],
  payments: [],
  prepayments: [],
  reconciliations: [],
};

const loans: LoansResponse = { items: [loan], totals: { outstanding: '10000.00', payment_this_month: '960.00', next_due: '2026-12-15' } };
const loansGiven: LoansGivenResponse = { items: [], totals: { receivable: '0.00', active_count: 0 } };

const investment: TermInvestment = {
  id: IDS.investment,
  institution: 'Casa Prueba',
  name: 'Pagaré de prueba',
  type: 'AL_VENCIMIENTO',
  amount: '5000.00',
  titles: null,
  face_value: null,
  annual_rate: '10.00',
  day_basis: 360,
  start_date: '2026-11-01',
  maturity_date: '2027-01-30',
  days_to_maturity: 60,
  source_account: ACC,
  outflow_recorded: true,
  status: 'active',
  overdue: false,
  isr_rates_applied: [{ year: 2026, rate: '0.50', assumed: false }],
  estimate: {
    days_total: 90,
    days_elapsed: 30,
    gross_interest: '125.00',
    isr: '6.16',
    isr_segments: [{ year: 2026, days: 90, rate: '0.50', amount: '6.16', assumed: false }],
    net_interest: '118.84',
    expected_total: '5118.84',
    accrued_gross: '41.67',
    accrued_isr: '2.05',
    accrued_net: '39.62',
  },
  closed_at: null,
  received_amount: null,
  payout_account: null,
  result: null,
  renewed_from_id: null,
  renewed_to_id: null,
  has_movements: true,
  note: null,
  created_at: AT,
};

const investments: TermInvestmentsResponse = {
  items: [investment],
  totals: { term: '5000.00', accrued_net_estimate: '39.62', active_count: 1, overdue_count: 0 },
};

const properties: PropertiesResponse = {
  items: [],
  totals: { value: '0.00', loans_outstanding: '0.00', equity: '0.00', deposits_held: '0.00', active_count: 0 },
};

const brokers: BrokersResponse = {
  items: [],
  positions: [],
  instruments: [],
  totals: {
    cash: '0.00',
    positions_value: '0.00',
    total: '0.00',
    dividends_pending: '0.00',
    realized_gain: '0.00',
    unrealized_gain: '0.00',
    oldest_price_date: null,
    unpriced_count: 0,
  },
  provider: { id: 'manual', active: false, last_run: null },
};

const template: RecurringTemplate = {
  id: IDS.template,
  kind: 'debit_expense',
  account: ACC,
  to_account: null,
  card: null,
  plan: null,
  loan: null,
  rental: null,
  description: 'Internet de prueba',
  amount: '500.00',
  category: 'HOGAR_SERVICIOS',
  cashback_percentage: null,
  mode: 'confirm',
  status: 'active',
  paused_reason: null,
  next_dates: ['2026-12-28'],
  pending_count: 1,
  created_at: AT,
  updated_at: AT,
  frequency: 'monthly',
  interval_months: null,
  start_date: '2026-10-28',
  end_type: 'none',
  end_date: null,
  max_occurrences: null,
};

const occurrences: PendingOccurrencesResponse = {
  items: [
    {
      id: 'o1',
      template_id: IDS.template,
      due_date: IDS.due,
      status: 'por_confirmar',
      amount: null,
      movement_date: null,
      resolved_at: null,
      failure: null,
      movement: null,
      contribution_id: null,
      template,
    },
  ],
};

const expectedDividends: ExpectedDividendsResponse = { pending: [], upcoming: [] };

const line = (over: Partial<BudgetLine>): BudgetLine => ({
  key: 'GLOBAL',
  limit: '8000.00',
  limit_source: 'base',
  base_limit: '8000.00',
  spent: '2000.00',
  committed: '500.00',
  committed_estimated: '0.00',
  available: '6000.00',
  pct_used: 25,
  pct_with_committed: 31.3,
  status: 'ok',
  ...over,
});

const budget: BudgetMonthResponse = {
  month: '2026-12',
  current_month: '2026-12',
  editable: true,
  has_limits: true,
  global: line({}),
  categories: [line({ key: 'SUPERMERCADO', limit: '3000.00', base_limit: '3000.00', spent: '1200.00', available: '1800.00', pct_used: 40, pct_with_committed: 40 })],
  unlimited: [],
  committed_items: [],
  unestimated: [],
};

const plans: PlansResponse = {
  items: [
    {
      id: 'p1',
      kind: 'saving',
      name: 'Meta de prueba',
      target_amount: '20000.00',
      target_date: '2027-06-30',
      priority: 1,
      status: 'active',
      note: null,
      saved: '5000.00',
      remaining: '15000.00',
      pct: 25,
      suggestion: { pace: 'on_track', monthly: '2500.00', fortnightly: '1250.00', months_left: 6, fortnights_left: 12, estimated_month: null, avg_monthly_last3: null },
      movement: null,
      contributions_count: 2,
      recurring_template_ids: [],
      completed_at: null,
      cancelled_at: null,
      created_at: AT,
    },
  ],
  summary: { debit_balance: '1000.00', reserved: '5000.00', available_uncommitted: '-4000.00', overcommitted: true },
};

const config: InstanceConfig = {
  timezone: 'America/Mexico_City',
  currency: 'MXN',
  locale: 'es-MX',
  password_is_default: false,
  reauth_timeout_minutes: 0,
};
// Fase 12-1: sin leer vacío + una leída en el historial.
const unread: UnreadNotificationsResponse = {
  count: 0,
  notifications: [],
  history: [
    {
      id: 'n-read-1', type: 'dividend_due', title: 'Dividendo esperado: WALMEX*', message: 'Casa A: estimado $37.50.',
      scheduled_for: '2026-11-15T14:00:00.000Z', sent_at: '2026-11-15T14:00:00.000Z', read_at: '2026-11-16T10:00:00.000Z',
      reference_id: 'b1:i1:2026-11', reference_type: 'broker_dividend', created_at: '2026-11-15T14:00:00.000Z',
    },
  ],
};
const securityStatus: SecurityQuestionsStatus = { configured: true };

// Fase 11-1 — un trabajo abierto con factura y un cobro.
const job: JobDetail = {
  id: IDS.job,
  client: { id: 'cl1', name: 'Cliente Prueba' },
  description: 'Trabajo de prueba',
  kind: 'service',
  origin: null,
  agreed_amount: '23200.00',
  invoiced: true,
  income_category: 'TRABAJO_INDEPENDIENTE',
  date: '2026-10-05',
  status: 'open',
  note: null,
  covered: '11600.00',
  receivable: '11600.00',
  written_off: null,
  received: '9533.33',
  income: '9000.00',
  vat_payable: '533.33',
  costs: '0.00',
  net_profit: '9000.00',
  payments_count: 1,
  next_expected: { due_date: '2027-01-15', remaining: '11600.00', overdue: false },
  expected_payments: [
    { id: 'e1', due_date: '2026-10-15', amount: '11600.00', remaining: '0.00', overdue: false },
    { id: 'e2', due_date: '2027-01-15', amount: '11600.00', remaining: '11600.00', overdue: false },
  ],
  collected_at: null,
  cancelled_at: null,
  created_at: AT,
  payments: [
    {
      id: 'jp1', date: '2026-10-15', account: ACC, net_amount: '9533.33', covered: '11600.00', vat_payable: '533.33', income: '9000.00', description: 'Cobro: Trabajo de prueba',
      breakdown: { subtotal: '10000.00', vat: '1600.00', isr_withheld: '1000.00', vat_withheld: '1066.67' }, created_at: AT,
    },
  ],
  cost_items: [],
};
const jobs: JobsResponse = { items: [job], totals: { receivable: '11600.00', open_count: 1, overdue_count: 0 }, origins: ['Mercado Libre', 'Facebook'] };
const clients: ClientsResponse = { items: [{ id: 'cl1', name: 'Cliente Prueba', note: null, jobs_count: 1, open_count: 1, receivable: '11600.00', created_at: AT }] };

export const API: Record<string, unknown> = {
  '/api/config': config,
  '/api/notifications': unread,
  '/api/auth/security-questions/status': securityStatus,
  '/api/credit/cards': [card],
  [`/api/credit/cards/${IDS.card}`]: card,
  [`/api/credit/cards/${IDS.card}/cycles/current`]: cycle,
  '/api/debit/accounts': [account],
  [`/api/debit/accounts/${IDS.account}`]: account,
  '/api/debit/transactions': debitTxs,
  '/api/loans': loans,
  [`/api/loans/${IDS.loan}`]: loan,
  '/api/loans/given': loansGiven,
  '/api/investments': investments,
  [`/api/investments/${IDS.investment}`]: investment,
  '/api/properties': properties,
  '/api/brokers': brokers,
  '/api/brokers/expected-dividends': expectedDividends,
  '/api/recurring/occurrences': occurrences,
  '/api/budget': budget,
  '/api/plans': plans,
  '/api/jobs': jobs,
  [`/api/jobs/${IDS.job}`]: job,
  '/api/clients': clients,
};
