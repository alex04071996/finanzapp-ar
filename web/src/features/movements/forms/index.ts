// Formularios de registro reutilizables (Fase 3c-1). Cada uno es independiente:
// la barra superior los monta con un selector de tipo; las páginas de Crédito y
// Débito (3c-2/3c-3) los montan con la tarjeta o cuenta fija.
export { CreditPurchaseForm, type CreditEdit } from './CreditPurchaseForm';
export { DebitDepositForm, DebitExpenseForm, type DebitEdit } from './DebitMovementForm';
export { TransferForm } from './TransferForm';
export { CardPaymentForm } from './CardPaymentForm';
export type { MovementFormProps } from './types';
