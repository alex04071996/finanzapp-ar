import type { PaymentFrequency } from '@finanzapp/contracts';

export const FREQUENCY_LABELS: Record<PaymentFrequency, string> = {
  daily: 'Diaria',
  monthly: 'Mensual',
  quarterly: 'Trimestral',
  four_monthly: 'Cuatrimestral',
  semi_annual: 'Semestral',
};

export const FREQUENCY_OPTIONS: { value: PaymentFrequency; label: string }[] = [
  { value: 'daily', label: 'Diaria' },
  { value: 'monthly', label: 'Mensual' },
  { value: 'quarterly', label: 'Trimestral' },
  { value: 'four_monthly', label: 'Cuatrimestral' },
  { value: 'semi_annual', label: 'Semestral' },
];
