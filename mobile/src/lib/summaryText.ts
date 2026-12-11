import type { SummaryResponse } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from './format';

export function buildSummaryText(data: SummaryResponse): string {
  const now = new Date();
  const lines: string[] = [];

  lines.push('FinanzApp — Resumen financiero');
  lines.push(`Generado: ${formatDate(now.toISOString().slice(0, 10))}`);
  lines.push('──────────────────────────────');
  lines.push(`LIQUIDEZ NETA: ${formatCurrency(data.net_position)}`);
  lines.push('');

  lines.push('CRÉDITO');
  lines.push(`Deuda actual:        ${formatCurrency(data.credit.current_debt)}`);
  lines.push(`Cashback acumulado:  ${formatCurrency(data.credit.total_cashback)}`);
  lines.push(
    `Planes a meses:      ${data.credit.active_installment_plans.count} activos`,
  );
  if (data.credit.upcoming_payments.length > 0) {
    lines.push('');
    lines.push('Próximos pagos:');
    for (const p of data.credit.upcoming_payments) {
      lines.push(
        `· ${p.card_name} — ${formatCurrency(p.estimated_amount)} el ${formatDate(p.payment_due)}`,
      );
    }
  }
  lines.push('');

  lines.push('DÉBITO');
  lines.push(`Total efectivo:      ${formatCurrency(data.debit.total_cash)}`);
  lines.push(`Total inversiones:   ${formatCurrency(data.debit.total_investment)}`);
  lines.push(`Balance total:       ${formatCurrency(data.debit.total_balance)}`);
  if (data.debit.accounts.length > 0) {
    lines.push('');
    lines.push('Cuentas:');
    for (const a of data.debit.accounts) {
      const tipo = a.type === 'investment' ? 'ahorro con rendimiento' : 'efectivo';
      lines.push(`· ${a.name} (${tipo}): ${formatCurrency(a.total)}`);
    }
  }

  return lines.join('\n');
}
