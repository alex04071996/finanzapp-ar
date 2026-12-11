import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '@/lib/api/errors';
import { afterOperation } from '@/lib/queries';

// Guardado de un movimiento: al terminar invalida summary (+series), movimientos,
// alertas y listas de débito/crédito. Si el servidor pide confirmar la
// contraseña, el cliente abre el modal y REINTENTA esta misma petición; si se
// cancela, el error se muestra y el formulario conserva lo escrito.
export function useSaveMovement<TBody, TRes>(
  send: (body: TBody) => Promise<TRes>,
  successMessage: string,
  onSuccess?: (message: string) => void,
) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: send,
    onSuccess: async () => {
      await afterOperation(qc);
      onSuccess?.(successMessage);
    },
  });
  return {
    save: (body: TBody) => m.mutate(body),
    busy: m.isPending,
    serverError: m.isError ? errorMessage(m.error) : null,
    reset: m.reset,
  };
}
