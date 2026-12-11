import { Prisma } from '@prisma/client';

// ─────────────────────────────────────────────────────────────────────────
// Fase 7a-2 — DEFINICIONES de gasto e ingreso para estadísticas. ÚNICO lugar
// donde viven (ARCHITECTURE §4 "Estadísticas"); todas las vistas agregan sobre
// statRowsSql. Cambiarlas aquí cambia todo y la prueba de consistencia con el
// feed (stats.db.spec.ts) debe seguir pasando.
//
//  Gasto (kind = 'expense'):
//   - compras con tarjeta por su MONTO TOTAL en la fecha de compra (también las
//     de meses: Opción A), con su categoría;
//   - gastos de débito (todas las filas: una operación que drena excedente +
//     principal suma sus partes), con su categoría;
//   - ajustes con el banco por interés, comisión o IVA → 'COMISIONES_INTERESES'
//     (cargo suma, abono resta).
//  Ingreso (kind = 'income'):
//   - depósitos con su categoría de ingreso;
//   - rendimientos → 'RENDIMIENTOS'.
//   - de cada pago de préstamo, el interés + IVA → 'COMISIONES_INTERESES' (Fase 9-1).
//   - Fase 11-1: de cada cobro de un trabajo con desglose, MENOS el IVA neto por
//     pagar (IVA trasladado − IVA retenido), con la fuente del cobro: ingreso =
//     neto − IVA neto por pagar.
//  No cuentan: pagos de tarjeta, traspasos, ajustes por bonificación u otro, ni el
//  capital, desembolso o abonos de préstamos.
//  Cuentas y tarjetas archivadas SÍ cuentan. Mes = mes calendario de la fecha
//  civil del movimiento (date-only).
// ─────────────────────────────────────────────────────────────────────────

export const ADJUSTMENT_EXPENSE_REASONS = ['interest', 'fee', 'tax'] as const;

// from/to: 'YYYY-MM-DD' (inclusive). Filas con: date, kind ('expense'|'income'), source ('credit'|'debit'),
// category (text|null), amount (numeric, con signo en ajustes) y, desde la Fase 8b-2, dos marcas para la
// proyección: recurring (el movimiento salió de una plantilla recurrente) e installment (compra a meses);
// Fase 10a-1: term (rendimiento de una inversión a plazo; 10a-2: renta; 11-1: cobro de un trabajo).
export function statRowsSql(userId: string, from: string, to: string): Prisma.Sql {
  return Prisma.sql`
    SELECT t.transaction_date AS date, 'expense'::text AS kind, 'credit'::text AS source,
           t.category::text AS category, t.amount,
           (t.recurring_occurrence_id IS NOT NULL) AS recurring, t.is_installment AS installment,
           false AS term
      FROM credit_transactions t
     WHERE t.user_id = ${userId} AND t.transaction_date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    SELECT d.transaction_date, 'expense', 'debit', d.category::text, d.amount,
           (d.recurring_occurrence_id IS NOT NULL), false, false
      FROM debit_transactions d
     WHERE d.user_id = ${userId} AND d.type = 'expense' AND d.transaction_date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    SELECT a.adjustment_date, 'expense', 'credit', 'COMISIONES_INTERESES',
           CASE a.kind WHEN 'charge' THEN a.amount ELSE -a.amount END, false, false, false
      FROM credit_adjustments a
     WHERE a.user_id = ${userId} AND a.reason::text IN (${Prisma.join([...ADJUSTMENT_EXPENSE_REASONS])})
       AND a.adjustment_date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    -- Fase 9-1: de cada pago de préstamo solo el INTERÉS + IVA es gasto ("Comisiones e
    -- intereses"); el capital, el desembolso y los abonos no son ingreso ni gasto.
    SELECT p.date, 'expense', 'debit', 'COMISIONES_INTERESES', p.interest + p.vat,
           (p.recurring_occurrence_id IS NOT NULL), false, false
      FROM loan_payments p
     WHERE p.user_id = ${userId} AND p.interest + p.vat > 0 AND p.date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    -- Fase 10a-2: la renta de un contrato (y lo retenido de su depósito) cuenta como ingreso; la columna
    -- term la marca para que la proyección la saque de sus promedios (proyecta las rentas por contrato).
    -- Fase 11-1: igual el cobro de un trabajo (la proyección suma los cobros esperados por mes).
    SELECT d.transaction_date, 'income', 'debit', d.income_category::text, d.amount,
           (d.recurring_occurrence_id IS NOT NULL), false, (d.rental_contract_id IS NOT NULL OR d.job_id IS NOT NULL)
      FROM debit_transactions d
     WHERE d.user_id = ${userId} AND d.type = 'deposit' AND d.transaction_date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    -- Fase 11-1: IVA neto por pagar de un cobro con factura → resta del ingreso (misma fuente y fecha que su
    -- depósito; el depósito puede venir dividido por el tope: la resta va una sola vez por cobro).
    SELECT p.date, 'income', 'debit',
           (SELECT d.income_category::text FROM debit_transactions d WHERE d.job_payment_id = p.id ORDER BY d.created_at, d.id LIMIT 1),
           -(p.vat - p.vat_withheld), false, false, true
      FROM job_payments p
     WHERE p.user_id = ${userId} AND p.vat IS NOT NULL AND p.vat <> p.vat_withheld
       AND p.date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    -- Fase 12-1: devolución de un trabajo o venta → resta del ingreso de la fuente del trabajo en el mes
    -- de la devolución (no reescribe meses pasados); con factura, solo la parte proporcional (income_amount).
    -- Marcada term como los cobros: la proyección no la promedia.
    SELECT r.date, 'income', 'debit', j.income_category::text, -r.income_amount, false, false, true
      FROM job_refunds r
      JOIN jobs j ON j.id = r.job_id
     WHERE r.user_id = ${userId} AND r.date BETWEEN ${from}::date AND ${to}::date
    UNION ALL
    -- Fase 10a-1: el rendimiento de una inversión a plazo cuenta igual; la columna term lo marca para que
    -- la proyección lo saque de sus promedios (proyecta cada vencimiento por inversión).
    -- Fase 10b: la parte "rendimiento" de un retiro de casa de bolsa también cuenta (los dividendos
    -- sin retirar no son filas de débito: no cuentan) y se marca: la proyección no proyecta el mercado.
    SELECT d.transaction_date, 'income', 'debit', 'RENDIMIENTOS', d.amount, false, false,
           (d.term_investment_id IS NOT NULL OR d.broker_id IS NOT NULL)
      FROM debit_transactions d
     WHERE d.user_id = ${userId} AND d.type = 'interest' AND d.transaction_date BETWEEN ${from}::date AND ${to}::date
  `;
}

// Fase 11-2 — desglose del ingreso EXTRA por tipo y origen del trabajo: el ingreso de cada
// cobro (neto − IVA neto por pagar, la misma regla de arriba) cuya fuente (la del depósito)
// es extra. Lo extra sin trabajo = total extra − Σ de estas filas (stats-compute).
export function extraByJobSql(userId: string, from: string, to: string, categories: readonly string[]): Prisma.Sql {
  return Prisma.sql`
    SELECT j.kind::text AS kind, j.origin,
           sum(p.net_amount - (COALESCE(p.vat, 0) - COALESCE(p.vat_withheld, 0)))::text AS amount
      FROM job_payments p
      JOIN jobs j ON j.id = p.job_id
     WHERE p.user_id = ${userId} AND p.date BETWEEN ${from}::date AND ${to}::date
       AND (SELECT d.income_category::text FROM debit_transactions d WHERE d.job_payment_id = p.id ORDER BY d.created_at, d.id LIMIT 1)
           IN (${Prisma.join([...categories])})
     GROUP BY 1, 2
    UNION ALL
    -- Fase 12-1: las devoluciones del mes restan de su tipo y origen (fuente = la del trabajo).
    SELECT j.kind::text, j.origin, (-sum(r.income_amount))::text
      FROM job_refunds r
      JOIN jobs j ON j.id = r.job_id
     WHERE r.user_id = ${userId} AND r.date BETWEEN ${from}::date AND ${to}::date
       AND j.income_category::text IN (${Prisma.join([...categories])})
     GROUP BY 1, 2
  `;
}

// Fase 8b-2 — GASTO VARIABLE por mes (proyección): el mismo gasto de arriba SIN
// los movimientos de plantillas recurrentes (van en "fijos y servicios") ni las
// compras a meses (van por su cuota en "cuotas a meses"): nada cuenta dos veces.
export function variableExpenseSql(userId: string, from: string, to: string): Prisma.Sql {
  return Prisma.sql`
    SELECT to_char(r.date, 'YYYY-MM') AS month, sum(r.amount)::text AS amount
      FROM (${statRowsSql(userId, from, to)}) r
     WHERE r.kind = 'expense' AND NOT r.recurring AND NOT r.installment
     GROUP BY 1`;
}

// Agregado por mes / tipo / origen / categoría.
// Fase 10a-1: `excludeTerm` (proyección) deja fuera los rendimientos de inversiones a plazo
// (Fase 10a-2: y las rentas de contratos, que la proyección suma por plantilla).
export function monthlyAggregateSql(userId: string, from: string, to: string, excludeTerm = false): Prisma.Sql {
  return Prisma.sql`
    SELECT to_char(r.date, 'YYYY-MM') AS month, r.kind, r.source, r.category, sum(r.amount)::text AS amount
      FROM (${statRowsSql(userId, from, to)}) r
     ${excludeTerm ? Prisma.sql`WHERE NOT r.term` : Prisma.empty}
     GROUP BY 1, 2, 3, 4`;
}

// Cashback GENERADO por las compras del mes (los ajustes manuales no cuentan).
export function cashbackSql(userId: string, from: string, to: string): Prisma.Sql {
  return Prisma.sql`
    SELECT to_char(t.transaction_date, 'YYYY-MM') AS month, sum(t.cashback_amount)::text AS amount
      FROM credit_transactions t
     WHERE t.user_id = ${userId} AND t.has_cashback AND t.cashback_amount IS NOT NULL
       AND t.transaction_date BETWEEN ${from}::date AND ${to}::date
     GROUP BY 1`;
}

// Primer mes con gasto o ingreso (cualquier fecha).
export function firstMonthSql(userId: string): Prisma.Sql {
  return Prisma.sql`
    SELECT to_char(min(r.date), 'YYYY-MM') AS month
      FROM (${statRowsSql(userId, '1900-01-01', '9999-12-31')}) r`;
}

// "Gasto no registrado" detectado por el corte mensual en ese periodo (informativo).
export function unregisteredExpenseSql(userId: string, from: string, to: string): Prisma.Sql {
  return Prisma.sql`
    SELECT to_char(make_date(p.period_year, p.period_month, 1), 'YYYY-MM') AS month,
           sum(abs(r.difference))::text AS amount
      FROM monthly_reconciliation r
      JOIN monthly_periods p ON p.id = r.period_id
     WHERE p.user_id = ${userId} AND r.difference_type = 'unregistered_expense'
       AND make_date(p.period_year, p.period_month, 1) BETWEEN ${from}::date AND ${to}::date
     GROUP BY 1`;
}
