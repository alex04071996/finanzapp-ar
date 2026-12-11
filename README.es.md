# FinanzApp

Finanzas personales **autoalojadas**, pensadas para México (montos en **MXN**).
Un solo usuario (con la base lista para extenderse a pareja). Clientes **Android**
y **web**.

> 🇬🇧 [English README](README.md)

## Qué hace

- **Crédito:** tarjetas con ciclo de corte/pago, compras a meses sin intereses,
  cashback, conciliación contra el estado de cuenta del banco.
- **Débito y ahorro:** cuentas con tope y sub-apartados automáticos, "ahorro con
  rendimiento" (interés compuesto), traspasos multi-cuenta.
- **Inversiones:** a plazo fijo (al vencimiento o a descuento), bolsa (costo
  promedio, dividendos esperados, precios manuales o de un proveedor externo
  opcional), bienes inmuebles con rentas y rentabilidad.
- **Patrimonio:** liquidez neta y patrimonio total calculados de todo lo anterior.
- **Planificación:** presupuesto por categoría con umbrales, metas de ahorro con
  apartados virtuales, proyección de flujo a 3/6/12 meses.
- **Préstamos:** recibidos (amortización con IVA) y otorgados a terceros, con
  simulador de crédito.
- **Ingresos extra:** trabajo independiente y venta de artículos, con cobros
  parciales, factura/IVA y devoluciones.
- **Recurrentes:** plantillas (fijo o variable, confirmación manual o automática)
  y detección automática de patrones en el historial.
- **Alertas, temas visuales y modo offline** en el cliente Android (registrar
  movimientos, confirmar recurrentes/dividendos, sincroniza al reconectar).

## Capturas

*Próximamente* — se agregarán capturas de una instancia con datos 100% ficticios
(generados para pruebas, sin EXIF).

## Stack

- **Backend:** Node 24, NestJS 12, TypeScript, Prisma + PostgreSQL 16, JWT + bcrypt.
- **Android:** Expo (React Native, Nueva Arquitectura), zustand, SQLite cifrado
  (SQLCipher) para el modo offline.
- **Web:** Vite + React 19, TanStack Router/Query/Table, Tailwind v4 + shadcn/ui.
- **Infra:** Docker Compose, nginx.

Detalle completo de reglas de negocio y convenciones: [ARCHITECTURE.md](ARCHITECTURE.md).

## Desarrollado con asistencia de IA

Buena parte de este código se escribió con asistencia de un agente de IA
(Claude Code), bajo revisión y dirección humana en cada fase. Se documenta
aquí por transparencia, no porque cambie los términos de la licencia.

## Instalación

Requiere Docker y Docker Compose.

```bash
git clone https://github.com/alex04071996/finanzapp-ar.git
cd finanzapp-ar

# 1) Genera la configuración de una instancia nueva (secretos aleatorios, nunca en git)
scripts/install.sh /srv/finanzapp http://tu-servidor-o-ip

# 2) Construye las imágenes desde este código
docker build -t finanzapp-api:local ./api
docker build -t finanzapp-web:local -f deploy/web.Dockerfile .

# 3) Levanta la instancia
cd /srv/finanzapp
TAG=local docker compose up -d

# 4) El primer arranque entra en "modo instalación": el token para crear el
#    administrador queda UNA sola vez en el log del API.
docker compose logs api | grep -i "MODO INSTALACIÓN"
```

Abra `http://tu-servidor-o-ip`, use ese token para crear el usuario administrador
y ya puede entrar. El modo instalación se cierra para siempre después del primer
usuario.

## Seguridad

- **No exponga la instancia directamente a internet.** El acceso recomendado es
  por una VPN privada entre sus dispositivos y el servidor (p. ej.
  [Tailscale](https://tailscale.com/) o WireGuard) — así nunca hay un puerto 80/443
  abierto al público.
- **Si de todos modos la expone**, TLS es obligatorio (la app maneja sesiones y
  datos financieros en texto plano sobre HTTP). Dos ejemplos mínimos:

  <details><summary>Caddy (certificado automático)</summary>

  ```
  finanzas.ejemplo.com {
      reverse_proxy localhost:80
  }
  ```

  </details>

  <details><summary>Nginx + Let's Encrypt (certbot)</summary>

  ```nginx
  server {
      listen 443 ssl;
      server_name finanzas.ejemplo.com;

      ssl_certificate     /etc/letsencrypt/live/finanzas.ejemplo.com/fullchain.pem;
      ssl_certificate_key /etc/letsencrypt/live/finanzas.ejemplo.com/privkey.pem;

      location / {
          proxy_pass http://localhost:80;
          proxy_set_header Host $host;
          proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      }
  }
  server {
      listen 80;
      server_name finanzas.ejemplo.com;
      return 301 https://$host$request_uri;
  }
  ```

  Certificado: `certbot certonly --standalone -d finanzas.ejemplo.com`.

  </details>

- **Sin segundo factor (2FA).** La protección de sesión es backoff de login,
  rotación de refresh tokens, alertas de nuevo dispositivo y lista de sesiones
  activas revocable — pero no hay TOTP/WebAuthn. Tenga esto en cuenta si expone
  la instancia más allá de su propia red/VPN.
- **Respalde la base de datos.** `docker exec finanzapp_db pg_dump -U finanzapp_user finanzapp | gzip > respaldo.sql.gz`
  (automatícelo con cron). No hay respaldo automático dentro del proyecto.

## Compilar el APK

Cada instancia firma su propio APK; **el keystore nunca va en este repo**.

```bash
# 1) Genere su propio keystore (una sola vez, guárdelo a salvo)
keytool -genkeypair -v -keystore mi-upload-key.jks -alias upload \
  -keyalg RSA -keysize 2048 -validity 10000

# 2) Declare las credenciales en ~/.gradle/gradle.properties (fuera del repo)
FINANZAPP_UPLOAD_STORE_FILE=/ruta/absoluta/mi-upload-key.jks
FINANZAPP_UPLOAD_KEY_ALIAS=upload
FINANZAPP_UPLOAD_STORE_PASSWORD=...
FINANZAPP_UPLOAD_KEY_PASSWORD=...

# 3) Genere el proyecto nativo y compile
cd mobile
FINANZAPP_APP_ID=com.ejemplo.finanzapp FINANZAPP_APP_NAME="Mis Finanzas" \
  npx expo prebuild --clean
cd android && ./gradlew assembleRelease
# APK en android/app/build/outputs/apk/release/
```

Un APK ya instalado solo se actualiza con el mismo `applicationId` y la misma
firma — guarde el keystore si piensa actualizar más adelante.

## Proveedor de precios de bolsa (opcional)

Por omisión los precios de la bolsa son manuales (sin llamadas externas). Puede
activar un proveedor externo (`PRICE_PROVIDER` + `PRICE_PROVIDER_TOKEN` en su
`.env`) — cada instancia usa su propio token y está sujeta a los términos de
servicio de ese proveedor; este proyecto no es parte de esa relación.

## Aviso

Este software se entrega **sin garantía de ningún tipo** (vea [LICENSE](LICENSE)).
No es asesoría financiera ni fiscal — es una herramienta de registro y cálculo;
verifique con su contador o asesor cualquier decisión con impacto fiscal o legal.

## Limitaciones conocidas

- **HTTPS:** sin dominio ni CA propios por omisión — vea la sección Seguridad.
- **Huecos de datos:** si faltan movimientos de un periodo, se cargan a mano (sin
  pantalla dedicada).
- **Recurrentes detectados:** por cuenta/tarjeta, ±10% de variación, solo
  intervalos regulares vigentes.
- **Gestión completa solo en la web** — el móvil es mayormente de lectura (puede
  registrar movimientos, cobrar trabajos, hacer venta rápida y confirmar
  recurrentes/dividendos sin conexión).
- **Alertas:** dentro de la app, sin notificaciones push; historial de 30 leídas.
- **Préstamos:** tasa fija; los otorgados no se reactivan una vez cerrados.
- **Bolsa:** sin splits; costo promedio por casa de bolsa.
- **Anulaciones:** solo pagos de tarjeta y traspasos del periodo abierto.
- **Un solo tema de color por app** entre 12 acentos fijos; sin temas
  personalizados.

## Licencia

[AGPL-3.0](LICENSE) — © 2026 AlexandroAR. Si corre una versión modificada en un
servidor accesible por red, debe ofrecer el código fuente de esa versión a sus
usuarios (sección 13 de la licencia).
