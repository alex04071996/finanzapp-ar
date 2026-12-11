import { useState } from 'react';
import { Pressable, Text, TextInput, View, type TextInputProps } from 'react-native';
import { useColorScheme } from 'nativewind';

// Fase 4 — tipos de campo de acceso. Cada uno fija los valores que evitan que el
// teclado altere lo escrito (sin mayúscula inicial, sin autocorrección ni
// corrector) y el autocompletado correcto para el gestor de contraseñas.
// Los de contraseña muestran el botón de ojo (mostrar/ocultar).
export type CredentialKind = 'username' | 'password' | 'new-password';

const CREDENTIAL_PROPS: Record<CredentialKind, TextInputProps> = {
  username: { autoComplete: 'username', textContentType: 'username' },
  password: { autoComplete: 'current-password', textContentType: 'password' },
  'new-password': { autoComplete: 'new-password', textContentType: 'newPassword' },
};

// Ojo dibujado con vistas (sin librería de iconos): óvalo + pupila; con una
// barra diagonal cuando la contraseña está oculta.
function EyeIcon({ crossed, color }: { crossed: boolean; color: string }) {
  return (
    <View style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: 20,
          height: 12,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: color,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} />
      </View>
      {crossed && (
        <View
          style={{ position: 'absolute', width: 24, height: 2, backgroundColor: color, transform: [{ rotate: '-45deg' }] }}
        />
      )}
    </View>
  );
}

export function AppInput({
  label,
  error,
  credential,
  ...props
}: TextInputProps & { label?: string; error?: string; credential?: CredentialKind }) {
  const { colorScheme } = useColorScheme();
  const [visible, setVisible] = useState(false);
  const isPassword = credential === 'password' || credential === 'new-password';
  const iconColor = colorScheme === 'dark' ? '#d1d5db' : '#4b5563';

  const credentialProps: TextInputProps = credential
    ? {
        autoCapitalize: 'none',
        autoCorrect: false,
        spellCheck: false,
        ...CREDENTIAL_PROPS[credential],
        ...(isPassword ? { secureTextEntry: !visible } : {}),
      }
    : {};

  return (
    <View>
      {label && (
        <Text className="mb-1 text-sm font-medium text-gray-700 dark:text-gray-300">
          {label}
        </Text>
      )}
      <View className="justify-center">
        <TextInput
          className={`rounded-lg border border-control bg-white px-3 py-2.5 text-gray-900 dark:bg-gray-700 dark:text-gray-100${isPassword ?' pr-12' :''}`}
          placeholderTextColor={colorScheme === 'dark' ? '#9ca3af' : '#6b7280'}
          {...props}
          {...credentialProps}
        />
        {isPassword && (
          <Pressable
            onPress={() => setVisible((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            // Área táctil ≥ 44 px: 44×44 propia, centrada sobre el borde derecho.
            style={{ position: 'absolute', right: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
            hitSlop={4}
          >
            <EyeIcon crossed={!visible} color={iconColor} />
          </Pressable>
        )}
      </View>
      {error && (
        <Text className="mt-1 text-sm text-red-500 dark:text-red-400">
          {error}
        </Text>
      )}
    </View>
  );
}
