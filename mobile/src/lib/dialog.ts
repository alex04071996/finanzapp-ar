import { Alert } from 'react-native';

// Diálogos nativos (Alert). Fase 4: la app es solo Android (sin rama web).

export function confirmDialog(
  title: string,
  message: string,
  options: { confirmText?: string; cancelText?: string; destructive?: boolean } = {},
): Promise<boolean> {
  const { confirmText = 'Eliminar', cancelText = 'Cancelar', destructive = true } =
    options;

  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: cancelText, style: 'cancel', onPress: () => resolve(false) },
      {
        text: confirmText,
        style: destructive ? 'destructive' : 'default',
        onPress: () => resolve(true),
      },
    ]);
  });
}

export function alertDialog(title: string, message: string): void {
  Alert.alert(title, message);
}

// Aviso con acuse: resuelve cuando el usuario lo cierra. Útil para "éxito → luego
// navegar": espera al botón.
export function notifyDialog(
  title: string,
  message: string,
  buttonText = 'Aceptar',
): Promise<void> {
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: buttonText, onPress: () => resolve() },
    ]);
  });
}
