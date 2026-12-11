-- ─────────────────────────────────────────────────────────────────────────
-- FinanzApp — migración BASE (Fase 13-1): el esquema completo de la v1.27.0 en una sola
-- migración, sin datos. Generada con pg_dump --schema-only del esquema real (incluye los
-- CHECK, triggers e índices escritos a mano que Prisma no modela). Una instalación nueva
-- parte de aquí; las 34 migraciones históricas viven fuera del código.
-- Una instancia existente NO la ejecuta: se marca como aplicada tras comprobar que su
-- esquema es idéntico (procedimiento de la instancia).
-- ─────────────────────────────────────────────────────────────────────────


CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;

CREATE TYPE public."AccountType" AS ENUM (
    'cash',
    'investment'
);

CREATE TYPE public."BrokerCashKind" AS ENUM (
    'opening',
    'deposit',
    'withdrawal'
);

CREATE TYPE public."CreditAdjustmentKind" AS ENUM (
    'charge',
    'credit'
);

CREATE TYPE public."CreditAdjustmentReason" AS ENUM (
    'interest',
    'fee',
    'tax',
    'bonus',
    'other'
);

CREATE TYPE public."CycleStatus" AS ENUM (
    'open',
    'awaiting_close',
    'closed'
);

CREATE TYPE public."DebitTxType" AS ENUM (
    'deposit',
    'expense',
    'interest',
    'transfer_in',
    'transfer_out',
    'credit_payment',
    'loan_disbursement',
    'loan_payment',
    'loan_given',
    'loan_collection',
    'term_open',
    'term_close',
    'property_purchase',
    'property_sale',
    'security_deposit_in',
    'security_deposit_out',
    'broker_deposit',
    'broker_withdrawal',
    'credit_payment_reversal',
    'job_refund'
);

CREATE TYPE public."DeviceType" AS ENUM (
    'mobile',
    'web'
);

CREATE TYPE public."DifferenceType" AS ENUM (
    'unregistered_expense',
    'unregistered_deposit',
    'undefined'
);

CREATE TYPE public."IncomeCategory" AS ENUM (
    'NOMINA',
    'TRABAJO_INDEPENDIENTE',
    'REEMBOLSO',
    'VENTA',
    'REGALO',
    'OTRO_INGRESO',
    'RENTAS'
);

CREATE TYPE public."InstrumentMarket" AS ENUM (
    'BMV',
    'BIVA',
    'SIC'
);

CREATE TYPE public."InstrumentType" AS ENUM (
    'stock',
    'etf',
    'fibra',
    'other'
);

CREATE TYPE public."JobKind" AS ENUM (
    'service',
    'item'
);

CREATE TYPE public."JobStatus" AS ENUM (
    'open',
    'collected',
    'cancelled'
);

CREATE TYPE public."LoanFrequency" AS ENUM (
    'monthly',
    'semimonthly'
);

CREATE TYPE public."LoanGivenStatus" AS ENUM (
    'active',
    'collected',
    'cancelled'
);

CREATE TYPE public."LoanKind" AS ENUM (
    'personal',
    'auto',
    'mortgage',
    'payroll',
    'informal'
);

CREATE TYPE public."LoanStatus" AS ENUM (
    'active',
    'paid_off'
);

CREATE TYPE public."NotificationType" AS ENUM (
    'credit_payment_reminder',
    'monthly_cut_reminder',
    'cut_off_proximity_check',
    'sub_account_created',
    'post_payment_reconciliation',
    'security_setup_required',
    'recurring_auto_failed',
    'recurring_paused',
    'budget_threshold',
    'term_investment_maturity',
    'dividend_due',
    'price_sync_failed',
    'job_payment_due',
    'recurring_suggestions'
);

CREATE TYPE public."OccurrenceStatus" AS ENUM (
    'por_confirmar',
    'confirmada',
    'omitida',
    'registrada_auto'
);

CREATE TYPE public."PaymentFrequency" AS ENUM (
    'daily',
    'monthly',
    'quarterly',
    'four_monthly',
    'semi_annual'
);

CREATE TYPE public."PeriodStatus" AS ENUM (
    'open',
    'closed'
);

CREATE TYPE public."PlanKind" AS ENUM (
    'saving',
    'purchase'
);

CREATE TYPE public."PlanStatus" AS ENUM (
    'active',
    'done',
    'cancelled'
);

CREATE TYPE public."PriceSource" AS ENUM (
    'manual',
    'provider'
);

CREATE TYPE public."PropertyStatus" AS ENUM (
    'active',
    'sold'
);

CREATE TYPE public."PropertyType" AS ENUM (
    'casa',
    'departamento',
    'terreno',
    'local',
    'otro'
);

CREATE TYPE public."RecurringEndType" AS ENUM (
    'none',
    'date',
    'count'
);

CREATE TYPE public."RecurringFrequency" AS ENUM (
    'weekly',
    'biweekly',
    'semimonthly',
    'monthly',
    'bimonthly',
    'every_n_months',
    'yearly'
);

CREATE TYPE public."RecurringKind" AS ENUM (
    'debit_expense',
    'debit_deposit',
    'credit_purchase',
    'transfer',
    'plan_contribution',
    'loan_payment'
);

CREATE TYPE public."RecurringMode" AS ENUM (
    'confirm',
    'auto'
);

CREATE TYPE public."RecurringStatus" AS ENUM (
    'active',
    'paused'
);

CREATE TYPE public."RentalContractStatus" AS ENUM (
    'active',
    'ended'
);

CREATE TYPE public."SnapshotSource" AS ENUM (
    'auto',
    'late',
    'reconstructed'
);

CREATE TYPE public."TermInvestmentStatus" AS ENUM (
    'active',
    'matured',
    'withdrawn'
);

CREATE TYPE public."TermInvestmentType" AS ENUM (
    'AL_VENCIMIENTO',
    'DESCUENTO'
);

CREATE TYPE public."TradeSide" AS ENUM (
    'buy',
    'sell'
);

CREATE TYPE public."TransactionCategory" AS ENUM (
    'SUPERMERCADO',
    'RESTAURANTES_CAFES',
    'TRANSPORTE',
    'SALUD_FARMACIA',
    'ENTRETENIMIENTO',
    'SUSCRIPCIONES',
    'HOGAR_SERVICIOS',
    'ROPA_CALZADO',
    'TECNOLOGIA',
    'VIAJES',
    'EDUCACION',
    'DEPORTES_BIENESTAR',
    'INVERSION_AHORRO',
    'TRANSFERENCIA',
    'COMISIONES_INTERESES',
    'OTROS'
);

CREATE TYPE public."ValuationSource" AS ENUM (
    'appraisal',
    'own_estimate'
);

CREATE FUNCTION public.loan_given_collections_fill_user() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."user_id" IS NULL THEN
    SELECT g."user_id" INTO NEW."user_id" FROM "loans_given" g WHERE g."id" = NEW."loan_given_id";
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION public.monthly_reconciliation_fill_user() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."user_id" IS NULL THEN
    SELECT p."user_id" INTO NEW."user_id" FROM "monthly_periods" p WHERE p."id" = NEW."period_id";
  END IF;
  RETURN NEW;
END $$;

CREATE TABLE public.broker_cash_movements (
    id text NOT NULL,
    user_id text NOT NULL,
    broker_id text NOT NULL,
    kind public."BrokerCashKind" NOT NULL,
    date date NOT NULL,
    amount numeric(14,4) NOT NULL,
    yield_part numeric(14,4) DEFAULT 0 NOT NULL,
    account_id text,
    operation_id uuid,
    note character varying(255),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT broker_cash_movements_chk CHECK (((amount > (0)::numeric) AND (yield_part >= (0)::numeric) AND (yield_part <= amount) AND ((kind = 'withdrawal'::public."BrokerCashKind") OR (yield_part = (0)::numeric)) AND ((kind = 'opening'::public."BrokerCashKind") = (account_id IS NULL)) AND ((kind = 'opening'::public."BrokerCashKind") = (operation_id IS NULL))))
);

CREATE TABLE public.brokers (
    id text NOT NULL,
    user_id text NOT NULL,
    name character varying(120) NOT NULL,
    cash_balance numeric(16,4) DEFAULT 0 NOT NULL,
    archived_at timestamp(3) without time zone,
    note character varying(500),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT brokers_cash_chk CHECK (((cash_balance >= (0)::numeric) AND (length(btrim((name)::text)) > 0)))
);

CREATE TABLE public.budget_alerts_sent (
    id text NOT NULL,
    user_id text NOT NULL,
    month date NOT NULL,
    key character varying(40) NOT NULL,
    level character varying(8) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT budget_alerts_sent_level_check CHECK (((level)::text = ANY (ARRAY[('p80'::character varying)::text, ('p100'::character varying)::text, ('over'::character varying)::text])))
);

CREATE TABLE public.budget_limits (
    id text NOT NULL,
    user_id text NOT NULL,
    key character varying(40) NOT NULL,
    from_month date NOT NULL,
    amount numeric(12,2),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT budget_limits_amount_check CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT budget_limits_key_check CHECK (((key)::text = ANY (ARRAY[('GLOBAL'::character varying)::text, ('SUPERMERCADO'::character varying)::text, ('RESTAURANTES_CAFES'::character varying)::text, ('TRANSPORTE'::character varying)::text, ('SALUD_FARMACIA'::character varying)::text, ('ENTRETENIMIENTO'::character varying)::text, ('SUSCRIPCIONES'::character varying)::text, ('HOGAR_SERVICIOS'::character varying)::text, ('ROPA_CALZADO'::character varying)::text, ('TECNOLOGIA'::character varying)::text, ('VIAJES'::character varying)::text, ('EDUCACION'::character varying)::text, ('DEPORTES_BIENESTAR'::character varying)::text, ('INVERSION_AHORRO'::character varying)::text, ('TRANSFERENCIA'::character varying)::text, ('COMISIONES_INTERESES'::character varying)::text, ('OTROS'::character varying)::text]))),
    CONSTRAINT budget_limits_month_check CHECK ((EXTRACT(day FROM from_month) = (1)::numeric))
);

CREATE TABLE public.budget_month_overrides (
    id text NOT NULL,
    user_id text NOT NULL,
    key character varying(40) NOT NULL,
    month date NOT NULL,
    amount numeric(12,2) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT budget_month_overrides_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT budget_month_overrides_key_check CHECK (((key)::text = ANY (ARRAY[('GLOBAL'::character varying)::text, ('SUPERMERCADO'::character varying)::text, ('RESTAURANTES_CAFES'::character varying)::text, ('TRANSPORTE'::character varying)::text, ('SALUD_FARMACIA'::character varying)::text, ('ENTRETENIMIENTO'::character varying)::text, ('SUSCRIPCIONES'::character varying)::text, ('HOGAR_SERVICIOS'::character varying)::text, ('ROPA_CALZADO'::character varying)::text, ('TECNOLOGIA'::character varying)::text, ('VIAJES'::character varying)::text, ('EDUCACION'::character varying)::text, ('DEPORTES_BIENESTAR'::character varying)::text, ('INVERSION_AHORRO'::character varying)::text, ('TRANSFERENCIA'::character varying)::text, ('COMISIONES_INTERESES'::character varying)::text, ('OTROS'::character varying)::text]))),
    CONSTRAINT budget_month_overrides_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric))
);

CREATE TABLE public.cashback_adjustments (
    id text NOT NULL,
    card_id text NOT NULL,
    previous_balance numeric(12,2) NOT NULL,
    new_balance numeric(12,2) NOT NULL,
    adjustment_amount numeric(12,2) NOT NULL,
    note character varying(150),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    user_id text NOT NULL
);

CREATE TABLE public.cashback_redemptions (
    id text NOT NULL,
    card_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    description character varying(255) NOT NULL,
    redeemed_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    user_id text NOT NULL
);

CREATE TABLE public.client_errors (
    id text NOT NULL,
    user_id text NOT NULL,
    client_id uuid NOT NULL,
    occurred_at timestamp(3) with time zone NOT NULL,
    received_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    message character varying(500) NOT NULL,
    stack character varying(4000),
    component_stack character varying(2000),
    screen character varying(200),
    app_version character varying(20) NOT NULL,
    platform character varying(10) NOT NULL,
    fatal boolean DEFAULT false NOT NULL,
    source character varying(10) NOT NULL,
    CONSTRAINT client_errors_platform_check CHECK (((platform)::text = ANY (ARRAY[('android'::character varying)::text, ('web'::character varying)::text]))),
    CONSTRAINT client_errors_source_check CHECK (((source)::text = ANY (ARRAY[('boundary'::character varying)::text, ('global'::character varying)::text, ('test'::character varying)::text])))
);

CREATE TABLE public.clients (
    id text NOT NULL,
    user_id text NOT NULL,
    name character varying(100) NOT NULL,
    note character varying(500),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);

CREATE TABLE public.credit_adjustments (
    id text NOT NULL,
    user_id text NOT NULL,
    card_id text NOT NULL,
    cycle_id text NOT NULL,
    kind public."CreditAdjustmentKind" NOT NULL,
    reason public."CreditAdjustmentReason" NOT NULL,
    amount numeric(12,2) NOT NULL,
    bank_balance numeric(12,2) NOT NULL,
    app_balance numeric(12,2) NOT NULL,
    applied_previous numeric(12,2) DEFAULT 0 NOT NULL,
    applied_current numeric(12,2) DEFAULT 0 NOT NULL,
    previous_cycle_id text,
    note character varying(150),
    adjustment_date date NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.credit_cards (
    id text NOT NULL,
    user_id text NOT NULL,
    name character varying(100) NOT NULL,
    cut_off_day integer NOT NULL,
    payment_due_day integer NOT NULL,
    reminder_days_before integer NOT NULL,
    cashback_balance numeric(12,2) DEFAULT 0 NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    archived_at timestamp(3) without time zone
);

CREATE TABLE public.credit_cycles (
    id text NOT NULL,
    card_id text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    payment_due date NOT NULL,
    total_charged numeric(12,2) NOT NULL,
    total_paid numeric(12,2) NOT NULL,
    status public."CycleStatus" NOT NULL,
    closed_at timestamp(3) without time zone,
    user_id text NOT NULL
);

CREATE TABLE public.credit_payment_allocations (
    id text NOT NULL,
    user_id text NOT NULL,
    card_id text NOT NULL,
    operation_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    previous_cycle_id text,
    applied_previous numeric(12,2) DEFAULT 0 NOT NULL,
    current_cycle_id text NOT NULL,
    applied_current numeric(12,2) DEFAULT 0 NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT credit_payment_allocations_amounts_chk CHECK (((applied_previous >= (0)::numeric) AND (applied_current >= (0)::numeric) AND (amount = (applied_previous + applied_current)) AND ((applied_previous = (0)::numeric) OR (previous_cycle_id IS NOT NULL))))
);

CREATE TABLE public.credit_transactions (
    id text NOT NULL,
    card_id text NOT NULL,
    cycle_id text NOT NULL,
    amount numeric(12,2) NOT NULL,
    description character varying(255) NOT NULL,
    transaction_date date NOT NULL,
    is_installment boolean DEFAULT false NOT NULL,
    total_installments integer,
    installments_remaining integer,
    installment_amount numeric(12,2),
    has_cashback boolean DEFAULT false NOT NULL,
    cashback_percentage numeric(5,2),
    cashback_amount numeric(12,2),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    near_cutoff_reviewed boolean DEFAULT false NOT NULL,
    category public."TransactionCategory",
    user_id text NOT NULL,
    recurring_occurrence_id text,
    property_id text,
    job_id text
);

CREATE TABLE public.daily_account_balances (
    id text NOT NULL,
    user_id text NOT NULL,
    account_id text NOT NULL,
    account_name character varying(100) NOT NULL,
    parent_account_id text,
    date date NOT NULL,
    balance numeric(12,2) NOT NULL
);

CREATE TABLE public.daily_snapshots (
    id text NOT NULL,
    user_id text NOT NULL,
    date date NOT NULL,
    debit_total numeric(12,2) NOT NULL,
    credit_debt_total numeric(12,2),
    net_position numeric(12,2),
    source public."SnapshotSource" NOT NULL,
    captured_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.debit_accounts (
    id text NOT NULL,
    user_id text NOT NULL,
    name character varying(100) NOT NULL,
    type public."AccountType" NOT NULL,
    current_balance numeric(12,2) NOT NULL,
    is_sub_account boolean DEFAULT false NOT NULL,
    parent_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    archived_at timestamp(3) without time zone
);

CREATE TABLE public.debit_transactions (
    id text NOT NULL,
    account_id text NOT NULL,
    user_id text NOT NULL,
    type public."DebitTxType" NOT NULL,
    amount numeric(12,2) NOT NULL,
    description character varying(255) NOT NULL,
    transaction_date date NOT NULL,
    transfer_counterpart_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    operation_id uuid,
    credit_card_id text,
    category public."TransactionCategory",
    income_category public."IncomeCategory",
    recurring_occurrence_id text,
    term_investment_id text,
    property_id text,
    rental_contract_id text,
    broker_id text,
    job_id text,
    job_payment_id text,
    job_refund_id text,
    reversal_of text,
    CONSTRAINT debit_transactions_broker_chk CHECK ((((broker_id IS NULL) OR ((type)::text = ANY (ARRAY['broker_deposit'::text, 'broker_withdrawal'::text, 'interest'::text]))) AND (((type)::text <> ALL (ARRAY['broker_deposit'::text, 'broker_withdrawal'::text])) OR (broker_id IS NOT NULL)))),
    CONSTRAINT debit_transactions_category_type_chk CHECK ((((category IS NULL) OR (type = 'expense'::public."DebitTxType")) AND ((income_category IS NULL) OR (type = 'deposit'::public."DebitTxType")))),
    CONSTRAINT debit_transactions_job_payment_chk CHECK (((job_payment_id IS NULL) OR ((type = 'deposit'::public."DebitTxType") AND (job_id IS NOT NULL)))),
    CONSTRAINT debit_transactions_job_refund_chk CHECK (((((type)::text = 'job_refund'::text) = (job_refund_id IS NOT NULL)) AND ((job_refund_id IS NULL) OR (job_id IS NOT NULL)))),
    CONSTRAINT debit_transactions_job_type_chk CHECK (((job_id IS NULL) OR ((type)::text = ANY (ARRAY['expense'::text, 'deposit'::text, 'job_refund'::text])))),
    CONSTRAINT debit_transactions_payment_reversal_chk CHECK ((((type)::text <> 'credit_payment_reversal'::text) OR ((reversal_of IS NOT NULL) AND (credit_card_id IS NOT NULL)))),
    CONSTRAINT debit_transactions_property_chk CHECK (((((type)::text <> ALL (ARRAY['property_purchase'::text, 'property_sale'::text, 'security_deposit_in'::text, 'security_deposit_out'::text])) OR (property_id IS NOT NULL)) AND (((type)::text <> ALL (ARRAY['security_deposit_in'::text, 'security_deposit_out'::text])) OR (rental_contract_id IS NOT NULL)) AND ((rental_contract_id IS NULL) OR ((type)::text = ANY (ARRAY['deposit'::text, 'security_deposit_in'::text, 'security_deposit_out'::text]))) AND ((property_id IS NULL) OR ((type)::text = ANY (ARRAY['expense'::text, 'deposit'::text, 'property_purchase'::text, 'property_sale'::text, 'security_deposit_in'::text, 'security_deposit_out'::text]))))),
    CONSTRAINT debit_transactions_reversal_chk CHECK (((reversal_of IS NULL) OR ((type)::text = ANY (ARRAY['credit_payment_reversal'::text, 'transfer_in'::text, 'transfer_out'::text])))),
    CONSTRAINT debit_transactions_term_chk CHECK ((((term_investment_id IS NULL) OR ((type)::text = ANY (ARRAY['term_open'::text, 'term_close'::text, 'interest'::text]))) AND (((type)::text <> ALL (ARRAY['term_open'::text, 'term_close'::text])) OR (term_investment_id IS NOT NULL))))
);

CREATE TABLE public.dividends (
    id text NOT NULL,
    user_id text NOT NULL,
    broker_id text NOT NULL,
    instrument_id text,
    date date NOT NULL,
    gross numeric(14,4),
    withheld numeric(14,4) DEFAULT 0 NOT NULL,
    net numeric(14,4) NOT NULL,
    note character varying(255),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT dividends_amounts_chk CHECK (((net > (0)::numeric) AND (withheld >= (0)::numeric) AND ((gross IS NULL) OR (gross >= net))))
);

CREATE TABLE public.expected_dividend_resolutions (
    id text NOT NULL,
    user_id text NOT NULL,
    broker_id text NOT NULL,
    instrument_id text NOT NULL,
    month date NOT NULL,
    due_date date NOT NULL,
    status character varying(10) NOT NULL,
    dividend_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT expected_dividend_resolutions_chk CHECK (((EXTRACT(day FROM month) = (1)::numeric) AND ((((status)::text = 'confirmed'::text) AND (dividend_id IS NOT NULL)) OR (((status)::text = 'skipped'::text) AND (dividend_id IS NULL)))))
);

CREATE TABLE public.idempotency_keys (
    id text NOT NULL,
    user_id text NOT NULL,
    key uuid NOT NULL,
    endpoint character varying(200) NOT NULL,
    request_hash character(64) NOT NULL,
    response_status integer NOT NULL,
    response_body jsonb NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.instance_config (
    id text DEFAULT 'default'::text NOT NULL,
    timezone text DEFAULT 'America/Monterrey'::text NOT NULL,
    currency text DEFAULT 'MXN'::text NOT NULL,
    locale text DEFAULT 'es-MX'::text NOT NULL
);

CREATE TABLE public.instrument_prices (
    id text NOT NULL,
    user_id text NOT NULL,
    instrument_id text NOT NULL,
    date date NOT NULL,
    price numeric(18,6) NOT NULL,
    source public."PriceSource" DEFAULT 'manual'::public."PriceSource" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT instrument_prices_price_chk CHECK ((price > (0)::numeric))
);

CREATE TABLE public.instruments (
    id text NOT NULL,
    user_id text NOT NULL,
    ticker character varying(30) NOT NULL,
    name character varying(120),
    type public."InstrumentType" DEFAULT 'stock'::public."InstrumentType" NOT NULL,
    market public."InstrumentMarket" DEFAULT 'BMV'::public."InstrumentMarket" NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    dividend_day smallint DEFAULT 15 NOT NULL,
    dividend_months smallint[] DEFAULT ARRAY[]::smallint[] NOT NULL,
    dividend_per_share numeric(12,6),
    dividends_from date,
    pays_dividends boolean DEFAULT false NOT NULL,
    CONSTRAINT instruments_dividends_chk CHECK ((((dividend_day >= 1) AND (dividend_day <= 31)) AND (dividend_months <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint, (8)::smallint, (9)::smallint, (10)::smallint, (11)::smallint, (12)::smallint]) AND ((pays_dividends AND (cardinality(dividend_months) >= 1) AND (dividend_per_share > (0)::numeric) AND (dividends_from IS NOT NULL)) OR ((NOT pays_dividends) AND (cardinality(dividend_months) = 0) AND (dividend_per_share IS NULL) AND (dividends_from IS NULL))))),
    CONSTRAINT instruments_ticker_chk CHECK ((length(btrim((ticker)::text)) > 0))
);

CREATE TABLE public.investment_configs (
    id text NOT NULL,
    account_id text NOT NULL,
    annual_rate numeric(6,4) NOT NULL,
    payment_frequency public."PaymentFrequency" NOT NULL,
    weekdays_only boolean DEFAULT false NOT NULL,
    cap_amount numeric(12,2),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL
);

CREATE TABLE public.invitation_codes (
    id text NOT NULL,
    code text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    used_at timestamp(3) without time zone,
    used_by text
);

CREATE TABLE public.isr_withholding_rates (
    year integer NOT NULL,
    rate numeric(6,4) NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT isr_withholding_rates_chk CHECK (((rate >= (0)::numeric) AND (rate < (100)::numeric) AND ((year >= 2000) AND (year <= 2100))))
);

CREATE TABLE public.job_expected_payments (
    id text NOT NULL,
    job_id text NOT NULL,
    due_date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT job_expected_payments_amount_chk CHECK ((amount > (0)::numeric))
);

CREATE TABLE public.job_payments (
    id text NOT NULL,
    user_id text NOT NULL,
    job_id text NOT NULL,
    account_id text NOT NULL,
    date date NOT NULL,
    net_amount numeric(12,2) NOT NULL,
    subtotal numeric(12,2),
    vat numeric(12,2),
    isr_withheld numeric(12,2),
    vat_withheld numeric(12,2),
    operation_id uuid NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT job_payments_breakdown_chk CHECK ((((subtotal IS NULL) AND (vat IS NULL) AND (isr_withheld IS NULL) AND (vat_withheld IS NULL)) OR ((subtotal > (0)::numeric) AND (vat >= (0)::numeric) AND (isr_withheld >= (0)::numeric) AND (vat_withheld >= (0)::numeric)))),
    CONSTRAINT job_payments_net_amount_chk CHECK ((net_amount > (0)::numeric))
);

CREATE TABLE public.job_refunds (
    id text NOT NULL,
    user_id text NOT NULL,
    job_id text NOT NULL,
    account_id text NOT NULL,
    date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    income_amount numeric(12,2) NOT NULL,
    vat_info numeric(12,2) DEFAULT 0 NOT NULL,
    note character varying(255),
    operation_id uuid NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT job_refunds_amounts_chk CHECK (((amount > (0)::numeric) AND (income_amount >= (0)::numeric) AND (income_amount <= amount) AND (vat_info = (amount - income_amount))))
);

CREATE TABLE public.jobs (
    id text NOT NULL,
    user_id text NOT NULL,
    client_id text,
    description character varying(255) NOT NULL,
    agreed_amount numeric(12,2) NOT NULL,
    invoiced boolean DEFAULT false NOT NULL,
    income_category public."IncomeCategory" DEFAULT 'TRABAJO_INDEPENDIENTE'::public."IncomeCategory" NOT NULL,
    date date NOT NULL,
    status public."JobStatus" DEFAULT 'open'::public."JobStatus" NOT NULL,
    note character varying(500),
    written_off numeric(12,2),
    collected_at timestamp(3) without time zone,
    cancelled_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    kind public."JobKind" DEFAULT 'service'::public."JobKind" NOT NULL,
    origin character varying(60),
    CONSTRAINT jobs_agreed_amount_chk CHECK ((agreed_amount > (0)::numeric)),
    CONSTRAINT jobs_origin_chk CHECK (((origin IS NULL) OR (((origin)::text = btrim((origin)::text)) AND ((origin)::text <> ''::text)))),
    CONSTRAINT jobs_written_off_chk CHECK ((((status = 'cancelled'::public."JobStatus") = (written_off IS NOT NULL)) AND ((written_off IS NULL) OR (written_off >= (0)::numeric))))
);

CREATE TABLE public.loan_given_collections (
    id text NOT NULL,
    loan_given_id text NOT NULL,
    date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    account_id text NOT NULL,
    debit_transaction_id text NOT NULL,
    operation_id uuid,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    user_id text NOT NULL,
    CONSTRAINT loan_given_collections_amount_chk CHECK ((amount > (0)::numeric))
);

CREATE TABLE public.loan_payments (
    id text NOT NULL,
    user_id text NOT NULL,
    loan_id text NOT NULL,
    schedule_row_id text,
    date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    principal numeric(12,2) NOT NULL,
    interest numeric(12,2) NOT NULL,
    vat numeric(12,2) NOT NULL,
    debit_transaction_id text NOT NULL,
    operation_id uuid,
    recurring_occurrence_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT loan_payments_amounts_chk CHECK (((amount > (0)::numeric) AND (principal >= (0)::numeric) AND (interest >= (0)::numeric) AND (vat >= (0)::numeric) AND (amount = ((principal + interest) + vat))))
);

CREATE TABLE public.loan_prepayments (
    id text NOT NULL,
    loan_id text NOT NULL,
    date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    mode character varying(16) NOT NULL,
    debit_transaction_id text NOT NULL,
    operation_id uuid,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT loan_prepayments_chk CHECK (((amount > (0)::numeric) AND ((mode)::text = ANY (ARRAY[('reduce_term'::character varying)::text, ('reduce_payment'::character varying)::text]))))
);

CREATE TABLE public.loan_reconciliations (
    id text NOT NULL,
    loan_id text NOT NULL,
    date date NOT NULL,
    bank_balance numeric(12,2) NOT NULL,
    app_balance numeric(12,2) NOT NULL,
    difference numeric(12,2) NOT NULL,
    adopted boolean NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.loan_schedule (
    id text NOT NULL,
    loan_id text NOT NULL,
    number integer NOT NULL,
    due_date date NOT NULL,
    payment numeric(12,2) NOT NULL,
    principal numeric(12,2) NOT NULL,
    interest numeric(12,2) NOT NULL,
    vat numeric(12,2) NOT NULL,
    balance numeric(12,2) NOT NULL,
    paid boolean DEFAULT false NOT NULL,
    CONSTRAINT loan_schedule_amounts_chk CHECK (((payment >= (0)::numeric) AND (principal >= (0)::numeric) AND (interest >= (0)::numeric) AND (vat >= (0)::numeric) AND (balance >= (0)::numeric)))
);

CREATE TABLE public.loans (
    id text NOT NULL,
    user_id text NOT NULL,
    kind public."LoanKind" NOT NULL,
    lender character varying(120) NOT NULL,
    principal numeric(12,2) NOT NULL,
    annual_rate numeric(7,4) NOT NULL,
    term_payments integer NOT NULL,
    frequency public."LoanFrequency" NOT NULL,
    vat_on_interest boolean NOT NULL,
    first_payment_date date NOT NULL,
    disbursement_date date NOT NULL,
    account_id text NOT NULL,
    register_disbursement boolean NOT NULL,
    status public."LoanStatus" DEFAULT 'active'::public."LoanStatus" NOT NULL,
    note character varying(500),
    paid_off_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    property_id text,
    CONSTRAINT loans_principal_chk CHECK ((principal > (0)::numeric)),
    CONSTRAINT loans_rate_chk CHECK (((annual_rate >= (0)::numeric) AND (annual_rate <= (1000)::numeric))),
    CONSTRAINT loans_status_chk CHECK (((status = 'paid_off'::public."LoanStatus") = (paid_off_at IS NOT NULL))),
    CONSTRAINT loans_term_chk CHECK (((term_payments >= 1) AND (term_payments <= 1200)))
);

CREATE TABLE public.loans_given (
    id text NOT NULL,
    user_id text NOT NULL,
    borrower character varying(120) NOT NULL,
    principal numeric(12,2) NOT NULL,
    date date NOT NULL,
    account_id text NOT NULL,
    debit_transaction_id text NOT NULL,
    operation_id uuid,
    note character varying(500),
    status public."LoanGivenStatus" DEFAULT 'active'::public."LoanGivenStatus" NOT NULL,
    written_off numeric(12,2),
    collected_at timestamp(3) without time zone,
    cancelled_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT loans_given_borrower_chk CHECK ((length(btrim((borrower)::text)) > 0)),
    CONSTRAINT loans_given_principal_chk CHECK ((principal > (0)::numeric)),
    CONSTRAINT loans_given_status_chk CHECK ((((status = 'active'::public."LoanGivenStatus") AND (collected_at IS NULL) AND (cancelled_at IS NULL) AND (written_off IS NULL)) OR ((status = 'collected'::public."LoanGivenStatus") AND (collected_at IS NOT NULL) AND (cancelled_at IS NULL) AND (written_off IS NULL)) OR ((status = 'cancelled'::public."LoanGivenStatus") AND (cancelled_at IS NOT NULL) AND (collected_at IS NULL) AND (written_off IS NOT NULL) AND (written_off >= (0)::numeric))))
);

CREATE TABLE public.monthly_periods (
    id text NOT NULL,
    user_id text NOT NULL,
    period_month integer NOT NULL,
    period_year integer NOT NULL,
    start_date date NOT NULL,
    end_date date,
    status public."PeriodStatus" NOT NULL,
    closed_at timestamp(3) without time zone
);

CREATE TABLE public.monthly_reconciliation (
    id text NOT NULL,
    period_id text NOT NULL,
    account_id text NOT NULL,
    calculated_balance numeric(12,2) NOT NULL,
    reported_balance numeric(12,2) NOT NULL,
    difference numeric(12,2) NOT NULL,
    difference_type public."DifferenceType",
    notes character varying(255),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    user_id text NOT NULL
);

CREATE TABLE public.monthly_snapshots (
    id text NOT NULL,
    user_id text NOT NULL,
    month date NOT NULL,
    debit_total numeric(12,2) NOT NULL,
    net_position numeric(12,2),
    credit_debt_total numeric(12,2),
    source public."SnapshotSource" NOT NULL,
    captured_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    term_total numeric(12,2),
    net_worth numeric(12,2)
);

CREATE TABLE public.notification_keys (
    user_id text NOT NULL,
    type public."NotificationType" NOT NULL,
    reference_id text NOT NULL,
    last_sent_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.plan_contributions (
    id text NOT NULL,
    user_id text NOT NULL,
    plan_id text NOT NULL,
    date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    note character varying(255),
    recurring_occurrence_id text,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT plan_contributions_amount_chk CHECK ((amount <> (0)::numeric))
);

CREATE TABLE public.plans (
    id text NOT NULL,
    user_id text NOT NULL,
    kind public."PlanKind" NOT NULL,
    name character varying(120) NOT NULL,
    target_amount numeric(12,2) NOT NULL,
    target_date date,
    priority integer DEFAULT 0 NOT NULL,
    status public."PlanStatus" DEFAULT 'active'::public."PlanStatus" NOT NULL,
    note character varying(500),
    credit_transaction_id text,
    debit_transaction_id text,
    completed_at timestamp(3) without time zone,
    cancelled_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT plans_link_chk CHECK (((credit_transaction_id IS NULL) OR (debit_transaction_id IS NULL))),
    CONSTRAINT plans_status_chk CHECK ((((status = 'active'::public."PlanStatus") AND (completed_at IS NULL) AND (cancelled_at IS NULL)) OR ((status = 'done'::public."PlanStatus") AND (completed_at IS NOT NULL) AND (cancelled_at IS NULL)) OR ((status = 'cancelled'::public."PlanStatus") AND (cancelled_at IS NOT NULL) AND (completed_at IS NULL)))),
    CONSTRAINT plans_target_chk CHECK ((target_amount > (0)::numeric))
);

CREATE TABLE public.price_sync_runs (
    id text NOT NULL,
    provider character varying(30) NOT NULL,
    started_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    finished_at timestamp(3) without time zone,
    status character varying(20) NOT NULL,
    fetched integer DEFAULT 0 NOT NULL,
    error_code character varying(80),
    CONSTRAINT price_sync_runs_status_chk CHECK (((status)::text = ANY ((ARRAY['running'::character varying, 'ok'::character varying, 'partial'::character varying, 'error'::character varying])::text[])))
);

CREATE TABLE public.properties (
    id text NOT NULL,
    user_id text NOT NULL,
    name character varying(120) NOT NULL,
    type public."PropertyType" NOT NULL,
    location character varying(255),
    purchase_date date NOT NULL,
    purchase_price numeric(12,2) NOT NULL,
    purchase_account_id text,
    purchase_outflow numeric(12,2),
    status public."PropertyStatus" DEFAULT 'active'::public."PropertyStatus" NOT NULL,
    sold_at date,
    sale_price numeric(12,2),
    sale_account_id text,
    note character varying(500),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT properties_amounts_chk CHECK (((purchase_price > (0)::numeric) AND ((purchase_outflow IS NULL) OR (purchase_outflow > (0)::numeric)) AND ((sale_price IS NULL) OR (sale_price > (0)::numeric)))),
    CONSTRAINT properties_purchase_chk CHECK (((purchase_outflow IS NULL) = (purchase_account_id IS NULL))),
    CONSTRAINT properties_status_chk CHECK ((((status = 'sold'::public."PropertyStatus") = (sold_at IS NOT NULL)) AND ((sold_at IS NULL) = (sale_price IS NULL)) AND ((sold_at IS NULL) = (sale_account_id IS NULL))))
);

CREATE TABLE public.property_valuations (
    id text NOT NULL,
    user_id text NOT NULL,
    property_id text NOT NULL,
    date date NOT NULL,
    value numeric(12,2) NOT NULL,
    source public."ValuationSource" DEFAULT 'appraisal'::public."ValuationSource" NOT NULL,
    note character varying(255),
    is_initial boolean DEFAULT false NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT property_valuations_value_chk CHECK ((value > (0)::numeric))
);

CREATE TABLE public.recurring_occurrences (
    id text NOT NULL,
    user_id text NOT NULL,
    template_id text NOT NULL,
    due_date date NOT NULL,
    status public."OccurrenceStatus" DEFAULT 'por_confirmar'::public."OccurrenceStatus" NOT NULL,
    amount numeric(12,2),
    movement_date date,
    resolved_at timestamp(3) without time zone,
    failure_code character varying(40),
    failure_message character varying(255),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.recurring_suggestions (
    id text NOT NULL,
    user_id text NOT NULL,
    fingerprint character varying(400) NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    direction character varying(10) NOT NULL,
    source character varying(6) NOT NULL,
    account_id text,
    card_id text,
    description_norm character varying(255) NOT NULL,
    description character varying(255) NOT NULL,
    frequency public."RecurringFrequency" NOT NULL,
    amount numeric(12,2) NOT NULL,
    next_date date NOT NULL,
    category character varying(40),
    occurrences jsonb NOT NULL,
    first_seen_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_seen_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    dismissed_at timestamp(3) without time zone,
    CONSTRAINT recurring_suggestions_amount_chk CHECK ((amount > (0)::numeric)),
    CONSTRAINT recurring_suggestions_direction_chk CHECK (((direction)::text = ANY ((ARRAY['expense'::character varying, 'income'::character varying])::text[]))),
    CONSTRAINT recurring_suggestions_dismissed_chk CHECK ((((status)::text = 'dismissed'::text) = (dismissed_at IS NOT NULL))),
    CONSTRAINT recurring_suggestions_frequency_chk CHECK (((frequency)::text = ANY (ARRAY['weekly'::text, 'biweekly'::text, 'semimonthly'::text, 'monthly'::text]))),
    CONSTRAINT recurring_suggestions_owner_chk CHECK (((((source)::text = 'debit'::text) AND (account_id IS NOT NULL) AND (card_id IS NULL)) OR (((source)::text = 'credit'::text) AND (card_id IS NOT NULL) AND (account_id IS NULL)))),
    CONSTRAINT recurring_suggestions_status_chk CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'dismissed'::character varying])::text[])))
);

CREATE TABLE public.recurring_templates (
    id text NOT NULL,
    user_id text NOT NULL,
    kind public."RecurringKind" NOT NULL,
    account_id text,
    to_account_id text,
    card_id text,
    description character varying(255) NOT NULL,
    amount numeric(12,2),
    category public."TransactionCategory",
    income_category public."IncomeCategory",
    cashback_percentage numeric(5,2),
    frequency public."RecurringFrequency" NOT NULL,
    interval_months integer,
    start_date date NOT NULL,
    end_type public."RecurringEndType" DEFAULT 'none'::public."RecurringEndType" NOT NULL,
    end_date date,
    max_occurrences integer,
    mode public."RecurringMode" DEFAULT 'confirm'::public."RecurringMode" NOT NULL,
    status public."RecurringStatus" DEFAULT 'active'::public."RecurringStatus" NOT NULL,
    paused_reason character varying(200),
    generated_through date,
    archived_at timestamp(3) without time zone,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    plan_id text,
    loan_id text,
    rental_contract_id text,
    CONSTRAINT recurring_templates_amount_chk CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT recurring_templates_end_chk CHECK ((((end_type = 'none'::public."RecurringEndType") AND (end_date IS NULL) AND (max_occurrences IS NULL)) OR ((end_type = 'date'::public."RecurringEndType") AND (end_date IS NOT NULL) AND (end_date >= start_date) AND (max_occurrences IS NULL)) OR ((end_type = 'count'::public."RecurringEndType") AND (max_occurrences >= 1) AND (end_date IS NULL)))),
    CONSTRAINT recurring_templates_interval_chk CHECK ((((frequency = 'every_n_months'::public."RecurringFrequency") AND (interval_months >= 2)) OR ((frequency <> 'every_n_months'::public."RecurringFrequency") AND (interval_months IS NULL)))),
    CONSTRAINT recurring_templates_kind_chk CHECK (((((kind)::text = 'debit_expense'::text) AND (account_id IS NOT NULL) AND (card_id IS NULL) AND (to_account_id IS NULL) AND (plan_id IS NULL) AND (loan_id IS NULL) AND (income_category IS NULL) AND (cashback_percentage IS NULL)) OR (((kind)::text = 'debit_deposit'::text) AND (account_id IS NOT NULL) AND (card_id IS NULL) AND (to_account_id IS NULL) AND (plan_id IS NULL) AND (loan_id IS NULL) AND (category IS NULL) AND (cashback_percentage IS NULL)) OR (((kind)::text = 'credit_purchase'::text) AND (card_id IS NOT NULL) AND (account_id IS NULL) AND (to_account_id IS NULL) AND (plan_id IS NULL) AND (loan_id IS NULL) AND (income_category IS NULL)) OR (((kind)::text = 'transfer'::text) AND (account_id IS NOT NULL) AND (to_account_id IS NOT NULL) AND (account_id <> to_account_id) AND (card_id IS NULL) AND (plan_id IS NULL) AND (loan_id IS NULL) AND (category IS NULL) AND (income_category IS NULL) AND (cashback_percentage IS NULL)) OR (((kind)::text = 'plan_contribution'::text) AND (plan_id IS NOT NULL) AND (account_id IS NULL) AND (to_account_id IS NULL) AND (card_id IS NULL) AND (loan_id IS NULL) AND (category IS NULL) AND (income_category IS NULL) AND (cashback_percentage IS NULL)) OR (((kind)::text = 'loan_payment'::text) AND (loan_id IS NOT NULL) AND (account_id IS NOT NULL) AND (to_account_id IS NULL) AND (card_id IS NULL) AND (plan_id IS NULL) AND (category IS NULL) AND (income_category IS NULL) AND (cashback_percentage IS NULL) AND (mode = 'confirm'::public."RecurringMode")))),
    CONSTRAINT recurring_templates_mode_chk CHECK (((mode = 'confirm'::public."RecurringMode") OR (amount IS NOT NULL))),
    CONSTRAINT recurring_templates_rental_chk CHECK (((rental_contract_id IS NULL) OR (((kind)::text = 'debit_deposit'::text) AND ((mode)::text = 'confirm'::text) AND ((income_category)::text = 'RENTAS'::text) AND (amount IS NOT NULL))))
);

CREATE TABLE public.rental_contracts (
    id text NOT NULL,
    user_id text NOT NULL,
    property_id text NOT NULL,
    tenant character varying(120) NOT NULL,
    amount numeric(12,2) NOT NULL,
    payment_day integer NOT NULL,
    account_id text NOT NULL,
    start_date date NOT NULL,
    end_date date,
    status public."RentalContractStatus" DEFAULT 'active'::public."RentalContractStatus" NOT NULL,
    ended_at date,
    deposit_amount numeric(12,2),
    deposit_received_at date,
    deposit_received numeric(12,2),
    deposit_settled_at date,
    deposit_returned numeric(12,2),
    deposit_retained numeric(12,2),
    note character varying(500),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT rental_contracts_deposit_chk CHECK ((((deposit_amount IS NULL) OR (deposit_amount > (0)::numeric)) AND ((deposit_received_at IS NULL) = (deposit_received IS NULL)) AND ((deposit_received IS NULL) OR (deposit_received > (0)::numeric)) AND ((deposit_settled_at IS NULL) = (deposit_returned IS NULL)) AND ((deposit_settled_at IS NULL) = (deposit_retained IS NULL)) AND ((deposit_settled_at IS NULL) OR ((deposit_received IS NOT NULL) AND (deposit_returned >= (0)::numeric) AND (deposit_retained >= (0)::numeric) AND ((deposit_returned + deposit_retained) = deposit_received))))),
    CONSTRAINT rental_contracts_terms_chk CHECK (((amount > (0)::numeric) AND ((payment_day >= 1) AND (payment_day <= 31)) AND ((end_date IS NULL) OR (end_date >= start_date)) AND ((status = 'ended'::public."RentalContractStatus") = (ended_at IS NOT NULL))))
);

CREATE TABLE public.scheduled_notifications (
    id text NOT NULL,
    user_id text NOT NULL,
    type public."NotificationType" NOT NULL,
    title character varying(100) NOT NULL,
    message text NOT NULL,
    scheduled_for timestamp(3) without time zone NOT NULL,
    sent_at timestamp(3) without time zone,
    read_at timestamp(3) without time zone,
    reference_id text,
    reference_type character varying(50),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.security_questions (
    id text NOT NULL,
    user_id text NOT NULL,
    question_index integer NOT NULL,
    answer_hash text NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);

CREATE TABLE public.sessions (
    id text NOT NULL,
    user_id text NOT NULL,
    token_hash character varying(255) NOT NULL,
    device_type public."DeviceType" NOT NULL,
    expires_at timestamp(3) without time zone NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    last_activity_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    reauth_required boolean DEFAULT false NOT NULL,
    device_id character varying(64),
    previous_token_hash character varying(255),
    rotated_at timestamp(3) without time zone
);

CREATE TABLE public.term_investments (
    id text NOT NULL,
    user_id text NOT NULL,
    institution character varying(120) NOT NULL,
    name character varying(120),
    type public."TermInvestmentType" NOT NULL,
    amount numeric(12,2) NOT NULL,
    titles integer,
    face_value numeric(12,4),
    annual_rate numeric(7,4) NOT NULL,
    day_basis integer NOT NULL,
    start_date date NOT NULL,
    maturity_date date NOT NULL,
    isr_rates_applied jsonb NOT NULL,
    source_account_id text NOT NULL,
    outflow_recorded boolean NOT NULL,
    status public."TermInvestmentStatus" DEFAULT 'active'::public."TermInvestmentStatus" NOT NULL,
    closed_at date,
    received_amount numeric(12,2),
    payout_account_id text,
    renewed_from_id text,
    open_operation_id uuid,
    close_operation_id uuid,
    note character varying(500),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) without time zone NOT NULL,
    CONSTRAINT term_investments_amount_chk CHECK ((amount > (0)::numeric)),
    CONSTRAINT term_investments_basis_chk CHECK ((day_basis = ANY (ARRAY[360, 365]))),
    CONSTRAINT term_investments_dates_chk CHECK ((maturity_date > start_date)),
    CONSTRAINT term_investments_institution_chk CHECK ((length(btrim((institution)::text)) > 0)),
    CONSTRAINT term_investments_isr_chk CHECK ((jsonb_typeof(isr_rates_applied) = 'array'::text)),
    CONSTRAINT term_investments_rate_chk CHECK (((annual_rate >= (0)::numeric) AND (annual_rate < (100)::numeric))),
    CONSTRAINT term_investments_renewal_chk CHECK (((renewed_from_id IS NULL) OR (renewed_from_id <> id))),
    CONSTRAINT term_investments_status_chk CHECK (((((status)::text = 'active'::text) AND (closed_at IS NULL) AND (received_amount IS NULL) AND (payout_account_id IS NULL) AND (close_operation_id IS NULL)) OR (((status)::text = ANY (ARRAY['matured'::text, 'withdrawn'::text])) AND (closed_at IS NOT NULL) AND (closed_at >= start_date) AND (received_amount IS NOT NULL) AND (received_amount >= (0)::numeric) AND (payout_account_id IS NOT NULL)))),
    CONSTRAINT term_investments_type_chk CHECK (((((type)::text = 'AL_VENCIMIENTO'::text) AND (titles IS NULL) AND (face_value IS NULL)) OR (((type)::text = 'DESCUENTO'::text) AND (titles > 0) AND (face_value > (0)::numeric) AND (((titles)::numeric * face_value) > amount))))
);

CREATE TABLE public.trades (
    id text NOT NULL,
    user_id text NOT NULL,
    broker_id text NOT NULL,
    instrument_id text NOT NULL,
    side public."TradeSide" NOT NULL,
    date date NOT NULL,
    titles numeric(18,6) NOT NULL,
    price numeric(18,6) NOT NULL,
    commission numeric(14,4) DEFAULT 0 NOT NULL,
    vat numeric(14,4) DEFAULT 0 NOT NULL,
    opening boolean DEFAULT false NOT NULL,
    note character varying(255),
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT trades_amounts_chk CHECK (((titles > (0)::numeric) AND (price > (0)::numeric) AND (commission >= (0)::numeric) AND (vat >= (0)::numeric))),
    CONSTRAINT trades_opening_chk CHECK (((side = 'buy'::public."TradeSide") OR (NOT opening)))
);

CREATE TABLE public.users (
    id text NOT NULL,
    username character varying(50) NOT NULL,
    password_hash character varying(255) NOT NULL,
    created_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    email text,
    full_name text,
    recovery_expires_at timestamp(3) without time zone,
    recovery_token_hash text,
    updated_at timestamp(3) without time zone NOT NULL,
    password_is_default boolean DEFAULT true NOT NULL,
    reauth_timeout_minutes integer DEFAULT 30 NOT NULL,
    projection_cushion numeric(12,2) DEFAULT 0 NOT NULL,
    appearance_updated_at timestamp(3) without time zone,
    theme_accent character varying(20) DEFAULT 'indigo'::character varying NOT NULL,
    theme_mode character varying(10) DEFAULT 'system'::character varying NOT NULL,
    suggestions_scanned_at timestamp(3) without time zone,
    CONSTRAINT users_projection_cushion_chk CHECK ((projection_cushion >= (0)::numeric)),
    CONSTRAINT users_theme_accent_chk CHECK (((theme_accent)::text ~ '^[a-z]{2,20}$'::text)),
    CONSTRAINT users_theme_mode_chk CHECK (((theme_mode)::text = ANY ((ARRAY['light'::character varying, 'dark'::character varying, 'system'::character varying])::text[])))
);

ALTER TABLE ONLY public.broker_cash_movements
    ADD CONSTRAINT broker_cash_movements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.brokers
    ADD CONSTRAINT brokers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_alerts_sent
    ADD CONSTRAINT budget_alerts_sent_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_limits
    ADD CONSTRAINT budget_limits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.budget_month_overrides
    ADD CONSTRAINT budget_month_overrides_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cashback_adjustments
    ADD CONSTRAINT cashback_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cashback_redemptions
    ADD CONSTRAINT cashback_redemptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.client_errors
    ADD CONSTRAINT client_errors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_cards
    ADD CONSTRAINT credit_cards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_cycles
    ADD CONSTRAINT credit_cycles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_payment_allocations
    ADD CONSTRAINT credit_payment_allocations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.daily_account_balances
    ADD CONSTRAINT daily_account_balances_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.daily_snapshots
    ADD CONSTRAINT daily_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.debit_accounts
    ADD CONSTRAINT debit_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.dividends
    ADD CONSTRAINT dividends_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.expected_dividend_resolutions
    ADD CONSTRAINT expected_dividend_resolutions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.instance_config
    ADD CONSTRAINT instance_config_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.instrument_prices
    ADD CONSTRAINT instrument_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.instruments
    ADD CONSTRAINT instruments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.investment_configs
    ADD CONSTRAINT investment_configs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.invitation_codes
    ADD CONSTRAINT invitation_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.isr_withholding_rates
    ADD CONSTRAINT isr_withholding_rates_pkey PRIMARY KEY (year);

ALTER TABLE ONLY public.job_expected_payments
    ADD CONSTRAINT job_expected_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.job_payments
    ADD CONSTRAINT job_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.job_refunds
    ADD CONSTRAINT job_refunds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loan_given_collections
    ADD CONSTRAINT loan_given_collections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loan_payments
    ADD CONSTRAINT loan_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loan_prepayments
    ADD CONSTRAINT loan_prepayments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loan_reconciliations
    ADD CONSTRAINT loan_reconciliations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loan_schedule
    ADD CONSTRAINT loan_schedule_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loans_given
    ADD CONSTRAINT loans_given_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.loans
    ADD CONSTRAINT loans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.monthly_periods
    ADD CONSTRAINT monthly_periods_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.monthly_reconciliation
    ADD CONSTRAINT monthly_reconciliation_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.monthly_snapshots
    ADD CONSTRAINT monthly_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_keys
    ADD CONSTRAINT notification_keys_pkey PRIMARY KEY (user_id, type, reference_id);

ALTER TABLE ONLY public.plan_contributions
    ADD CONSTRAINT plan_contributions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.price_sync_runs
    ADD CONSTRAINT price_sync_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.property_valuations
    ADD CONSTRAINT property_valuations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.recurring_occurrences
    ADD CONSTRAINT recurring_occurrences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.recurring_suggestions
    ADD CONSTRAINT recurring_suggestions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rental_contracts
    ADD CONSTRAINT rental_contracts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scheduled_notifications
    ADD CONSTRAINT scheduled_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.security_questions
    ADD CONSTRAINT security_questions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.term_investments
    ADD CONSTRAINT term_investments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

CREATE INDEX broker_cash_movements_broker_id_date_idx ON public.broker_cash_movements USING btree (broker_id, date);

CREATE INDEX brokers_user_id_idx ON public.brokers USING btree (user_id);

CREATE UNIQUE INDEX budget_alerts_sent_user_id_month_key_level_key ON public.budget_alerts_sent USING btree (user_id, month, key, level);

CREATE UNIQUE INDEX budget_limits_user_id_key_from_month_key ON public.budget_limits USING btree (user_id, key, from_month);

CREATE UNIQUE INDEX budget_month_overrides_user_id_key_month_key ON public.budget_month_overrides USING btree (user_id, key, month);

CREATE INDEX cashback_adjustments_card_id_idx ON public.cashback_adjustments USING btree (card_id);

CREATE INDEX cashback_adjustments_user_id_idx ON public.cashback_adjustments USING btree (user_id);

CREATE INDEX cashback_redemptions_user_id_idx ON public.cashback_redemptions USING btree (user_id);

CREATE INDEX client_errors_received_at_idx ON public.client_errors USING btree (received_at);

CREATE UNIQUE INDEX client_errors_user_id_client_id_key ON public.client_errors USING btree (user_id, client_id);

CREATE INDEX client_errors_user_id_occurred_at_idx ON public.client_errors USING btree (user_id, occurred_at DESC);

CREATE UNIQUE INDEX clients_user_id_name_key ON public.clients USING btree (user_id, name);

CREATE INDEX credit_adjustments_card_id_adjustment_date_idx ON public.credit_adjustments USING btree (card_id, adjustment_date);

CREATE INDEX credit_adjustments_cycle_id_idx ON public.credit_adjustments USING btree (cycle_id);

CREATE INDEX credit_adjustments_user_id_idx ON public.credit_adjustments USING btree (user_id);

CREATE INDEX credit_cards_user_id_idx ON public.credit_cards USING btree (user_id);

CREATE INDEX credit_cycles_card_id_idx ON public.credit_cycles USING btree (card_id);

CREATE INDEX credit_cycles_card_id_status_idx ON public.credit_cycles USING btree (card_id, status);

CREATE INDEX credit_cycles_user_id_idx ON public.credit_cycles USING btree (user_id);

CREATE INDEX credit_payment_allocations_card_id_idx ON public.credit_payment_allocations USING btree (card_id);

CREATE UNIQUE INDEX credit_payment_allocations_operation_id_key ON public.credit_payment_allocations USING btree (operation_id);

CREATE INDEX credit_payment_allocations_user_id_idx ON public.credit_payment_allocations USING btree (user_id);

CREATE INDEX credit_transactions_card_id_idx ON public.credit_transactions USING btree (card_id);

CREATE INDEX credit_transactions_card_id_near_cutoff_reviewed_idx ON public.credit_transactions USING btree (card_id, near_cutoff_reviewed);

CREATE INDEX credit_transactions_card_id_transaction_date_idx ON public.credit_transactions USING btree (card_id, transaction_date);

CREATE INDEX credit_transactions_cycle_id_idx ON public.credit_transactions USING btree (cycle_id);

CREATE INDEX credit_transactions_job_id_idx ON public.credit_transactions USING btree (job_id);

CREATE INDEX credit_transactions_property_id_idx ON public.credit_transactions USING btree (property_id);

CREATE INDEX credit_transactions_recurring_occurrence_id_idx ON public.credit_transactions USING btree (recurring_occurrence_id);

CREATE INDEX credit_transactions_user_id_idx ON public.credit_transactions USING btree (user_id);

CREATE UNIQUE INDEX daily_account_balances_account_id_date_key ON public.daily_account_balances USING btree (account_id, date);

CREATE INDEX daily_account_balances_user_id_date_idx ON public.daily_account_balances USING btree (user_id, date);

CREATE UNIQUE INDEX daily_snapshots_user_id_date_key ON public.daily_snapshots USING btree (user_id, date);

CREATE INDEX debit_accounts_parent_id_idx ON public.debit_accounts USING btree (parent_id);

CREATE INDEX debit_accounts_user_id_idx ON public.debit_accounts USING btree (user_id);

CREATE INDEX debit_accounts_user_id_is_sub_account_idx ON public.debit_accounts USING btree (user_id, is_sub_account);

CREATE INDEX debit_transactions_account_id_idx ON public.debit_transactions USING btree (account_id);

CREATE INDEX debit_transactions_account_id_transaction_date_idx ON public.debit_transactions USING btree (account_id, transaction_date);

CREATE INDEX debit_transactions_broker_id_idx ON public.debit_transactions USING btree (broker_id);

CREATE INDEX debit_transactions_credit_card_id_transaction_date_idx ON public.debit_transactions USING btree (credit_card_id, transaction_date);

CREATE INDEX debit_transactions_job_id_idx ON public.debit_transactions USING btree (job_id);

CREATE INDEX debit_transactions_job_payment_id_idx ON public.debit_transactions USING btree (job_payment_id);

CREATE INDEX debit_transactions_job_refund_id_idx ON public.debit_transactions USING btree (job_refund_id);

CREATE INDEX debit_transactions_operation_id_idx ON public.debit_transactions USING btree (operation_id);

CREATE INDEX debit_transactions_property_id_idx ON public.debit_transactions USING btree (property_id);

CREATE INDEX debit_transactions_recurring_occurrence_id_idx ON public.debit_transactions USING btree (recurring_occurrence_id);

CREATE INDEX debit_transactions_rental_contract_id_idx ON public.debit_transactions USING btree (rental_contract_id);

CREATE INDEX debit_transactions_reversal_of_idx ON public.debit_transactions USING btree (reversal_of);

CREATE INDEX debit_transactions_term_investment_id_idx ON public.debit_transactions USING btree (term_investment_id);

CREATE INDEX debit_transactions_transfer_counterpart_id_idx ON public.debit_transactions USING btree (transfer_counterpart_id);

CREATE INDEX debit_transactions_user_id_transaction_date_created_at_idx ON public.debit_transactions USING btree (user_id, transaction_date, created_at);

CREATE INDEX dividends_broker_id_date_idx ON public.dividends USING btree (broker_id, date);

CREATE UNIQUE INDEX expected_dividend_resolutions_broker_id_instrument_id_month_key ON public.expected_dividend_resolutions USING btree (broker_id, instrument_id, month);

CREATE UNIQUE INDEX expected_dividend_resolutions_dividend_id_key ON public.expected_dividend_resolutions USING btree (dividend_id);

CREATE INDEX expected_dividend_resolutions_user_id_idx ON public.expected_dividend_resolutions USING btree (user_id);

CREATE INDEX idempotency_keys_created_at_idx ON public.idempotency_keys USING btree (created_at);

CREATE UNIQUE INDEX idempotency_keys_user_id_key_key ON public.idempotency_keys USING btree (user_id, key);

CREATE UNIQUE INDEX instrument_prices_instrument_id_date_key ON public.instrument_prices USING btree (instrument_id, date);

CREATE UNIQUE INDEX instruments_user_id_ticker_market_key ON public.instruments USING btree (user_id, ticker, market);

CREATE UNIQUE INDEX investment_configs_account_id_key ON public.investment_configs USING btree (account_id);

CREATE UNIQUE INDEX invitation_codes_code_key ON public.invitation_codes USING btree (code);

CREATE INDEX job_expected_payments_job_id_idx ON public.job_expected_payments USING btree (job_id);

CREATE INDEX job_payments_job_id_idx ON public.job_payments USING btree (job_id);

CREATE INDEX job_payments_user_id_date_idx ON public.job_payments USING btree (user_id, date);

CREATE INDEX job_refunds_job_id_idx ON public.job_refunds USING btree (job_id);

CREATE INDEX job_refunds_user_id_date_idx ON public.job_refunds USING btree (user_id, date);

CREATE INDEX jobs_client_id_idx ON public.jobs USING btree (client_id);

CREATE INDEX jobs_user_id_kind_idx ON public.jobs USING btree (user_id, kind);

CREATE INDEX jobs_user_id_status_idx ON public.jobs USING btree (user_id, status);

CREATE INDEX loan_given_collections_loan_given_id_idx ON public.loan_given_collections USING btree (loan_given_id);

CREATE INDEX loan_given_collections_user_id_idx ON public.loan_given_collections USING btree (user_id);

CREATE INDEX loan_payments_loan_id_idx ON public.loan_payments USING btree (loan_id);

CREATE UNIQUE INDEX loan_payments_schedule_row_id_key ON public.loan_payments USING btree (schedule_row_id);

CREATE INDEX loan_payments_user_id_date_idx ON public.loan_payments USING btree (user_id, date);

CREATE INDEX loan_prepayments_loan_id_idx ON public.loan_prepayments USING btree (loan_id);

CREATE INDEX loan_reconciliations_loan_id_idx ON public.loan_reconciliations USING btree (loan_id);

CREATE UNIQUE INDEX loan_schedule_loan_id_due_date_key ON public.loan_schedule USING btree (loan_id, due_date);

CREATE UNIQUE INDEX loan_schedule_loan_id_number_key ON public.loan_schedule USING btree (loan_id, number);

CREATE INDEX loans_given_user_id_status_idx ON public.loans_given USING btree (user_id, status);

CREATE INDEX loans_property_id_idx ON public.loans USING btree (property_id);

CREATE INDEX loans_user_id_status_idx ON public.loans USING btree (user_id, status);

CREATE INDEX monthly_reconciliation_user_id_idx ON public.monthly_reconciliation USING btree (user_id);

CREATE INDEX monthly_snapshots_user_id_idx ON public.monthly_snapshots USING btree (user_id);

CREATE UNIQUE INDEX monthly_snapshots_user_id_month_key ON public.monthly_snapshots USING btree (user_id, month);

CREATE INDEX plan_contributions_plan_id_date_idx ON public.plan_contributions USING btree (plan_id, date);

CREATE INDEX plan_contributions_recurring_occurrence_id_idx ON public.plan_contributions USING btree (recurring_occurrence_id);

CREATE INDEX plans_user_id_status_priority_idx ON public.plans USING btree (user_id, status, priority);

CREATE INDEX price_sync_runs_started_at_idx ON public.price_sync_runs USING btree (started_at);

CREATE INDEX properties_user_id_status_idx ON public.properties USING btree (user_id, status);

CREATE UNIQUE INDEX property_valuations_initial_key ON public.property_valuations USING btree (property_id) WHERE is_initial;

CREATE INDEX property_valuations_property_id_date_idx ON public.property_valuations USING btree (property_id, date);

CREATE UNIQUE INDEX recurring_occurrences_template_id_due_date_key ON public.recurring_occurrences USING btree (template_id, due_date);

CREATE INDEX recurring_occurrences_user_id_status_idx ON public.recurring_occurrences USING btree (user_id, status);

CREATE INDEX recurring_suggestions_account_id_idx ON public.recurring_suggestions USING btree (account_id);

CREATE INDEX recurring_suggestions_card_id_idx ON public.recurring_suggestions USING btree (card_id);

CREATE UNIQUE INDEX recurring_suggestions_user_id_fingerprint_key ON public.recurring_suggestions USING btree (user_id, fingerprint);

CREATE INDEX recurring_suggestions_user_id_status_idx ON public.recurring_suggestions USING btree (user_id, status);

CREATE INDEX recurring_templates_account_id_idx ON public.recurring_templates USING btree (account_id);

CREATE INDEX recurring_templates_card_id_idx ON public.recurring_templates USING btree (card_id);

CREATE INDEX recurring_templates_loan_id_idx ON public.recurring_templates USING btree (loan_id);

CREATE INDEX recurring_templates_plan_id_idx ON public.recurring_templates USING btree (plan_id);

CREATE INDEX recurring_templates_rental_contract_id_idx ON public.recurring_templates USING btree (rental_contract_id);

CREATE INDEX recurring_templates_to_account_id_idx ON public.recurring_templates USING btree (to_account_id);

CREATE INDEX recurring_templates_user_id_status_idx ON public.recurring_templates USING btree (user_id, status);

CREATE INDEX rental_contracts_property_id_idx ON public.rental_contracts USING btree (property_id);

CREATE INDEX rental_contracts_user_id_status_idx ON public.rental_contracts USING btree (user_id, status);

CREATE INDEX scheduled_notifications_user_id_idx ON public.scheduled_notifications USING btree (user_id);

CREATE INDEX scheduled_notifications_user_id_read_at_idx ON public.scheduled_notifications USING btree (user_id, read_at);

CREATE INDEX security_questions_user_id_idx ON public.security_questions USING btree (user_id);

CREATE UNIQUE INDEX security_questions_user_id_question_index_key ON public.security_questions USING btree (user_id, question_index);

CREATE INDEX sessions_expires_at_idx ON public.sessions USING btree (expires_at);

CREATE INDEX sessions_user_id_device_id_idx ON public.sessions USING btree (user_id, device_id);

CREATE INDEX sessions_user_id_idx ON public.sessions USING btree (user_id);

CREATE UNIQUE INDEX term_investments_renewed_from_id_key ON public.term_investments USING btree (renewed_from_id);

CREATE INDEX term_investments_user_id_maturity_date_idx ON public.term_investments USING btree (user_id, maturity_date);

CREATE INDEX term_investments_user_id_status_idx ON public.term_investments USING btree (user_id, status);

CREATE INDEX trades_broker_id_instrument_id_date_idx ON public.trades USING btree (broker_id, instrument_id, date);

CREATE INDEX trades_user_id_date_idx ON public.trades USING btree (user_id, date);

CREATE UNIQUE INDEX users_email_key ON public.users USING btree (email);

CREATE UNIQUE INDEX users_username_key ON public.users USING btree (username);

CREATE TRIGGER loan_given_collections_fill_user_trg BEFORE INSERT ON public.loan_given_collections FOR EACH ROW EXECUTE FUNCTION public.loan_given_collections_fill_user();

CREATE TRIGGER monthly_reconciliation_fill_user_trg BEFORE INSERT ON public.monthly_reconciliation FOR EACH ROW EXECUTE FUNCTION public.monthly_reconciliation_fill_user();

ALTER TABLE ONLY public.broker_cash_movements
    ADD CONSTRAINT broker_cash_movements_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.broker_cash_movements
    ADD CONSTRAINT broker_cash_movements_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.brokers(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.broker_cash_movements
    ADD CONSTRAINT broker_cash_movements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.brokers
    ADD CONSTRAINT brokers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_alerts_sent
    ADD CONSTRAINT budget_alerts_sent_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_limits
    ADD CONSTRAINT budget_limits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.budget_month_overrides
    ADD CONSTRAINT budget_month_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.cashback_adjustments
    ADD CONSTRAINT cashback_adjustments_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.cashback_adjustments
    ADD CONSTRAINT cashback_adjustments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.cashback_redemptions
    ADD CONSTRAINT cashback_redemptions_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.cashback_redemptions
    ADD CONSTRAINT cashback_redemptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.client_errors
    ADD CONSTRAINT client_errors_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_cycle_id_fkey FOREIGN KEY (cycle_id) REFERENCES public.credit_cycles(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_previous_cycle_id_fkey FOREIGN KEY (previous_cycle_id) REFERENCES public.credit_cycles(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_cards
    ADD CONSTRAINT credit_cards_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_cycles
    ADD CONSTRAINT credit_cycles_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_cycles
    ADD CONSTRAINT credit_cycles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_payment_allocations
    ADD CONSTRAINT credit_payment_allocations_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_payment_allocations
    ADD CONSTRAINT credit_payment_allocations_current_cycle_id_fkey FOREIGN KEY (current_cycle_id) REFERENCES public.credit_cycles(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_payment_allocations
    ADD CONSTRAINT credit_payment_allocations_previous_cycle_id_fkey FOREIGN KEY (previous_cycle_id) REFERENCES public.credit_cycles(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_payment_allocations
    ADD CONSTRAINT credit_payment_allocations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_cycle_id_fkey FOREIGN KEY (cycle_id) REFERENCES public.credit_cycles(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_recurring_occurrence_id_fkey FOREIGN KEY (recurring_occurrence_id) REFERENCES public.recurring_occurrences(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.credit_transactions
    ADD CONSTRAINT credit_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.daily_account_balances
    ADD CONSTRAINT daily_account_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.daily_snapshots
    ADD CONSTRAINT daily_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.debit_accounts
    ADD CONSTRAINT debit_accounts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.debit_accounts
    ADD CONSTRAINT debit_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.brokers(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_credit_card_id_fkey FOREIGN KEY (credit_card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_job_payment_id_fkey FOREIGN KEY (job_payment_id) REFERENCES public.job_payments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_job_refund_id_fkey FOREIGN KEY (job_refund_id) REFERENCES public.job_refunds(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_recurring_occurrence_id_fkey FOREIGN KEY (recurring_occurrence_id) REFERENCES public.recurring_occurrences(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_rental_contract_id_fkey FOREIGN KEY (rental_contract_id) REFERENCES public.rental_contracts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_reversal_of_fkey FOREIGN KEY (reversal_of) REFERENCES public.debit_transactions(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_term_investment_id_fkey FOREIGN KEY (term_investment_id) REFERENCES public.term_investments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.debit_transactions
    ADD CONSTRAINT debit_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.dividends
    ADD CONSTRAINT dividends_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.brokers(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.dividends
    ADD CONSTRAINT dividends_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES public.instruments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.dividends
    ADD CONSTRAINT dividends_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.expected_dividend_resolutions
    ADD CONSTRAINT expected_dividend_resolutions_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.brokers(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.expected_dividend_resolutions
    ADD CONSTRAINT expected_dividend_resolutions_dividend_id_fkey FOREIGN KEY (dividend_id) REFERENCES public.dividends(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.expected_dividend_resolutions
    ADD CONSTRAINT expected_dividend_resolutions_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES public.instruments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.expected_dividend_resolutions
    ADD CONSTRAINT expected_dividend_resolutions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.instrument_prices
    ADD CONSTRAINT instrument_prices_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES public.instruments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.instrument_prices
    ADD CONSTRAINT instrument_prices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.instruments
    ADD CONSTRAINT instruments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.investment_configs
    ADD CONSTRAINT investment_configs_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.invitation_codes
    ADD CONSTRAINT invitation_codes_used_by_fkey FOREIGN KEY (used_by) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.job_expected_payments
    ADD CONSTRAINT job_expected_payments_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.job_payments
    ADD CONSTRAINT job_payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.job_payments
    ADD CONSTRAINT job_payments_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.job_payments
    ADD CONSTRAINT job_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.job_refunds
    ADD CONSTRAINT job_refunds_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.job_refunds
    ADD CONSTRAINT job_refunds_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.job_refunds
    ADD CONSTRAINT job_refunds_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_given_collections
    ADD CONSTRAINT loan_given_collections_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loan_given_collections
    ADD CONSTRAINT loan_given_collections_loan_given_id_fkey FOREIGN KEY (loan_given_id) REFERENCES public.loans_given(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_given_collections
    ADD CONSTRAINT loan_given_collections_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_payments
    ADD CONSTRAINT loan_payments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.loans(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loan_payments
    ADD CONSTRAINT loan_payments_recurring_occurrence_id_fkey FOREIGN KEY (recurring_occurrence_id) REFERENCES public.recurring_occurrences(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loan_payments
    ADD CONSTRAINT loan_payments_schedule_row_id_fkey FOREIGN KEY (schedule_row_id) REFERENCES public.loan_schedule(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loan_payments
    ADD CONSTRAINT loan_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_prepayments
    ADD CONSTRAINT loan_prepayments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.loans(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_reconciliations
    ADD CONSTRAINT loan_reconciliations_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.loans(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loan_schedule
    ADD CONSTRAINT loan_schedule_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.loans(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loans
    ADD CONSTRAINT loans_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loans_given
    ADD CONSTRAINT loans_given_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loans_given
    ADD CONSTRAINT loans_given_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.loans
    ADD CONSTRAINT loans_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.loans
    ADD CONSTRAINT loans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.monthly_periods
    ADD CONSTRAINT monthly_periods_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.monthly_reconciliation
    ADD CONSTRAINT monthly_reconciliation_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.monthly_reconciliation
    ADD CONSTRAINT monthly_reconciliation_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.monthly_periods(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.monthly_reconciliation
    ADD CONSTRAINT monthly_reconciliation_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.monthly_snapshots
    ADD CONSTRAINT monthly_snapshots_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.notification_keys
    ADD CONSTRAINT notification_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plan_contributions
    ADD CONSTRAINT plan_contributions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_contributions
    ADD CONSTRAINT plan_contributions_recurring_occurrence_id_fkey FOREIGN KEY (recurring_occurrence_id) REFERENCES public.recurring_occurrences(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.plan_contributions
    ADD CONSTRAINT plan_contributions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.credit_transactions(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_debit_transaction_id_fkey FOREIGN KEY (debit_transaction_id) REFERENCES public.debit_transactions(id) ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_purchase_account_id_fkey FOREIGN KEY (purchase_account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_sale_account_id_fkey FOREIGN KEY (sale_account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.property_valuations
    ADD CONSTRAINT property_valuations_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.property_valuations
    ADD CONSTRAINT property_valuations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.recurring_occurrences
    ADD CONSTRAINT recurring_occurrences_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.recurring_templates(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_occurrences
    ADD CONSTRAINT recurring_occurrences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.recurring_suggestions
    ADD CONSTRAINT recurring_suggestions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_suggestions
    ADD CONSTRAINT recurring_suggestions_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_suggestions
    ADD CONSTRAINT recurring_suggestions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.credit_cards(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES public.loans(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_rental_contract_id_fkey FOREIGN KEY (rental_contract_id) REFERENCES public.rental_contracts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_to_account_id_fkey FOREIGN KEY (to_account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.recurring_templates
    ADD CONSTRAINT recurring_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.rental_contracts
    ADD CONSTRAINT rental_contracts_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rental_contracts
    ADD CONSTRAINT rental_contracts_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.rental_contracts
    ADD CONSTRAINT rental_contracts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.scheduled_notifications
    ADD CONSTRAINT scheduled_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.security_questions
    ADD CONSTRAINT security_questions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.term_investments
    ADD CONSTRAINT term_investments_payout_account_id_fkey FOREIGN KEY (payout_account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.term_investments
    ADD CONSTRAINT term_investments_renewed_from_id_fkey FOREIGN KEY (renewed_from_id) REFERENCES public.term_investments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.term_investments
    ADD CONSTRAINT term_investments_source_account_id_fkey FOREIGN KEY (source_account_id) REFERENCES public.debit_accounts(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.term_investments
    ADD CONSTRAINT term_investments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.brokers(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_instrument_id_fkey FOREIGN KEY (instrument_id) REFERENCES public.instruments(id) ON UPDATE CASCADE;

ALTER TABLE ONLY public.trades
    ADD CONSTRAINT trades_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE CASCADE;

