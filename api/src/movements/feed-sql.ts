import { Prisma } from '@prisma/client';
import type { MovementSort } from '@finanzapp/contracts';
import type { MovementsFilterDto } from './dto/movements-query.dto';
import type { CursorPosition } from './movements.mapper';

// ─────────────────────────────────────────────────────────────────────────
// SQL del feed unificado (Fase 3b) — COMPARTIDO por GET /api/movements y por
// GET /api/movements/export (Fase 3c-1): mismos filtros y mismas filas, así el
// Excel cuadra con lo que se ve. UNION ALL de débito y crédito en un solo tipo,
// 100% parametrizado (Prisma.sql).
//
// Fix H1: las filas con operation_id se unen en UN movimiento con sus partes
// (legs). Traspasos históricos sin operation_id: un movimiento por lado.
//
// Fase 3c-1 — editable / lock_reason: REPLICAN en SQL las reglas de los
// servicios (débito: DebitTransactionsService.loadEditable; crédito:
// TransactionsService.update/remove). El orden de los motivos sigue el orden de
// las comprobaciones del servicio. Si cambian allí, cambiar aquí: la prueba de
// consistencia (movements.consistency.spec.ts) compara ambos lados.
// ─────────────────────────────────────────────────────────────────────────

export const LOCK_SYSTEM = 'Solo se pueden modificar depósitos y gastos';
export const LOCK_CLOSED_PERIOD = 'Pertenece a un periodo mensual cerrado';
export const LOCK_ACCOUNT_ARCHIVED = 'La cuenta está archivada; restáurala para operar con ella';
export const LOCK_CARD_ARCHIVED = 'La tarjeta está archivada; restáurala para operar con ella';
export const LOCK_CLOSED_CYCLE = 'Solo se pueden modificar compras de un ciclo abierto';
// Fase 3c-4: los ajustes de conciliación son inmutables (se corrige conciliando otra vez).
export const LOCK_ADJUSTMENT = 'Los ajustes de conciliación no se editan; concilia otra vez para corregir';
// Fase 11-1: el cobro de un trabajo se corrige desde el trabajo (la categoría sí cambia aquí).
export const LOCK_JOB_PAYMENT = 'Es el cobro de un trabajo: corrígelo desde Ingresos extra';
// Fase 12-1: motivos por los que un pago de tarjeta o un traspaso no se puede anular.
export const LOCK_REV_LEGACY_PAYMENT =
  'Este pago se registró antes de poder anularse: corrige la deuda con «Conciliar con el banco»';
export const LOCK_REV_LEGACY_TRANSFER = 'Este traspaso se registró antes de poder anularse';
export const LOCK_REV_CLOSED_PERIOD = 'Pertenece a un corte mensual cerrado: corrígelo en el corte';
export const LOCK_REV_CLOSED_CYCLE =
  'El pago pertenece a un ciclo ya cerrado: corrige la deuda con «Conciliar con el banco»';
// Se puede anular (sin contar los motivos): pago de tarjeta (la salida) o traspaso, de débito.
const REV_ELIGIBLE = Prisma.sql`(m.source = 'debit' AND ((m.kind = 'card_payment' AND m.flow = 'out') OR m.kind = 'transfer'))`;

// Orden y comparación keyset por cada sort. Todas las columnas del orden van en
// la MISMA dirección, así que la comparación de filas (tupla) es exacta.
const ORDER: Record<MovementSort, Prisma.Sql> = {
  date_desc: Prisma.sql`ORDER BY m.date DESC, m.created_at DESC, m.id DESC`,
  date_asc: Prisma.sql`ORDER BY m.date ASC, m.created_at ASC, m.id ASC`,
  amount_desc: Prisma.sql`ORDER BY m.amount DESC, m.date DESC, m.created_at DESC, m.id DESC`,
  amount_asc: Prisma.sql`ORDER BY m.amount ASC, m.date ASC, m.created_at ASC, m.id ASC`,
};

// Escapa los comodines de LIKE en el texto de búsqueda.
function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// Fila principal de una operación: la de salida (gasto/traspaso/pago) y, entre
// ellas, la de la cuenta principal. Mismo criterio para id, descripción, legs y
// las columnas de bloqueo (el servicio valida la fila cuyo id recibe).
const MAIN_FIRST = Prisma.sql`(d.type IN ('transfer_out', 'expense', 'credit_payment', 'loan_payment', 'loan_given', 'term_open', 'property_purchase', 'security_deposit_out', 'broker_deposit', 'job_refund')) DESC,
  (d.account_id = d.grp) DESC, d.created_at, d.id`;

export interface FeedQueryOptions {
  sort: MovementSort;
  cursor?: CursorPosition;
  limit: number; // se piden limit filas (el llamador suma 1 para saber si hay más)
}

export function feedSql(userId: string, f: MovementsFilterDto, o: FeedQueryOptions): Prisma.Sql {
  const where: Prisma.Sql[] = [];
  if (f.from) where.push(Prisma.sql`m.date >= ${f.from}::date`);
  if (f.to) where.push(Prisma.sql`m.date <= ${f.to}::date`);
  if (f.source) where.push(Prisma.sql`m.source = ${f.source}`);
  // Fix H1: la cuenta coincide si es la cuenta, su principal o una parte de la operación.
  if (f.account_id) where.push(Prisma.sql`(m.source = 'debit' AND ${f.account_id} = ANY(m.match_accounts))`);
  // Fase 3c-2: la tarjeta incluye sus compras Y los pagos ligados a ella (credit_card_id).
  if (f.card_id) {
    where.push(
      Prisma.sql`((m.source = 'credit' AND m.account_id = ${f.card_id}) OR (m.kind = 'card_payment' AND m.pay_card_id = ${f.card_id}))`,
    );
  }
  // Fase 3c-2: un ciclo = sus compras (cycle_id, respeta reasignaciones near-cutoff)
  // + los pagos ligados a su tarjeta registrados dentro del periodo del ciclo.
  if (f.cycle_id) {
    where.push(Prisma.sql`(
      (m.source = 'credit' AND m.cycle_id = ${f.cycle_id})
      OR (m.kind = 'adjustment' AND EXISTS (
        SELECT 1 FROM credit_adjustments a WHERE a.id = m.id AND a.previous_cycle_id = ${f.cycle_id}
      ))
      OR (m.kind = 'card_payment' AND EXISTS (
        SELECT 1 FROM credit_cycles c
        WHERE c.id = ${f.cycle_id} AND c.card_id = m.pay_card_id
          AND m.date BETWEEN c.start_date AND c.end_date
      ))
    )`);
  }
  if (f.kind?.length) where.push(Prisma.sql`m.kind IN (${Prisma.join(f.kind)})`);
  // Fase 7a-1: categoría efectiva (incluye las derivadas); "Sin categoría" = gasto o
  // depósito sin categoría. Con ambos filtros se combinan con OR.
  const catOr: Prisma.Sql[] = [];
  if (f.category?.length) catOr.push(Prisma.sql`m.category IN (${Prisma.join(f.category)})`);
  if (f.uncategorized) catOr.push(Prisma.sql`(m.kind IN ('expense', 'income') AND m.category IS NULL)`);
  if (catOr.length) where.push(Prisma.sql`(${Prisma.join(catOr, ' OR ')})`);
  if (f.q?.trim()) where.push(Prisma.sql`m.description ILIKE ${likePattern(f.q.trim())}`);

  if (o.cursor) {
    const c = o.cursor;
    const op = o.sort.endsWith('desc') ? Prisma.sql`<` : Prisma.sql`>`;
    where.push(
      o.sort.startsWith('amount')
        ? Prisma.sql`(m.amount, m.date, m.created_at, m.id) ${op} (${c.amount}::numeric, ${c.date}::date, ${c.createdAt}::timestamp(3), ${c.id})`
        : Prisma.sql`(m.date, m.created_at, m.id) ${op} (${c.date}::date, ${c.createdAt}::timestamp(3), ${c.id})`,
    );
  }
  const whereSql = where.length ? Prisma.sql`WHERE ${Prisma.join(where, ' AND ')}` : Prisma.empty;

  return Prisma.sql`
    WITH dt AS (
      SELECT t.id, t.operation_id, t.type::text AS type, t.amount, t.transaction_date, t.created_at,
             t.description, t.account_id, a.name AS acc_name, (a.archived_at IS NOT NULL) AS acc_archived,
             COALESCE(a.parent_id, a.id) AS grp, t.transfer_counterpart_id,
             t.credit_card_id, kc.name AS card_name, t.recurring_occurrence_id AS rec_occ_id, t.property_id AS prop_id,
             t.broker_id AS brk_id, t.job_id AS job_id, (t.job_payment_id IS NOT NULL) AS is_job_payment,
             -- Fase 7a-1: categoría guardada según el tipo; rendimiento → derivada.
             CASE t.type
               WHEN 'expense' THEN t.category::text
               WHEN 'deposit' THEN t.income_category::text
               WHEN 'interest' THEN 'RENDIMIENTOS'
             END AS cat,
             EXISTS (
               SELECT 1 FROM monthly_periods p
               WHERE p.user_id = ${userId} AND p.status = 'closed'
                 AND p.start_date <= t.transaction_date AND p.end_date >= t.transaction_date
             ) AS in_closed
      FROM debit_transactions t
      JOIN debit_accounts a ON a.id = t.account_id
      LEFT JOIN credit_cards kc ON kc.id = t.credit_card_id
      WHERE t.user_id = ${userId}
    ),
    -- Filas SIN operación (histórico y operaciones de una sola fila).
    debit_single AS (
      SELECT
        'debit'::text AS source, d.id, NULL::uuid AS operation_id,
        d.transaction_date AS date, d.created_at, d.description,
        CASE d.type
          WHEN 'expense' THEN 'expense' WHEN 'deposit' THEN 'income' WHEN 'interest' THEN 'interest'
          WHEN 'transfer_in' THEN 'transfer' WHEN 'transfer_out' THEN 'transfer'
          WHEN 'credit_payment' THEN 'card_payment' WHEN 'credit_payment_reversal' THEN 'card_payment'
          WHEN 'job_refund' THEN 'refund'
          WHEN 'loan_disbursement' THEN 'loan' WHEN 'loan_payment' THEN 'loan' WHEN 'loan_given' THEN 'loan' WHEN 'loan_collection' THEN 'loan'
          WHEN 'term_open' THEN 'investment' WHEN 'term_close' THEN 'investment'
          WHEN 'property_purchase' THEN 'property' WHEN 'property_sale' THEN 'property'
          WHEN 'security_deposit_in' THEN 'property' WHEN 'security_deposit_out' THEN 'property'
          WHEN 'broker_deposit' THEN 'broker' WHEN 'broker_withdrawal' THEN 'broker'
        END AS kind,
        CASE WHEN d.type IN ('deposit', 'interest', 'transfer_in', 'loan_disbursement', 'loan_collection', 'term_close', 'property_sale', 'security_deposit_in', 'broker_withdrawal', 'credit_payment_reversal') THEN 'in' ELSE 'out' END AS flow,
        d.amount, d.account_id, d.acc_name AS account_name, d.acc_archived AS account_archived,
        d.transfer_counterpart_id AS cp_id, cpa.name AS cp_name,
        d.cat AS category, NULL::boolean AS is_installment, NULL::int AS total_installments,
        NULL::int AS installments_remaining, NULL::numeric AS installment_amount, NULL::text AS cycle_id,
        '[]'::json AS legs, ARRAY[d.account_id, d.grp] AS match_accounts,
        d.type, d.in_closed, d.acc_archived AS lock_archived,
        NULL::numeric AS cashback_percentage, NULL::numeric AS cashback_amount,
        d.credit_card_id AS pay_card_id, d.card_name AS pay_card_name, d.rec_occ_id, d.prop_id, d.brk_id,
        d.job_id, d.is_job_payment AS lock_job
      FROM dt d
      LEFT JOIN debit_accounts cpa ON cpa.id = d.transfer_counterpart_id
      WHERE d.operation_id IS NULL
    ),
    -- Fix H1: filas CON operación → UN movimiento por operación con sus partes.
    ops_raw AS (
      SELECT
        d.operation_id,
        bool_or(d.type IN ('transfer_in', 'transfer_out')) AS is_transfer,
        -- Fase 10a-1: operación de inversión a plazo (cierre, o cierre + reinversión).
        bool_or(d.type IN ('term_open', 'term_close')) AS is_term,
        sum(d.amount) FILTER (WHERE d.type = 'term_open') AS term_out_amount,
        -- Fase 10a-2: operación de inmueble (compra/venta o depósito en garantía, con su parte retenida).
        bool_or(d.type IN ('property_purchase', 'property_sale', 'security_deposit_in', 'security_deposit_out')) AS is_property,
        sum(CASE WHEN d.type IN ('deposit', 'interest', 'transfer_in', 'loan_disbursement', 'loan_collection', 'term_close', 'property_sale', 'security_deposit_in', 'broker_withdrawal', 'credit_payment_reversal') THEN d.amount ELSE -d.amount END) AS net_in,
        (array_agg(d.prop_id) FILTER (WHERE d.prop_id IS NOT NULL))[1] AS prop_id,
        -- Fase 10b: depósito o retiro de una casa de bolsa (con su parte de rendimiento).
        bool_or(d.type IN ('broker_deposit', 'broker_withdrawal') OR (d.type = 'interest' AND d.brk_id IS NOT NULL)) AS is_broker,
        (array_agg(d.brk_id) FILTER (WHERE d.brk_id IS NOT NULL))[1] AS brk_id,
        -- Fase 11-1: trabajo ligado (cobro o costo) y cobro bloqueado.
        (array_agg(d.job_id) FILTER (WHERE d.job_id IS NOT NULL))[1] AS job_id,
        bool_or(d.is_job_payment) AS lock_job,
        min(d.type) AS any_type,
        min(d.transaction_date) AS date,
        min(d.created_at) AS created_at,
        (array_agg(d.id ORDER BY ${MAIN_FIRST}))[1] AS main_id,
        (array_agg(d.description ORDER BY ${MAIN_FIRST}))[1] AS description,
        (array_agg(d.type ORDER BY ${MAIN_FIRST}))[1] AS main_type,
        (array_agg(d.cat ORDER BY ${MAIN_FIRST}))[1] AS main_cat,
        (array_agg(d.in_closed ORDER BY ${MAIN_FIRST}))[1] AS main_closed,
        (array_agg(d.acc_archived ORDER BY ${MAIN_FIRST}))[1] AS main_archived,
        (array_agg(d.credit_card_id ORDER BY ${MAIN_FIRST}))[1] AS pay_card_id,
        (array_agg(d.card_name ORDER BY ${MAIN_FIRST}))[1] AS pay_card_name,
        (array_agg(d.rec_occ_id ORDER BY ${MAIN_FIRST}))[1] AS rec_occ_id,
        sum(d.amount) FILTER (WHERE d.type = 'transfer_out') AS out_amount,
        sum(d.amount) AS total_amount,
        (array_agg(d.grp ORDER BY d.created_at)
           FILTER (WHERE d.type IN ('transfer_out', 'expense', 'credit_payment', 'loan_payment', 'loan_given', 'term_open', 'property_purchase', 'security_deposit_out', 'broker_deposit', 'job_refund')))[1] AS out_grp,
        (array_agg(d.grp ORDER BY d.created_at)
           FILTER (WHERE d.type IN ('transfer_in', 'deposit', 'interest', 'loan_disbursement', 'loan_collection', 'term_close', 'property_sale', 'security_deposit_in', 'broker_withdrawal', 'credit_payment_reversal')))[1] AS in_grp,
        json_agg(json_build_object(
          'account_id', d.account_id,
          'account_name', d.acc_name,
          'flow', CASE WHEN d.type IN ('deposit', 'interest', 'transfer_in', 'loan_disbursement', 'loan_collection', 'term_close', 'property_sale', 'security_deposit_in', 'broker_withdrawal', 'credit_payment_reversal') THEN 'in' ELSE 'out' END,
          'amount', d.amount::text
        ) ORDER BY ${MAIN_FIRST}) AS legs,
        array_agg(DISTINCT d.account_id) || array_agg(DISTINCT d.grp) AS match_accounts
      FROM dt d
      WHERE d.operation_id IS NOT NULL
      GROUP BY d.operation_id
    ),
    debit_ops AS (
      SELECT
        'debit'::text AS source, r.main_id AS id, r.operation_id, r.date, r.created_at, r.description,
        CASE
          WHEN r.is_transfer THEN 'transfer'
          WHEN r.is_term THEN 'investment'
          WHEN r.is_property THEN 'property'
          WHEN r.is_broker THEN 'broker'
          WHEN r.any_type = 'expense' THEN 'expense'
          WHEN r.any_type = 'deposit' THEN 'income'
          WHEN r.any_type = 'interest' THEN 'interest'
          WHEN r.any_type IN ('credit_payment', 'credit_payment_reversal') THEN 'card_payment'
          WHEN r.any_type = 'job_refund' THEN 'refund'
          WHEN r.any_type IN ('loan_disbursement', 'loan_payment', 'loan_given', 'loan_collection') THEN 'loan'
        END AS kind,
        CASE
          WHEN r.is_term THEN CASE WHEN r.term_out_amount IS NULL THEN 'in' ELSE 'out' END
          WHEN r.is_property OR r.is_broker THEN CASE WHEN r.net_in >= 0 THEN 'in' ELSE 'out' END
          WHEN NOT r.is_transfer AND r.any_type IN ('deposit', 'interest', 'loan_disbursement', 'loan_collection', 'credit_payment_reversal') THEN 'in' ELSE 'out'
        END AS flow,
        CASE
          WHEN r.is_transfer THEN COALESCE(r.out_amount, r.total_amount)
          WHEN r.is_term THEN COALESCE(r.term_out_amount, r.total_amount) -- reinversión: lo que se volvió a invertir
          WHEN r.is_property OR r.is_broker THEN abs(r.net_in) -- devolución con retención: lo que salió neto
          ELSE r.total_amount
        END AS amount,
        acc.id AS account_id, acc.name AS account_name, (acc.archived_at IS NOT NULL) AS account_archived,
        CASE WHEN r.is_transfer THEN cp.id END AS cp_id,
        CASE WHEN r.is_transfer THEN cp.name END AS cp_name,
        CASE WHEN r.is_transfer OR r.is_term OR r.is_property OR r.is_broker THEN NULL ELSE r.main_cat END, NULL::boolean, NULL::int, NULL::int, NULL::numeric, NULL::text,
        r.legs, r.match_accounts,
        r.main_type, r.main_closed, r.main_archived, NULL::numeric, NULL::numeric,
        r.pay_card_id, r.pay_card_name, r.rec_occ_id, r.prop_id, r.brk_id,
        r.job_id, r.lock_job
      FROM ops_raw r
      JOIN debit_accounts acc ON acc.id = COALESCE(r.out_grp, r.in_grp)
      LEFT JOIN debit_accounts cp ON r.is_transfer AND cp.id = r.in_grp
    ),
    -- Débito: editable/lock_reason con el orden de loadEditable (tipo → periodo → archivada → cobro de trabajo).
    debit_all AS (
      SELECT x.*,
        (x.type IN ('deposit', 'expense') AND NOT x.in_closed AND NOT x.lock_archived AND NOT x.lock_job) AS editable,
        CASE
          WHEN x.type NOT IN ('deposit', 'expense') THEN ${LOCK_SYSTEM}
          WHEN x.in_closed THEN ${LOCK_CLOSED_PERIOD}
          WHEN x.lock_archived THEN ${LOCK_ACCOUNT_ARCHIVED}
          WHEN x.lock_job THEN ${LOCK_JOB_PAYMENT}
        END AS lock_reason
      FROM (SELECT * FROM debit_single UNION ALL SELECT * FROM debit_ops) x
    ),
    -- Crédito: orden de TransactionsService.update/remove (tarjeta archivada → ciclo abierto).
    credit_rows AS (
      SELECT
        'credit'::text AS source, t.id, NULL::uuid AS operation_id, t.transaction_date AS date, t.created_at,
        t.description, 'expense'::text AS kind, 'out'::text AS flow, t.amount, t.card_id AS account_id,
        k.name AS account_name, (k.archived_at IS NOT NULL) AS account_archived, NULL AS cp_id, NULL AS cp_name,
        t.category::text AS category, t.is_installment, t.total_installments, t.installments_remaining,
        t.installment_amount, t.cycle_id, '[]'::json AS legs, ARRAY[t.card_id] AS match_accounts,
        NULL::text AS type, NULL::boolean AS in_closed, NULL::boolean AS lock_archived,
        CASE WHEN t.has_cashback THEN t.cashback_percentage END AS cashback_percentage,
        CASE WHEN t.has_cashback THEN t.cashback_amount END AS cashback_amount,
        NULL::text AS pay_card_id, NULL::text AS pay_card_name, t.recurring_occurrence_id AS rec_occ_id,
        t.property_id AS prop_id, NULL::text AS brk_id,
        t.job_id, false AS lock_job, -- Fase 11-1
        (k.archived_at IS NULL AND c.status = 'open') AS editable,
        CASE
          WHEN k.archived_at IS NOT NULL THEN ${LOCK_CARD_ARCHIVED}
          WHEN c.status <> 'open' THEN ${LOCK_CLOSED_CYCLE}
        END AS lock_reason
      FROM credit_transactions t
      JOIN credit_cards k ON k.id = t.card_id
      JOIN credit_cycles c ON c.id = t.cycle_id
      WHERE k.user_id = ${userId}
    ),
    -- Fase 3c-4: ajustes de conciliación con el banco (cargo = sale/sube deuda; abono = entra).
    credit_adj AS (
      SELECT
        'credit'::text AS source, a.id, NULL::uuid AS operation_id, a.adjustment_date AS date, a.created_at,
        (CASE a.reason
          WHEN 'interest' THEN 'Ajuste con el banco: intereses'
          WHEN 'fee' THEN 'Ajuste con el banco: comisión'
          WHEN 'tax' THEN 'Ajuste con el banco: IVA'
          WHEN 'bonus' THEN 'Ajuste con el banco: bonificación'
          ELSE 'Ajuste con el banco'
        END || COALESCE(' · ' || a.note, ''))::varchar AS description,
        'adjustment'::text AS kind, (CASE a.kind WHEN 'charge' THEN 'out' ELSE 'in' END)::text AS flow, a.amount,
        a.card_id AS account_id, k.name AS account_name, (k.archived_at IS NOT NULL) AS account_archived,
        NULL AS cp_id, NULL AS cp_name,
        -- Fase 7a-1: interés, comisión o IVA → "Comisiones e intereses" (derivada, no editable).
        (CASE WHEN a.reason IN ('interest', 'fee', 'tax') THEN 'COMISIONES_INTERESES' END)::text AS category,
        false AS is_installment, NULL::int AS total_installments,
        NULL::int AS installments_remaining, NULL::numeric AS installment_amount, a.cycle_id, '[]'::json AS legs,
        ARRAY[a.card_id] AS match_accounts, NULL::text AS type, NULL::boolean AS in_closed, NULL::boolean AS lock_archived,
        NULL::numeric AS cashback_percentage, NULL::numeric AS cashback_amount,
        NULL::text AS pay_card_id, NULL::text AS pay_card_name, NULL::text AS rec_occ_id, NULL::text AS prop_id, NULL::text AS brk_id,
        NULL::text AS job_id, false AS lock_job,
        false AS editable, ${LOCK_ADJUSTMENT}::text AS lock_reason
      FROM credit_adjustments a
      JOIN credit_cards k ON k.id = a.card_id
      WHERE a.user_id = ${userId}
    )
    -- Fase 8a-1: plantilla recurrente del movimiento (por su ocurrencia).
    SELECT m.*, ro.template_id AS rec_template_id, ro.due_date AS rec_due_date, rt.description AS rec_description,
           pr.name AS prop_name, -- Fase 10a-2
           bk.name AS brk_name, -- Fase 10b
           jb.description AS job_name, -- Fase 11-1
           -- Fase 12-1: anulación (pago de tarjeta o traspaso). Mismo orden de motivos que
           -- MovementReversalService.check: rol → anterior a v1.25.0 → corte cerrado → ciclo cerrado →
           -- cuenta archivada → tarjeta archivada.
           CASE WHEN rv.of_op IS NOT NULL THEN 'reversal' WHEN rv.by_op IS NOT NULL THEN 'reversed' END AS rev_role,
           COALESCE(rv.of_op, rv.by_op)::text AS rev_operation_id,
           COALESCE(rv.of_date, rv.by_date) AS rev_date,
           ${REV_ELIGIBLE} AS rev_eligible,
           CASE
             WHEN NOT ${REV_ELIGIBLE} OR rv.of_op IS NOT NULL OR rv.by_op IS NOT NULL THEN NULL
             WHEN m.operation_id IS NULL OR (m.kind = 'card_payment' AND rv.alloc_id IS NULL) THEN
               CASE m.kind WHEN 'card_payment' THEN ${LOCK_REV_LEGACY_PAYMENT} ELSE ${LOCK_REV_LEGACY_TRANSFER} END
             WHEN m.in_closed THEN ${LOCK_REV_CLOSED_PERIOD}
             WHEN m.kind = 'card_payment' AND rv.alloc_cycle_status <> 'open' THEN ${LOCK_REV_CLOSED_CYCLE}
             WHEN rv.any_archived THEN ${LOCK_ACCOUNT_ARCHIVED}
             WHEN m.kind = 'card_payment' AND rv.card_archived THEN ${LOCK_CARD_ARCHIVED}
           END::text AS reversal_block
    FROM (
      SELECT * FROM debit_all
      UNION ALL SELECT * FROM credit_rows
      UNION ALL SELECT * FROM credit_adj
    ) m
    LEFT JOIN recurring_occurrences ro ON ro.id = m.rec_occ_id
    LEFT JOIN recurring_templates rt ON rt.id = ro.template_id
    LEFT JOIN properties pr ON pr.id = m.prop_id
    LEFT JOIN brokers bk ON bk.id = m.brk_id
    LEFT JOIN jobs jb ON jb.id = m.job_id
    LEFT JOIN LATERAL (
      SELECT
        (SELECT o.operation_id FROM debit_transactions x JOIN debit_transactions o ON o.id = x.reversal_of
          WHERE x.operation_id = m.operation_id LIMIT 1) AS of_op,
        (SELECT o.transaction_date FROM debit_transactions x JOIN debit_transactions o ON o.id = x.reversal_of
          WHERE x.operation_id = m.operation_id LIMIT 1) AS of_date,
        (SELECT x.operation_id FROM debit_transactions x JOIN debit_transactions o ON o.id = x.reversal_of
          WHERE o.operation_id = m.operation_id LIMIT 1) AS by_op,
        (SELECT x.transaction_date FROM debit_transactions x JOIN debit_transactions o ON o.id = x.reversal_of
          WHERE o.operation_id = m.operation_id LIMIT 1) AS by_date,
        pa.id AS alloc_id, pc.status::text AS alloc_cycle_status, (pk.archived_at IS NOT NULL) AS card_archived,
        EXISTS (SELECT 1 FROM debit_transactions x JOIN debit_accounts a ON a.id = x.account_id
                 WHERE x.operation_id = m.operation_id AND a.archived_at IS NOT NULL) AS any_archived
      FROM (SELECT 1) one
      LEFT JOIN credit_payment_allocations pa ON pa.operation_id = m.operation_id
      LEFT JOIN credit_cycles pc ON pc.id = pa.current_cycle_id
      LEFT JOIN credit_cards pk ON pk.id = pa.card_id
    ) rv ON m.source = 'debit' AND m.operation_id IS NOT NULL AND m.kind IN ('card_payment', 'transfer')
    ${whereSql}
    ${ORDER[o.sort]}
    LIMIT ${o.limit}
  `;
}
