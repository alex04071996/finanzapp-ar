import { useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { AppInput } from '@/components/ui/AppInput';
// Fix C1: un error al dibujar esta pantalla muestra "Algo salió mal" (no cierra la app).
export { ErrorBoundary } from '@/components/errors/ScreenErrorBoundary';

export default function LoginScreen() {
  const { login } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function onSubmit() {
    setError('');
    setIsSubmitting(true);
    try {
      await login(username.trim(), password);
      // El root/(auth) layout reacciona a isAuthenticated y redirige.
    } catch {
      setError('Credenciales incorrectas');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <View className="flex-1 justify-center bg-white px-6 dark:bg-gray-900">
      <Text className="mb-8 text-center text-3xl font-bold text-accent">
        FinanzApp
      </Text>

      <View className="mb-4">
        <AppInput
          placeholder="Usuario o correo electrónico"
          credential="username"
          value={username}
          onChangeText={setUsername}
        />
      </View>
      <View className="mb-4">
        <AppInput
          placeholder="Contraseña"
          credential="password"
          value={password}
          onChangeText={setPassword}
        />
      </View>

      {error ? (
        <Text className="mb-4 text-center text-danger">{error}</Text>
      ) : null}

      <TouchableOpacity
        className="rounded-lg bg-primary py-3"
        onPress={onSubmit}
        disabled={isSubmitting}
      >
        {isSubmitting ? (
          <ActivityIndicator className="text-on-primary" />
        ) : (
          <Text className="text-center text-base font-semibold text-on-primary">
            Iniciar sesión
          </Text>
        )}
      </TouchableOpacity>

      <TouchableOpacity
        className="mt-3 rounded-lg border border-primary py-3 dark:border-gray-600"
        onPress={() => router.push('/register')}
      >
        <Text className="text-center text-base font-semibold text-accent">
          Crear cuenta
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        className="mt-4"
        onPress={() => router.push('/forgot-password')}
      >
        <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
          ¿Olvidaste tu contraseña?
        </Text>
      </TouchableOpacity>
    </View>
  );
}
