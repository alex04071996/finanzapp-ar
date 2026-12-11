import { useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi } from '@/api/endpoints/auth';
import { QUERY_KEYS } from '@/constants/config';
import { formatDate } from '@/lib/format';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorView } from '@/components/ui/ErrorView';
import { EmptyState } from '@/components/ui/EmptyState';
import { withOnlineOnly } from '@/components/offline/OfflineNotices';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

function InvitationCodesScreen() {
  const qc = useQueryClient();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const codesQ = useQuery({
    queryKey: QUERY_KEYS.INVITATION_CODES,
    queryFn: authApi.getInvitationCodes,
  });

  const generate = useMutation({
    mutationFn: () => authApi.generateInvitationCode(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: QUERY_KEYS.INVITATION_CODES });
    },
  });

  async function copy(id: string, code: string) {
    await Clipboard.setStringAsync(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 2000);
  }

  if (codesQ.isLoading) return <LoadingSpinner message="Cargando códigos…" />;
  if (codesQ.isError || !codesQ.data)
    return (
      <ErrorView
        message="No se pudieron cargar los códigos"
        onRetry={() => codesQ.refetch()}
      />
    );

  const codes = codesQ.data;

  return (
    <View className="flex-1 bg-surface dark:bg-gray-900">
      <FlatList
        data={codes}
        keyExtractor={(c) => c.id}
        contentContainerClassName="p-4"
        ListHeaderComponent={
          <TouchableOpacity
            className="mb-4 rounded-lg bg-primary py-3"
            onPress={() => generate.mutate()}
            disabled={generate.isPending}
          >
            {generate.isPending ? (
              <ActivityIndicator className="text-on-primary" />
            ) : (
              <Text className="text-center text-base font-semibold text-on-primary">
                Generar nuevo código
              </Text>
            )}
          </TouchableOpacity>
        }
        ListEmptyComponent={
          <EmptyState
            icon="🎟️"
            title="Sin códigos"
            subtitle="Genera un código para invitar a alguien a registrarse."
          />
        }
        renderItem={({ item }) => (
          <View className="mb-2 flex-row items-center justify-between rounded-xl border border-gray-100 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
            <View className="flex-1 pr-2">
              <Text
                className={`text-lg font-mono ${item.used ? 'text-gray-400 line-through dark:text-gray-500' : 'text-gray-900 dark:text-gray-100'}`}
                style={{ fontFamily: 'monospace' }}
              >
                {item.code}
              </Text>
              <Text className="mt-0.5 text-xs">
                <Text
                  className={
                    item.used
                      ? 'text-gray-400 dark:text-gray-500'
                      : 'text-success'
                  }
                >
                  {item.used ? 'Usado' : 'Disponible'}
                </Text>
                <Text className="text-gray-400 dark:text-gray-500">
                  {'  ·  '}
                  {formatDate(item.created_at.slice(0, 10))}
                </Text>
              </Text>
            </View>
            {!item.used ? (
              <TouchableOpacity
                className="rounded-lg border border-primary px-3 py-2 dark:border-gray-600"
                onPress={() => copy(item.id, item.code)}
              >
                <Text className="text-sm font-medium text-accent">
                  {copiedId === item.id ? '¡Copiado!' : 'Copiar'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      />
    </View>
  );
}

// Fase 6-2: solo en línea (si se abre sin conexión, aviso en lugar del formulario).
export default withOnlineOnly(InvitationCodesScreen, 'Los códigos de invitación');
