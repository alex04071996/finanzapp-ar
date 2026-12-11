# Respuestas de DataBursatil para pruebas de contrato (Fase 10b-1.1)

Sin token ni URL. Las `real-*` son respuestas reales de `GET /v2/cotizaciones`
(concepto `u`, bolsa `BMV,BIVA`) capturadas en dev; las `synthetic-*` NO son
reales: su documentación no publica la forma de los errores (token inválido,
límite del plan) y no se reprodujeron. Si un día se observa la real, reemplazarla.

- `real-ok-walmex.json`: una emisora (2026-11-30).
- `real-ok-multi-missing.json`: `WALMEX*,AMXB,FEMSAUBD,ZZNOEXISTE9` → la inexistente
  simplemente NO aparece (sin error, 200).
