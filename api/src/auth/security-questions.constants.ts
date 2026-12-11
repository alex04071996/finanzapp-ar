// Preguntas de seguridad predefinidas. El ÍNDICE (0-9) es la fuente de verdad y
// es lo único que se guarda en BD (security_questions.question_index). El texto
// NUNCA se persiste. NO reordenar este array en versiones futuras: rompería el
// mapeo de las respuestas ya configuradas.
export const SECURITY_QUESTIONS = [
  '¿Cuál es el nombre de tu primera mascota?',
  '¿En qué ciudad naciste?',
  '¿Cuál es el nombre de tu escuela primaria?',
  '¿Cuál es el segundo nombre de tu madre?',
  '¿Cuál era la marca y modelo de tu primer auto?',
  '¿Cuál es el nombre de tu mejor amigo de la infancia?',
  '¿Cuál es el nombre de la calle donde creciste?',
  '¿Cuál es tu película favorita de la infancia?',
  '¿Cuál es el apodo que te ponían de niño?',
  '¿Cuál es el nombre del lugar donde tus padres se conocieron?',
] as const;

export type SecurityQuestionIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
