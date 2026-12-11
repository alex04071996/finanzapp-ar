import { useAuthStore } from '@/stores/auth.store';

// Expone el auth store con tipado correcto.
export function useAuth() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const isLoading = useAuthStore((s) => s.isLoading);
  const login = useAuthStore((s) => s.login);
  const logout = useAuthStore((s) => s.logout);
  const refreshUser = useAuthStore((s) => s.refreshUser);
  return { isAuthenticated, user, isLoading, login, logout, refreshUser };
}
