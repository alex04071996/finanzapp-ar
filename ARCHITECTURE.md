# FinanzApp — ARCHITECTURE

> Reglas: máximo 25 KB. Solo lo estable y vigente. Se edita
> por sección cuando cambia la arquitectura o una convención.
> Nada de historial ni de listas derivables del código.

Cada instancia mantiene su propia bitácora operativa y configuración en un repo privado, fuera de este repo.

## 1. Propósito
Finanzas personales autoalojadas: **crédito** (ciclos, meses sin intereses, cashback), **débito/ahorro**
(sub-apartados, rendimientos, corte mensual), inversiones, patrimonio y planificación. Un usuario; listo para pareja (v3).
Clientes: **Android** (Expo) y **web** (`web/`, Vite).
- **Código genérico / instancia:** este repo no tiene nada de una instancia (IPs, rutas, nombres, datos,
  `applicationId` propio). Lo de cada instancia vive en su propio repo privado de operación (`instance.env` sin
  secretos, scripts de despliegue, compose de prod, SQL de datos propios, migraciones históricas, bitácora). Secretos:
  nunca en git (`.env` 600 de cada host; firma en `gradle.properties`). Integraciones apagadas por omisión.
- **Finanzas personales, no sistema empresarial (11-2):** sin inventario, comisiones, costo de ventas ni contabilidad
  fiscal; devolución = salida simple (12-1).

## 2. Topología y despliegue
- **Producción:** **solo Docker e imágenes**: `db` (postgres 16), `api`, `web` (nginx + proxy `/api`); ejemplo genérico
  `deploy/docker-compose.example.yml` + `deploy/.env.example`. Secretos en el `.env` del host (600), generados allí
  (`scripts/install.sh`). **Desarrollo:** API `:3001`, web `:5173`, BD en `127.0.0.1:${DEV_DB_PORT}`; construye imágenes y
  APK. BDs separadas.
- **Despliegue:** cada instancia construye las imágenes desde su propio tag del código y las despliega con su
  configuración (compose + `.env` del host); los scripts de despliegue, rollback y operación (migración de base,
  refresco de BD de desarrollo, build de APK) viven en el repo privado de cada instancia, no en este.

## 3. Stack
Versiones exactas: `api/`, `mobile/`, `web/` y `packages/contracts/` `package.json`.
- **Backend:** Node 24 LTS (`node:24-alpine`), NestJS 12 (Express 5), TypeScript 6, Prisma 5, PostgreSQL 16, `cron`,
  class-validator, JWT + bcrypt 6, throttler, helmet. Pruebas: jest en el contenedor.
- **Android:** Expo SDK 58 (RN 0.88, React 19.3, Nueva Arquitectura), expo-router 58, zustand, axios + TanStack Query,
  NativeWind 4 / Tailwind v3, Reanimated 4 + gesture-handler 3, expo-sqlite (SQLCipher 4), notificaciones locales.
  Pruebas: vitest (`node:sqlite`, jsdom) + Jest con RN y expo-router reales (`*.jest.tsx`, `npm run test:native`).
- **Web nueva:** Vite, React 19, TS 5.9, TanStack Router/Query/Table, **Tailwind v4** + shadcn/ui, Recharts, Vitest.
- **Contrato:** `@finanzapp/contracts` (`.d.ts`). **Infra:** Docker Compose, nginx alpine.

## 4. Dominio (reglas de negocio vigentes)
**Crédito**
- Tarjeta: día de corte, día límite de pago, recordatorio. Compra: monto, fecha, ¿a meses? (N), ¿cashback?, categoría.
- **Ciclos** de corte a corte, **cerrados por el scheduler** (catch-up 24); cierre manual → **410**. La deuda anterior se
  rastrea aparte, no se arrastra. Compras de los 3 días previos al corte → aviso.
- **Pago:** valida contra la deuda **total**; salda el ciclo cerrado y adelanta el resto al abierto; el retiro (PF1) queda
  ligado a la tarjeta (`credit_card_id`).
- **Meses:** cuota = monto/N (HALF_UP); `deuda_total_credito` incluye cuotas futuras (la resta la liquidez neta).
- **Cashback:** % por compra; se redime **solo contra la deuda del ciclo anterior**; ajuste manual.
- **Conciliación** (`credit_adjustments`): banco − deuda → ajuste **inmutable** (cargo al ciclo abierto; abono = pago
  sin dinero).

**Débito**
- Cuentas de efectivo o "ahorro con rendimiento" (`investment`: tasa anual, frecuencia, días hábiles; compuesto).
- **Tope (`cap_amount`):** el excedente vive en un **sub-apartado** (se crea o reutiliza); un depósito que lo cruza se
  divide; cambiarlo afecta solo lo futuro.
- **PF1 (retiros, pagos de crédito y origen de traspasos):** drena el **sub primero** y el remanente del principal
  (400 si no alcanza). El sub vaciado queda en 0, oculto, y se reutiliza (con su `investment_config`).
- **Operaciones multi-cuenta:** una fila por cuenta con `operation_id` común; los clientes muestran **una** operación.
- **Editar/borrar** con `operation_id` actúa sobre la operación completa (revierte y re-enruta; 409 si una cuenta
  quedaría negativa). Traspasos: `transfer_out`/`transfer_in`; `transfer_counterpart_id` = la cuenta contraria.
- **Anular (12-1, web):** pago de tarjeta o traspaso → operación INVERSA hoy (`reversal_of`), una vez, solo en periodo
  abierto; el pago guarda su reparto (`credit_payment_allocations`) y baja `total_paid` exacto.

**Categorías (7a-1)**
- Gasto: `TransactionCategory`; depósito: `IncomeCategory` (un `category` validado contra el tipo); pagos, traspasos,
  rendimientos y ajustes no. **Derivadas** (no se guardan): interés → `RENDIMIENTOS`; ajuste por interés, comisión o
  IVA → `COMISIONES_INTERESES`.
- **Solo la categoría**, aunque esté bloqueado: `PATCH …/:source/:id/category` y `POST /movements/categorize`.

**Estadísticas (7a-2; definiciones SOLO en `stats/stats-sql.ts`)**
- **Gasto** = compras con tarjeta (total, en la fecha de compra) + gastos de débito + ajustes por interés, comisión o IVA
  + interés e IVA de préstamos. **Ingreso** = depósitos + rendimientos − IVA neto de cobros con factura − devoluciones
  (en su mes). No cuentan pagos de tarjeta, traspasos, capital de préstamos ni bonificaciones. **Extra** = Trabajo
  independiente + Venta, por tipo y origen ("Sin trabajo" aparte; cada desglose suma el extra).
- Meses calendario; archivadas cuentan. Promedio = 3 meses previos existentes. Huecos conocidos: `stats_known_gaps` (dato
  del usuario, 13-1).

**Recurrentes (8a-1; motor genérico)**
- **Plantilla:** gasto, depósito, compra, traspaso, aportación o pago de préstamo; fijo o variable; semanal…anual (día
  inexistente → último del mes); modo `confirm` o `auto` (solo fijo); se pausa al archivar su cuenta/tarjeta (alerta).
- **Ocurrencia** (única plantilla + fecha): `por_confirmar` → `confirmada` | `omitida` | `registrada_auto`. Confirmar
  u omitir: registro y estado en la misma tx (`FOR UPDATE`; ya resuelta → 409).
- **Detectados (12-3; `recurring/detection.ts`):** 6 meses de movimientos **sin vínculo**; grupo = dirección + cuenta +
  descripción normalizada; ≥ 3, ±10 % de la mediana, TODOS los intervalos semanal/quincenal/mensual, vigente; no si hay
  plantilla. Descartada no vuelve; aceptar solo prellena; 03:45 + «Buscar ahora» → UNA alerta.

**Presupuesto (8a-2)**
- Límite por categoría de gasto + global opcional; "Sin categoría" solo cuenta para el global. Base **versionado**
  (`from_month`: rige desde el mes en curso, los pasados conservan el suyo) + ajuste de un mes (sin acumular).
- **Gastado** = Estadísticas. **Comprometido** = recurrentes de gasto y compra que restan del mes (variable → promedio de
  6). **Umbrales** 80 % / 100 % / rebasado, una vez por (mes, key, nivel).

**Metas (8b-1)**
- Ahorro o compra (prioridad manual). **Apartados virtuales:** avance = Σ aportaciones; no tocan saldos, presupuesto ni
  Estadísticas. Plantilla `plan_contribution`. Cerrar o cancelar libera el apartado y pausa sus recurrentes.
- **Disponible sin comprometer** = débito de las cuentas activas − apartado de las metas activas.

**Proyección (8b-2; definiciones solo en `projection/`)**
- Horizonte 3/6/12. Ingresos = promedio de los 3 meses previos; gasto variable sin recurrentes ni MSI; fijos =
  plantillas × monto esperado; cuotas en el mes del PAGO; `term` (plazo, rentas, bolsa, cobros) aparte. Libre = ingresos
  − variable − fijos − cuotas; saldo con colchón `users.projection_cushion`. Simulador: contado vs 3–24 MSI.

**Préstamos recibidos (9-1; motor puro en `loans/amortization.ts`)**
- **Cuota fija** (con IVA r = i × 1.16; la última salda). Pago = plantilla `loan_payment` (siempre confirmación); abono
  reduce plazo o cuota. Capital no es ingreso ni gasto; interés + IVA = `COMISIONES_INTERESES`.

**Préstamos otorgados y simulador (9-2)**
- `active` → `collected` | `cancelled` (no se borra ni reactiva); salida y cobro: ni gasto ni ingreso; cobro ≤ pendiente;
  cancelar guarda `written_off`. Simulador de crédito: precio − enganche → tabla.

**Inversiones a plazo (10a-1; cálculo puro en `investments/term-calc.ts`)**
- `AL_VENCIMIENTO` (P·r·d/base) y `DESCUENTO` (títulos × VN − precio); base 360/365. Devengado e ISR (tasas de la
  instancia, foto por inversión) son ESTIMADOS. Apertura `term_open` (PF1) o "ya invertida" (sin salida; la única que se
  borra). **Cierre con monto REAL:** `term_close` + `interest` (diferencia), un `operation_id`; reinversión = cierre +
  apertura; dos veces → 409.

**Liquidez neta y patrimonio total (10b; reemplaza la posición neta)**
- **Liquidez neta** (`net_position` = `liquidity.net`) = débito + ahorro con rendimiento − deuda total de tarjetas.
  **Patrimonio total** (`net_worth`) = liquidez neta + a plazo + efectivo en bolsa + acciones a mercado (sin precio:
  costo) + por cobrar (préstamos y trabajos) + inmuebles − préstamos recibidos − depósitos por devolver.
- **Seguimiento mensual** = liquidez del día 1 + movido a inversiones; ahorro = variación + movido − rendimientos.

**Bolsa (10b; puro en `brokers/broker-calc.ts`)**
- **Costo promedio** por (casa, instrumento), sin redondear; nunca < 0 títulos; operar solo mueve el efectivo de la casa.
- **Depósito** `broker_deposit` (PF1). **Retiro:** rendimiento = mín(retiro, dividendos pendientes) → `interest`; resto
  `broker_withdrawal`.
- **Precios:** uno por día (el manual gana); DataBursatil opcional (token secreto: en logs solo "presente/ausente");
  job L–V 17:30; 3 días fallando → alerta.
- **Dividendos esperados (10b-1):** se **calculan** por (casa, emisora, mes) con títulos > 0; confirmar = dividendo con
  el neto real; omitir = nada; una resolución por mes (409). Fuera de proyección y presupuesto. Alerta y aviso local.

**Ingresos extra (11-1/11-2; puro en `jobs/job-calc.ts`)**
- **Fuente** = categoría de ingreso (la heredan los cobros). **Tipo** `service` | `item` (→ Venta) y **origen** libre;
  acordado (con IVA si hay factura), cobros esperados (Σ = acordado); `open` → `collected` | `cancelled`.
- **Cobro** = depósito + registro (con factura: neto = subtotal + IVA − retenciones); por cobrar = acordado − cubierto.
  **IVA:** ingreso = neto − IVA neto (solo se muestra). Ganancia = ingresos − costos ligados. Venta rápida = trabajo + cobro.
- **Mercancía = gasto al comprarla**, ligable como costo (`PATCH /movements/:source/:id/job`). **Devolución (12-1):** salida
  PF1 que resta del ingreso en su mes (con factura, proporcional); se corrige borrando.

**Inmuebles (10a-2; `properties/property-calc.ts`)**
- Valor = último avalúo; capital = valor − préstamos ligados. Compra, venta y depósito: tipos propios (ni ingreso ni
  gasto). Renta = `debit_deposit` "Rentas" (confirmar). Rentabilidad = (rentas − gastos ligados) × 365/días ÷ valor.

**Corte mensual y fotos**
- Día 1: saldo real por cuenta; la diferencia se clasifica y el reportado es el punto de partida; el sub no se concilia.
- `MonthlySnapshot` día 1 a las **00:01** (antes de intereses); `DailySnapshot`/`DailyAccountBalance` (sin FK): cierre de D−1.

## 5. Modelo de datos
Fuente de verdad: `api/prisma/schema.prisma` y `api/prisma/migrations/`. **Migración base (13-1):** `0_base` = el esquema
completo de la v1.27.0 (pg_dump `--schema-only`: CHECKs, triggers e índices a mano incluidos), sin datos; después, las
nuevas. Una instancia existente la marca aplicada tras comparar su esquema (`base-migration.sh` de ops). **Semilla
mínima** (`src/seed`, idempotente, en cada arranque): fila `default` de `instance_config` y tasas de ISR; sin usuarios.
- **Notables:** `recurring_suggestions` (12-3); sub-apartado = `debit_accounts.parent_id`; `operation_id` agrupa las filas de una operación;
  `credit_card_id` en pagos de tarjeta; `reversal_of` y `credit_payment_allocations` (anulaciones, 12-1); `job_id`,
  `job_payment_id` y `job_refund_id` en movimientos; `notification_keys`; `idempotency_keys` (30 d);
  de la instancia: `instance_config` (fila `default`), `isr_withholding_rates`, `invitation_codes`, `price_sync_runs`.
- **Únicos:** `instruments` (usuario + clave + mercado), `instrument_prices` (por día), `expected_dividend_resolutions`
  (casa + emisora + mes), `client_errors` (usuario + `client_id`), un `is_initial` por inmueble; bolsa: efectivo ≥ 0.
- **Invariantes:** dinero `DECIMAL(12,2)` (bolsa: efectivo, comisión e IVA con 4; títulos y precios con 6); toda tabla
  cuelga de `user_id` con **cascada desde `users`** (salvo las de la instancia; sin `user_id` solo hijas con cascada
  y sin FK NO ACTION); FKs de historial **NO ACTION**; cuentas y tarjetas con historial se **archivan**. 12-1:
  `monthly_reconciliation` y `loan_given_collections` ganaron `user_id` (un trigger lo llena si falta).

## 6. Módulos
- **Backend (`api/src/`):** un módulo por dominio; @Global: `auth/session` e `instance-config`; `scheduler` (jobs +
  triggers dev-only); `common` (timezone, serialize, rechazos, `idempotency`).
- **Jobs:** 00:01 snapshots → 00:05 intereses y cierre de ciclos → 00:10 recurrentes y umbrales del presupuesto →
  03:30 limpieza (sesiones, claves > 30 d, errores > 90 d, leídas > 30) → 03:45 recurrentes detectados → 08:00 recordatorios (+ dividendos y
  cobros esperados); L–V 17:30 precios (si hay proveedor).
- **Android (`mobile/`):** `app/` (rutas), `src/` (api, stores, lib, hooks, components, constants, `db` = base local
  cifrada, `offline` = esquema, motor, caché, selectores y disparos).
- **Web (`web/src/`):** `routes/`, `features/<pantalla>/`, `components/` (shadcn en `ui/`), `lib/`, `styles/tokens.css`.

## 7. Convenciones
**Datos**
- **Dinero:** `Prisma.Decimal`, nunca float; respuestas como string de 2 decimales, requests como `number`.
  Fechas date-only `YYYY-MM-DD`, timestamps ISO; operaciones de saldo en transacción con candado de fila
  (`FOR UPDATE`) contra condiciones de carrera concurrentes.
- **Zona horaria (13-1):** IANA de `instance_config.timezone` (por omisión `America/Mexico_City`; inválida → 400), con
  horario de verano vía Intl (`common/timezone.ts`: `setAppTimeZone`, `civilToday`, `civilDayStartInstant`…); `@db.Date` =
  medianoche UTC de la fecha civil. Jobs con la misma zona (fallback `TZ_SCHEDULER`).
- **Historial preservado:** `DELETE` de cuenta/tarjeta archiva; `POST …/:id/unarchive`; listados sin archivadas salvo
  `?include_archived=true`; operar con archivadas → 409. Los movimientos sí se borran (por operación).
- **Enums en los clientes (Fix C1):** ninguna búsqueda en un mapa de enums puede tronar ante un valor nuevo:
  `labelOf`/`metaOf` (móvil `lib/labelOf.ts`, web `lib/labels.ts`) → valor crudo o neutro.
- **Refresco centralizado:** tras toda operación, `afterOperation()` (web `lib/queries`; móvil `offline/refresh`, + paquete);
  las pantallas no llaman `invalidateQueries`.
- **Lint de hooks** (web y móvil) + `hook-order-scan.mjs`.
- **Correcciones de historia:** SQL idempotente validado sobre copia; en prod con autorización.
- **Migraciones Prisma no interactivas:** `prisma migrate diff --from-url` → carpeta a mano → `migrate deploy` +
  `generate` (`migrate dev` falla aquí). Se crean y prueban en dev; **prod solo las aplica al arrancar un tag**.

**Seguridad y sesión**
- **userId siempre del JWT** (`@CurrentUser()`), nunca del body.
- Contraseñas: bcrypt(12) en Node; recuperación SHA-256, TTL 15 min. Preguntas: solo el **índice** (no reordenar).
  Cambiar usuario/email/contraseña borra sesiones.
- **`password_is_default`:** `PATCH /auth/password` no pide la actual; el cliente bloquea.
- **JWT:** access 24 h; refresh **deslizante con rotación** (móvil 30 d, web 7 d); `device_id` reemplaza la sesión del
  mismo dispositivo. Web: refresh solo en cookie HttpOnly + SameSite=Strict + `path=/api/auth`; access en memoria.
- **Defensa de sesión:** backoff exponencial de login por cuenta (tope 5 min, además del límite por IP; rechaza
  aun un intento correcto si no pasó el retraso); reusar un refresh ya rotado fuera de la ventana de gracia (2 min)
  revoca la SESIÓN COMPLETA + alerta; alerta de nuevo dispositivo; lista de sesiones activas (web, revocable).
- **Reautenticación** (web): inactividad > `reauth_timeout_minutes` → 403 `REAUTH_REQUIRED` (`X-Background: 1` no es
  actividad). Errores por `code`, nunca por texto.
- **Rate limit** por IP en login, alta y recuperación; CORS = `CORS_ORIGINS` + `APP_URL`.

**Backend**
- **Primer uso (13-1):** sin usuarios, la API genera un token de instalación aleatorio, lo escribe UNA vez en su log y
  `POST /api/setup` (público, 5 intentos/15 min) lo exige para crear el administrador (sin token o incorrecto → 403
  `SETUP_TOKEN_INVALID`; ya instalado → 409 `SETUP_CLOSED`, para siempre). Sin credenciales por omisión. La API **no
  arranca** con secretos vacíos, cortos o de ejemplo (`common/instance-secrets.ts`). Contraseña ≥ 12, distinta del
  usuario (`common/password-policy.ts`; clientes con el mismo mínimo).
- **Config de instancia** (`instance_config`, cacheada); cambiar la TZ recrea los jobs; dev sin jobs. Alertas en BD;
  el teléfono programa locales con `GET /notifications/schedule`.
- **Apariencia (12-2):** en `users`; `PUT /api/preferences/appearance` + paquete; servidor = fuente, local = caché;
  sin guardar nunca → modo local.
- **Alertas (12-1):** historial = 30 leídas por usuario (las viejas se borran); "ya se avisó" → `notification_keys`,
  nunca la alerta. Leer no resuelve. Tocar un aviso local abre su destino y marca leída su alerta (sin cola).
- **Rechazos** (`common/rejection.ts`): `{statusCode, code, message, error}`. **Idempotencia:** `Idempotency-Key`
  opcional; repetida → misma respuesta o 422; lock en la tx (ocupado → 409); solo 2xx se guarda.
- **Paquete** `GET /api/sync/bundle`: cada sección = su endpoint; secciones nuevas opcionales; ETag → 304.
- **Feed** `GET /api/movements`: keyset; operaciones con `legs[]`.
- **Excel:** sin fórmulas; tope → 422. **`…/overview`** alimenta listas, detalle, Excel y paquete.

**Contrato de tipos (`packages/contracts`)**
- Todo tipo de API vive en `@finanzapp/contracts` (`import type` vía `paths`); endpoint nuevo: primero el tipo.
  `check:contracts` falla si `web/src` declara `*Request/*Response/*Dto`.
- **Toda lista de valores válidos sale de contracts (12-2):** `valuesOf<T>({…: true})` (falta o sobra → no compila);
  subconjunto = `Exclude<…>`; enums de Prisma comparados en `common/prisma-enums.check.ts`. Etiquetas de categorías: `@finanzapp/labels`
  (la web lo importa; API y móvil, copias con prueba de igualdad).

**Android (Expo)**
- **Solo Android.** El root lee la URL del servidor y **después** restaura la sesión (`refreshSession()` única; solo un
  401 la invalida). Refresh token y `device_id` en SecureStore; campos de acceso `AppInput credential=…`. Huella/PIN
  al abrir y tras ≥ 15 min fuera; SQLCipher con llave de 256 bits en SecureStore (sin `requireAuthentication`).
- **Offline (`src/offline/`):** sin conexión solo se **registran** compra, pago, gasto, depósito, traspaso, cobro de
  trabajo y venta rápida, y se confirman/omiten recurrentes y dividendos esperados. "En línea" = `/api/health`
  en ≤ 4 s (cada 30 s).
  - `sync_pending` (id = `Idempotency-Key`; nunca se borra solo) + `sync_cache` (paquete con ETag). Motor: 2xx → borrar;
    red/5xx/408/429/409 en curso → reintento; 401 → renovar; otro 4xx → `por_revisar`. Con pendientes no se cierra sesión.
- **Tema (12-2):** colores = variables de NativeWind (`vars(themeVars(…))` en la raíz; `src/theme/palette.ts` copia
  `tokens.css`, con prueba); `text-accent` texto, `text-on-primary` sobre `bg-primary`, `*-fill` rellenos de estado,
  `border-control` en inputs y opciones (≥ 3).
- **Errores (Fix C1):** `ErrorBoundary` + manejador global → `client_errors` local (sin montos, tokens ni correos).
- **Navegación:** `<Tabs backBehavior="initialRoute">`; sub-rutas en `<Stack>` (`anchor: 'index'`). Secciones sin
  botón: `tabBarButton: () => null`, **nunca `href: null`** (en expo-router 58 = `hidden`: redirige al Inicio).
- **APK:** `expo prebuild --clean`; `app.config.js` toma `FINANZAPP_APP_ID`/`FINANZAPP_APP_NAME` (por omisión
  `io.finanzapp.app`; un APK instalado solo actualiza con el mismo id y firma); `withReleaseSigning.js` aborta sin
  `FINANZAPP_UPLOAD_*` (keystore fuera de todo repo); checksum de Gradle fijo; R8 apagado. Gradle con `systemd-run … MemoryMax=3500M MemorySwapMax=0`, sin
  daemon; OOM → **no subir el techo**; nunca junto a Playwright. **Tag `apk-X.Y.Z`** en el commit del que sale.
- **Actualizar** = instalar encima con la cola vacía (misma firma). **Rollback** = desinstalar e instalar el anterior
  (borra lo local). Un salto de SDK verifica SQLCipher y SecureStore.

**Web nueva**
- Workspace npm (`packages/*`, `web`); versiones **exactas** (`save-exact`) y `npm audit signatures`.
- **Tokens** en `styles/tokens.css` (`--palette-*` → semánticos por `[data-theme]` → componente; `index.css` los mapea a
  shadcn/Tailwind); **nunca hex crudos** (velo de diálogos = `--overlay`). Tema nuevo = bloque `[data-theme]` + `THEMES`.
- **Acentos (12-2):** paleta fija `ThemeAccent` (índigo = maqueta); `[data-accent]` claro + oscuro define solo `--accent-*`;
  logo, categorías y series, fijos.
- **Contraste** (`contrast.test.ts`, tema × acento): texto ≥ 4.5 (`--link`, no `--primary`; sobre relleno `--primary-fg`);
  foco y bordes de acento ≥ 3; gráficas ≥ 3 (oscuro: fondo y superficies). Acento que no pase: se ajusta o se quita. Foco
  nunca solo `ring/50`. **Controles de formulario** (12-3): borde `border-control` ≥ 3 (`controls.test.ts`); el de
  tarjetas (`--border`) es decorativo.
- **Tema sin destello (CSP):** `public/theme-init.js` en `<head>` lee la caché (`fz-theme`, `fz-accent`); nada inline.
- **Layout:** 1920×1080 primero; < 768 px simplificada, objetivos ≥ 44 px.
- **Fechas:** `dmy()`/`dmyInstant()`. **Variaciones:** flecha + color + signo + texto. Gráficas: "Ver como tabla" + estados.
- **Estado en la URL** con `validateSearch`. Fechas `type="date"`, nunca `type="month"`.
- **Foco:** acciones en curso con `aria-disabled` + guarda (no `disabled`).

**Entornos, Git y despliegue**
- Ramas `feature/*`/`fix/*` → merge a `master`; cada instancia decide su propio flujo de push y tags. **Prod solo
  recibe tags**: el script de despliegue de cada instancia valida el tag en origin, construye o recibe las imágenes,
  levanta el compose y verifica el healthcheck con auto-revert al tag anterior si falla; se recomienda que corra
  desacoplado del proceso que lo invoca (p. ej. `systemd-run`) con estado/log por tag, para sobrevivir una sesión
  caída.
- **`/api/health`** `{status, version (= tag), environment}`: autoprueba de bcrypt + `SELECT 1` (≤ 2 s) → 200 o 503.
- **`APP_ENV`** (`prod` | `dev`, fijo en cada compose; sin él no arranca) = `environment`. Franja **DESARROLLO** y fila
  "Servidor" de Ajustes = lo que reporta el servidor, nunca la URL ni el build. Un solo APK.
- **Verificación obligatoria: `npm run verify`** = typechecks del build de las imágenes y de las pruebas, todas las
  pruebas y el lint; el deploy la corre antes de construir (código en el commit del tag) y aborta si falla. Incluye
  topes de recursos: `free -m` previo a cada paso pesado, builds/Trivy con límite de memoria/cpu, pruebas con
  `systemd-run`. Instalación nueva de punta a punta: `scripts/e2e-fresh-install.sh` (contenedores desechables).
- **Herramientas:** `dev-review.mjs` (Playwright, solo dev; `PLAYWRIGHT_DIR` + `DEV_SESSION_SCRIPT`).
- **Web:** nginx; CSP `script-src 'self'` (sin inline, hashes ni `'unsafe-inline'`); estilos con nonce.
- **Rollback:** cada instancia frena en su propio script la vuelta a un tag que no entiende datos ya escritos en
  migraciones posteriores; antes de ciertas versiones puede requerir restaurar el historial de migraciones previo.

## 8. Estado
Funciones implementadas: crédito, débito/ahorro, inversiones a plazo, inmuebles, bolsa, patrimonio, estadísticas,
planificación (presupuesto, metas, proyección), préstamos (recibidos y otorgados), recurrentes (plantillas y
detectados), ingresos extra y venta de artículos, anulaciones, devoluciones, alertas, temas. Un usuario; pensado
para extenderse a pareja.
- **Limitación aceptada — HTTPS:** sin dominio propio por omisión; cada instancia resuelve TLS según su exposición
  (ver README, sección Seguridad).
