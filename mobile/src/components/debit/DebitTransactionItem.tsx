import { Text, View } from 'react-native';
import type { DebitTransaction, DebitTxType } from '@finanzapp/contracts';
import { formatCurrency, formatDate } from '@/lib/format';
import { categoryLabel } from '@/constants/categories';
import { metaOf } from '@/lib/labelOf';

const TYPE_META: Record<
  DebitTxType,
  { label: string; positive: boolean }
> = {
  deposit: { label: 'Depósito', positive: true },
  interest: { label: 'Rendimiento', positive: true },
  transfer_in: { label: 'Transferencia recibida', positive: true },
  expense: { label: 'Gasto', positive: false },
  credit_payment: { label: 'Pago de crédito', positive: false },
  transfer_out: { label: 'Transferencia enviada', positive: false },
  loan_disbursement: { label: 'Desembolso de préstamo', positive: true }, // Fase 9-1 (no es ingreso)
  loan_payment: { label: 'Pago de préstamo', positive: false }, // Fase 9-1 (capital no es gasto)
  loan_given: { label: 'Préstamo otorgado', positive: false }, // Fase 9-2 (no es gasto)
  loan_collection: { label: 'Cobro de préstamo', positive: true }, // Fase 9-2 (no es ingreso)
  term_open: { label: 'Apertura de inversión a plazo', positive: false }, // Fase 10a-1 (no es gasto)
  term_close: { label: 'Capital de inversión a plazo', positive: true }, // Fase 10a-1 (no es ingreso)
  property_purchase: { label: 'Compra de inmueble', positive: false }, // Fase 10a-2 (no es gasto)
  property_sale: { label: 'Venta de inmueble', positive: true }, // Fase 10a-2 (no es ingreso)
  security_deposit_in: { label: 'Depósito en garantía recibido', positive: true }, // Fase 10a-2 (pasivo)
  security_deposit_out: { label: 'Depósito en garantía devuelto', positive: false },
  broker_deposit: { label: 'Depósito a casa de bolsa', positive: false }, // Fase 10b (traspaso; no es gasto)
  broker_withdrawal: { label: 'Retiro de casa de bolsa', positive: true }, // Fase 10b (capital; no es ingreso)
  credit_payment_reversal: { label: 'Anulación de pago de tarjeta', positive: true }, // Fase 12-1 (ni ingreso ni gasto)
  job_refund: { label: 'Devolución de venta', positive: false }, // Fase 12-1 (resta del ingreso; no es gasto)
};

export function DebitTransactionItem({
  transaction,
}: {
  transaction: DebitTransaction;
}) {
  const t = transaction;
  const meta = metaOf(TYPE_META, t.type, { label: t.type, positive: false });
  const sign = meta.positive ? '+' : '−';

  return (
    <View className="flex-row items-center border-b border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
      <View className="flex-1 pr-3">
        <Text className="text-base text-gray-900 dark:text-gray-100" numberOfLines={1}>
          {t.description}
        </Text>
        {/* Fase 7a-1: categoría como en crédito (gasto/depósito; rendimientos derivada). */}
        {t.category ? (
          <Text className="mt-0.5 text-xs text-gray-500 dark:text-gray-400" numberOfLines={1}>
            {categoryLabel(t.category)}
          </Text>
        ) : null}
        <Text className="mt-0.5 text-xs text-gray-400 dark:text-gray-500">
          {meta.positive ? '▲' : '▼'} {meta.label} · {formatDate(t.transaction_date)}
        </Text>
      </View>
      <Text
        className={`text-base font-semibold ${meta.positive ? 'text-success' : 'text-danger'}`}
      >
        {sign}
        {formatCurrency(t.amount)}
      </Text>
    </View>
  );
}
