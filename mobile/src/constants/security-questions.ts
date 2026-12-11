// Mismas 10 preguntas y MISMO ORDEN que el backend
// (api/src/auth/security-questions.constants.ts). El índice es la posición.
// NO reordenar: el índice es la fuente de verdad compartida con el servidor.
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
