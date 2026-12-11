import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { CodedValidationPipe } from './common/coded-validation.pipe';
import { appEnvironment } from './common/app-env';
import { assertInstanceSecrets } from './common/instance-secrets';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';

async function bootstrap(): Promise<void> {
  // Fase 10a-1.1: sin APP_ENV válido (prod | dev) el API no arranca.
  appEnvironment();
  // Fase 13-1: sin secretos válidos (vacíos, cortos o de ejemplo) el API no arranca.
  assertInstanceSecrets();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Cabeceras de seguridad (X-Content-Type-Options, X-Frame-Options, etc.).
  // Defaults de helmet: COEP queda DESACTIVADO, así que no choca con el
  // Cross-Origin-Embedder-Policy que Nginx fija para la SPA.
  app.use(helmet());

  // Detrás de Nginx: confiar en 1 proxy para que req.ip use X-Forwarded-For
  // (rate limiting por IP real del cliente, no la del proxy).
  app.set('trust proxy', 1);

  // Necesario para leer la cookie HttpOnly 'refresh_token' en clientes web.
  app.use(cookieParser());

  // CORS para orígenes conocidos: CORS_ORIGINS (separados por coma) + APP_URL
  // (origen de producción). credentials:true es obligatorio: el refresh_token
  // viaja en cookie HttpOnly.
  app.enableCors({
    origin: (origin, cb) => {
      const allowed = [
        ...(process.env.CORS_ORIGINS ?? '').split(','),
        process.env.APP_URL,
      ]
        .map((o) => o?.trim())
        .filter(Boolean);
      // Permitir requests sin origin (curl, Expo Go nativo).
      if (!origin || allowed.includes(origin)) return cb(null, true);
      // Rechazo limpio: sin header ACAO el navegador lo bloquea (403),
      // sin lanzar excepción (que NestJS convertiría en 500).
      cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    // X-Background (Fase 3a): marca peticiones automáticas que no cuentan como
    // actividad. La web nueva va same-origin (proxy), pero se permite igual.
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Background'],
  });

  // L-2 (Fase 13-2): red de seguridad para errores de Prisma sin atrapar (ver el filtro).
  app.useGlobalFilters(new PrismaExceptionFilter());

  // Prefijo global /api → coincide con el routing de Nginx (location /api/)
  app.setGlobalPrefix('api');

  // Validación declarativa de todos los DTOs entrantes
  app.useGlobalPipes(
    // Fase 6-1: igual que ValidationPipe, con code VALIDATION_ERROR en el 400.
    new CodedValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port, '0.0.0.0');
}

void bootstrap();
