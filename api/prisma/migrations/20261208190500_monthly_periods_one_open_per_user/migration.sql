-- Fase 13-2 (H-1, metodología punto 3) — segunda barrera para el invariante
-- "un solo periodo abierto por usuario", además del candado FOR UPDATE ya
-- aplicado en periods.service.ts close(). Mismo patrón que la ya existente
-- property_valuations_initial_key (0_base): índice único PARCIAL, no
-- representable en schema.prisma (Prisma no soporta WHERE en @@unique), por
-- eso esta migración es manual y el modelo MonthlyPeriod no la referencia.
--
-- Verificado antes de crearla, en dev y en prod (solo lectura): 0 usuarios
-- con más de un periodo abierto hoy, así que no hay fila existente que
-- viole la restricción.
CREATE UNIQUE INDEX monthly_periods_one_open_per_user
  ON public.monthly_periods (user_id)
  WHERE (status = 'open');
