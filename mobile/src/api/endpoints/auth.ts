import { apiClient } from '../client';
import type {
  AccountMutationResponse,
  AuthUser,
  ChangePasswordRequest,
  InvitationCode,
  LoginRequest,
  LoginResponse,
  MessageResponse,
  RecoveryFindResponse,
  RecoveryVerifyResponse,
  RegisterRequest,
  SecurityQuestionItem,
  SecurityQuestionSetup,
  SecurityQuestionsStatus,
  UpdateProfileRequest,
} from '@finanzapp/contracts';

export const authApi = {
  async login(username: string, password: string, deviceId?: string): Promise<LoginResponse> {
    const body: LoginRequest = { username, password, device_type: 'mobile', device_id: deviceId };
    const { data } = await apiClient.post<LoginResponse>('/api/auth/login', body);
    return data;
  },

  async logout(): Promise<void> {
    await apiClient.post('/api/auth/logout');
  },

  async me(): Promise<AuthUser> {
    const { data } = await apiClient.get<AuthUser>('/api/auth/me');
    return data;
  },

  // ── Registro y recuperación (públicos) ──
  async register(data: RegisterRequest): Promise<MessageResponse> {
    const { data: res } = await apiClient.post<MessageResponse>(
      '/api/auth/register',
      data,
    );
    return res;
  },

  async findRecovery(identifier: string): Promise<RecoveryFindResponse> {
    const { data } = await apiClient.post<RecoveryFindResponse>(
      '/api/auth/recovery/find',
      { identifier },
    );
    return data;
  },

  async verifyRecovery(
    recovery_token: string,
    answers: string[],
  ): Promise<RecoveryVerifyResponse> {
    const { data } = await apiClient.post<RecoveryVerifyResponse>(
      '/api/auth/recovery/verify',
      { recovery_token, answers },
    );
    return data;
  },

  async resetPassword(
    reset_token: string,
    new_password: string,
  ): Promise<MessageResponse> {
    const { data } = await apiClient.post<MessageResponse>(
      '/api/auth/recovery/reset',
      { reset_token, new_password },
    );
    return data;
  },

  // ── Gestión de cuenta (autenticado) ──
  async updateProfile(
    data: UpdateProfileRequest,
  ): Promise<AccountMutationResponse> {
    const { data: res } = await apiClient.patch<AccountMutationResponse>(
      '/api/auth/profile',
      data,
    );
    return res;
  },

  async changePassword(
    data: ChangePasswordRequest,
  ): Promise<AccountMutationResponse> {
    const { data: res } = await apiClient.patch<AccountMutationResponse>(
      '/api/auth/password',
      data,
    );
    return res;
  },

  async getSecurityQuestions(): Promise<SecurityQuestionItem[]> {
    const { data } = await apiClient.get<SecurityQuestionItem[]>(
      '/api/auth/security-questions',
    );
    return data;
  },

  async getSecurityQuestionsStatus(): Promise<SecurityQuestionsStatus> {
    const { data } = await apiClient.get<SecurityQuestionsStatus>(
      '/api/auth/security-questions/status',
    );
    return data;
  },

  async setupSecurityQuestions(
    questions: SecurityQuestionSetup[],
  ): Promise<SecurityQuestionsStatus> {
    const { data } = await apiClient.post<SecurityQuestionsStatus>(
      '/api/auth/security-questions',
      { questions },
    );
    return data;
  },

  // ── Códigos de invitación (autenticado) ──
  async getInvitationCodes(): Promise<InvitationCode[]> {
    const { data } = await apiClient.get<InvitationCode[]>(
      '/api/admin/invitation-codes',
    );
    return data;
  },

  async generateInvitationCode(): Promise<InvitationCode> {
    const { data } = await apiClient.post<InvitationCode>(
      '/api/admin/invitation-codes',
    );
    return data;
  },
};
