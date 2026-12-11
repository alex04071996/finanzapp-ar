import { useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useServerStore } from '@/stores/server.store';
import { parseEnvironment } from '@/lib/serverEnv';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

const CONNECT_ERROR =
  'No se pudo conectar. Verifica que:\n' +
  '• Estés en la misma red o conectado a Tailscale\n' +
  '• La IP y puerto sean correctos\n' +
  '• El servicio FinanzApp esté ejecutándose';

export default function ServerConfigScreen() {
  const router = useRouter();
  const setServerUrl = useServerStore((s) => s.setServerUrl);
  const rememberEnvironment = useServerStore((s) => s.rememberEnvironment);

  const [ip, setIp] = useState('');
  const [port, setPort] = useState('8080');
  const [error, setError] = useState('');
  const [isPending, setIsPending] = useState(false);

  async function onConnect() {
    setError('');
    const host = ip.trim();
    const p = port.trim();
    if (!host || !p) {
      setError('Ingresa la dirección y el puerto del servidor.');
      return;
    }
    const url = `http://${host}:${p}`;

    setIsPending(true);
    // Validación con la URL temporal (antes de guardarla). fetch + AbortController
    // para el timeout de 5s (más compatible en RN que AbortSignal.timeout).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`${url}/api/health`, {
        signal: controller.signal,
      });
      const data = (await res.json()) as { status?: string };
      if (data.status === 'ok') {
        await setServerUrl(url);
        // Fase 10a-1.1: entorno reportado (una API anterior no lo trae → desconocido).
        await rememberEnvironment(url, parseEnvironment(data));
        router.replace('/login');
        return;
      }
      setError(CONNECT_ERROR);
    } catch {
      setError(CONNECT_ERROR);
    } finally {
      clearTimeout(timer);
      setIsPending(false);
    }
  }

  return (
    <ScrollView
      className="flex-1 bg-white dark:bg-gray-900"
      contentContainerClassName="flex-grow justify-center px-6 py-10"
    >
      <Text className="mb-1 text-center text-3xl font-bold text-accent">
        FinanzApp
      </Text>
      <Text className="mb-8 text-center text-base text-gray-600 dark:text-gray-300">
        Configura tu servidor
      </Text>

      <View className="mb-4">
        <AppInput
          label="Dirección IP o dominio"
          placeholder="mi-servidor.example"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          value={ip}
          onChangeText={setIp}
        />
      </View>
      <View className="mb-4">
        <AppInput
          label="Puerto"
          placeholder="8080"
          keyboardType="numeric"
          value={port}
          onChangeText={setPort}
        />
      </View>

      {error ? (
        <Text className="mb-4 text-sm text-danger">{error}</Text>
      ) : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onConnect}
        disabled={isPending}
      >
        {isPending ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Conectar
          </Text>
        )}
      </TouchableOpacity>

      <Text className="mt-6 text-center text-xs text-gray-500 dark:text-gray-400">
        Debes estar en la misma red que tu servidor o conectado via Tailscale.
      </Text>
    </ScrollView>
  );
}
