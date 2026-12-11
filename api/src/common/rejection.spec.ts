import { ArgumentMetadata, BadRequestException, NotFoundException } from '@nestjs/common';
import { IsNumber, IsString } from 'class-validator';
import { CodedValidationPipe } from './coded-validation.pipe';
import { canonicalJson, requestHash } from './idempotency/idempotency.service';
import { withRejectionCode } from './rejection-code.filter';

class Dto {
  @IsString() name!: string;
  @IsNumber() amount!: number;
}

describe('Fase 6-1 — rechazos con código y JSON canónico', () => {
  it('ValidationPipe global: 400 con code VALIDATION_ERROR y la MISMA lista de mensajes', async () => {
    const pipe = new CodedValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const meta: ArgumentMetadata = { type: 'body', metatype: Dto };
    try {
      await pipe.transform({ name: 1 }, meta);
      throw new Error('no lanzó');
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      const body = (e as BadRequestException).getResponse() as Record<string, unknown>;
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.statusCode).toBe(400);
      expect(body.error).toBe('Bad Request');
      expect(Array.isArray(body.message)).toBe(true);
      expect((body.message as string[]).some((m) => m.includes('amount'))).toBe(true);
    }
  });

  it('filtro de respaldo: 400/404 sin código reciben uno; el resto y los que ya traen código no cambian', () => {
    expect(withRejectionCode(400, new BadRequestException('x').getResponse())).toMatchObject({ code: 'VALIDATION_ERROR', message: 'x' });
    expect(withRejectionCode(404, new NotFoundException('y').getResponse())).toMatchObject({ code: 'NOT_FOUND', message: 'y' });
    expect(withRejectionCode(400, { statusCode: 400, code: 'INSUFFICIENT_FUNDS', message: 'z' })).toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
    expect(withRejectionCode(403, { statusCode: 403, code: 'REAUTH_REQUIRED', message: 'r' })).toMatchObject({ code: 'REAUTH_REQUIRED' });
    expect(withRejectionCode(401, { statusCode: 401, message: 'Unauthorized' })).not.toHaveProperty('code');
  });

  it('el hash de la petición no depende del orden de las llaves, sí de la ruta y del contenido', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}');
    const h = requestHash('POST /api/debit/transactions', { amount: 1, type: 'expense' });
    expect(requestHash('POST /api/debit/transactions', { type: 'expense', amount: 1 })).toBe(h);
    // Fase U-1: sin cuerpo (Express 5: undefined) = cuerpo vacío (Express 4: {}).
    expect(requestHash('POST /api/x', undefined)).toBe(requestHash('POST /api/x', {}));
    expect(requestHash('POST /api/debit/accounts/transfer', { type: 'expense', amount: 1 })).not.toBe(h);
    expect(requestHash('POST /api/debit/transactions', { type: 'expense', amount: 2 })).not.toBe(h);
  });
});
