// Props comunes de los formularios de registro (Fase 3c-1). Cada formulario es
// independiente y reutilizable (Resumen/barra superior ahora; páginas de
// Crédito y Débito en 3c-2/3c-3 con la cuenta o tarjeta fija).
export interface MovementFormProps {
  // Tras guardar (ya invalidadas las consultas): mensaje para el usuario.
  onSuccess?: (message: string) => void;
  onCancel?: () => void;
}
