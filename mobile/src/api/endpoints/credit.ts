import { apiClient } from '../client';
import type {
  CreditAdjustment,
  CashbackInfo,
  CreateCardRequest,
  CreateCreditTransactionRequest,
  CreditCard,
  CreditCycle,
  CreditCycleWithBalance,
  CreditTransaction,
  NearCutoffAssignment,
  PaginatedResponse,
  PaymentRequest,
  PaymentResponse,
  ReconcileCashbackRequest,
  RedeemResponse,
  ResolveNearCutoffResponse,
  UpdateCardRequest,
  UpdateCreditTransactionRequest,
} from '@finanzapp/contracts';

// Nota (Fase 2): los cuerpos ya llegan en formato de cable (dinero como number);
// los formularios convierten su estado string → number al llamar a estos métodos.

export const creditApi = {
  // ── Tarjetas ──
  async getCards(): Promise<CreditCard[]> {
    const { data } = await apiClient.get<CreditCard[]>('/api/credit/cards');
    return data;
  },
  async getCard(id: string): Promise<CreditCard> {
    const { data } = await apiClient.get<CreditCard>(`/api/credit/cards/${id}`);
    return data;
  },
  async createCard(payload: CreateCardRequest): Promise<CreditCard> {
    const { data } = await apiClient.post<CreditCard>(
      '/api/credit/cards',
      payload,
    );
    return data;
  },
  async updateCard(
    id: string,
    payload: UpdateCardRequest,
  ): Promise<CreditCard> {
    const { data } = await apiClient.patch<CreditCard>(
      `/api/credit/cards/${id}`,
      payload,
    );
    return data;
  },
  async deleteCard(id: string): Promise<void> {
    await apiClient.delete(`/api/credit/cards/${id}`);
  },

  // ── Ciclos ──
  async getCurrentCycle(cardId: string): Promise<CreditCycleWithBalance> {
    const { data } = await apiClient.get<CreditCycleWithBalance>(
      `/api/credit/cards/${cardId}/cycles/current`,
    );
    return data;
  },
  async getCycles(cardId: string, offset = 0): Promise<CreditCycle[]> {
    const { data } = await apiClient.get<PaginatedResponse<CreditCycle>>(
      `/api/credit/cards/${cardId}/cycles`,
      { params: { limit: 12, offset } },
    );
    return data.items;
  },
  // Registro de pago (modelo de ciclos Fix B): se aplica al ciclo cerrado con
  // deuda o, si no hay, como adelanto al ciclo abierto.
  async makePayment(
    cardId: string,
    data: PaymentRequest,
  ): Promise<PaymentResponse> {
    const { data: res } = await apiClient.post<PaymentResponse>(
      `/api/credit/cards/${cardId}/payment`,
      data,
    );
    return res;
  },
  // Confirmación permanente de a qué ciclo pertenecen las compras near-cutoff
  // (Fix I): reemplaza la reasignación una-por-una, se persiste en BD.
  async resolveNearCutoff(
    cardId: string,
    assignments: NearCutoffAssignment[],
  ): Promise<ResolveNearCutoffResponse> {
    const { data } = await apiClient.post<ResolveNearCutoffResponse>(
      `/api/credit/cards/${cardId}/near-cutoff/resolve`,
      { assignments },
    );
    return data;
  },

  // ── Transacciones ──
  async getTransactions(params: {
    cardId?: string;
    cycleId?: string;
    limit?: number;
    offset?: number;
  }): Promise<CreditTransaction[]> {
    const { data } = await apiClient.get<CreditTransaction[]>(
      '/api/credit/transactions',
      { params },
    );
    return data;
  },
  async createTransaction(
    payload: CreateCreditTransactionRequest,
  ): Promise<CreditTransaction> {
    const { data } = await apiClient.post<CreditTransaction>(
      '/api/credit/transactions',
      payload,
    );
    return data;
  },
  async updateTransaction(
    id: string,
    payload: UpdateCreditTransactionRequest,
  ): Promise<CreditTransaction> {
    const { data } = await apiClient.patch<CreditTransaction>(
      `/api/credit/transactions/${id}`,
      payload,
    );
    return data;
  },
  async deleteTransaction(id: string): Promise<void> {
    await apiClient.delete(`/api/credit/transactions/${id}`);
  },

  // ── Cashback ──
  // Fase 5: ajustes de conciliación con el banco de la tarjeta (más reciente primero).
  async getAdjustments(cardId: string): Promise<CreditAdjustment[]> {
    const { data } = await apiClient.get<CreditAdjustment[]>(`/api/credit/cards/${cardId}/adjustments`);
    return data;
  },

  async getCashback(cardId: string): Promise<CashbackInfo> {
    const { data } = await apiClient.get<CashbackInfo>(
      `/api/credit/cards/${cardId}/cashback`,
    );
    return data;
  },
  async redeemCashback(cardId: string): Promise<RedeemResponse> {
    const { data } = await apiClient.post<RedeemResponse>(
      `/api/credit/cards/${cardId}/cashback/redeem`,
    );
    return data;
  },
  // Ajuste manual al valor real del banco (Fix R1).
  async reconcileCashback(
    cardId: string,
    payload: ReconcileCashbackRequest,
  ): Promise<CashbackInfo> {
    const { data } = await apiClient.post<CashbackInfo>(
      `/api/credit/cards/${cardId}/cashback/reconcile`,
      payload,
    );
    return data;
  },
};
