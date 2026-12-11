import { apiClient } from '../client';
import type {
  ClassifyReconciliationRequest,
  ClosePeriodRequest,
  ClosePeriodResponse,
  CreateAccountRequest,
  CreateDebitTransactionRequest,
  DebitAccount,
  DebitTransaction,
  MonthlyPeriod,
  MonthlyReconciliation,
  PaginatedResponse,
  TransferRequest,
  TransferResponse,
  UpdateAccountRequest,
  UpdateDebitTransactionRequest,
  UpdateInvestmentConfigRequest,
} from '@finanzapp/contracts';

// Nota (Fase 2): los cuerpos ya llegan en formato de cable (dinero como number);
// los formularios convierten su estado string → number al llamar a estos métodos.

export const debitApi = {
  // ── Cuentas ──
  async getAccounts(): Promise<DebitAccount[]> {
    const { data } = await apiClient.get<DebitAccount[]>('/api/debit/accounts');
    return data;
  },
  async getAccount(id: string): Promise<DebitAccount> {
    const { data } = await apiClient.get<DebitAccount>(
      `/api/debit/accounts/${id}`,
    );
    return data;
  },
  async createAccount(payload: CreateAccountRequest): Promise<DebitAccount> {
    const { data } = await apiClient.post<DebitAccount>(
      '/api/debit/accounts',
      payload,
    );
    return data;
  },
  async updateAccount(
    id: string,
    payload: UpdateAccountRequest,
  ): Promise<DebitAccount> {
    const { data } = await apiClient.patch<DebitAccount>(
      `/api/debit/accounts/${id}`,
      payload,
    );
    return data;
  },
  async updateInvestmentConfig(
    id: string,
    payload: UpdateInvestmentConfigRequest,
  ): Promise<DebitAccount> {
    const { data } = await apiClient.patch<DebitAccount>(
      `/api/debit/accounts/${id}/investment-config`,
      payload,
    );
    return data;
  },
  async deleteAccount(id: string): Promise<void> {
    await apiClient.delete(`/api/debit/accounts/${id}`);
  },

  // ── Transacciones ──
  async getTransactions(params: {
    accountId: string;
    type?: string;
    dateFrom?: string;
    dateTo?: string;
    limit?: number;
    offset?: number;
  }): Promise<DebitTransaction[]> {
    const { data } = await apiClient.get<PaginatedResponse<DebitTransaction>>(
      '/api/debit/transactions',
      { params },
    );
    return data.items;
  },
  async createTransaction(
    payload: CreateDebitTransactionRequest,
  ): Promise<DebitTransaction> {
    const { data } = await apiClient.post<DebitTransaction>(
      '/api/debit/transactions',
      payload,
    );
    return data;
  },
  async updateTransaction(
    id: string,
    payload: UpdateDebitTransactionRequest,
  ): Promise<DebitTransaction> {
    const { data } = await apiClient.patch<DebitTransaction>(
      `/api/debit/transactions/${id}`,
      payload,
    );
    return data;
  },
  async deleteTransaction(id: string): Promise<void> {
    await apiClient.delete(`/api/debit/transactions/${id}`);
  },

  // ── Transferencias ──
  async transfer(payload: TransferRequest): Promise<TransferResponse> {
    const { data } = await apiClient.post<TransferResponse>(
      '/api/debit/accounts/transfer',
      payload,
    );
    return data;
  },

  // ── Periodos mensuales ──
  async getCurrentPeriod(): Promise<MonthlyPeriod> {
    const { data } = await apiClient.get<MonthlyPeriod>(
      '/api/debit/periods/current',
    );
    return data;
  },
  async getPeriods(offset = 0): Promise<MonthlyPeriod[]> {
    const { data } = await apiClient.get<PaginatedResponse<MonthlyPeriod>>(
      '/api/debit/periods',
      { params: { limit: 24, offset } },
    );
    return data.items;
  },
  async closePeriod(payload: ClosePeriodRequest): Promise<ClosePeriodResponse> {
    const { data } = await apiClient.post<ClosePeriodResponse>(
      '/api/debit/periods/current/close',
      payload,
    );
    return data;
  },
  async classifyReconciliation(
    periodId: string,
    accountId: string,
    payload: ClassifyReconciliationRequest,
  ): Promise<MonthlyReconciliation> {
    const { data } = await apiClient.post<MonthlyReconciliation>(
      `/api/debit/periods/${periodId}/reconciliation/${accountId}`,
      payload,
    );
    return data;
  },
  async getReconciliation(periodId: string): Promise<MonthlyReconciliation[]> {
    const { data } = await apiClient.get<MonthlyReconciliation[]>(
      `/api/debit/periods/${periodId}/reconciliation`,
    );
    return data;
  },
};
