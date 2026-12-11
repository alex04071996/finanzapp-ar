import { ArgumentsHost } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaExceptionFilter } from './prisma-exception.filter';

function err(code: string, message = 'boom'): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(message, { code, clientVersion: 'test' });
}

function host(): { host: ArgumentsHost; status: jest.Mock; json: jest.Mock } {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const h = { switchToHttp: () => ({ getResponse: () => ({ status }) }) } as unknown as ArgumentsHost;
  return { host: h, status, json };
}

describe('PrismaExceptionFilter (L-2, Fase 13-2)', () => {
  const filter = new PrismaExceptionFilter();
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    errorSpy = jest.spyOn(require('@nestjs/common').Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => errorSpy.mockRestore());

  it('P2002 (único duplicado) → 409', () => {
    const { host: h, status, json } = host();
    filter.catch(err('P2002'), h);
    expect(status).toHaveBeenCalledWith(409);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409 }));
  });

  it('P2003 (llave foránea) → 409', () => {
    const { host: h, status } = host();
    filter.catch(err('P2003'), h);
    expect(status).toHaveBeenCalledWith(409);
  });

  it('P2025 (no encontrado) → 404, con code de la red de seguridad existente', () => {
    const { host: h, status, json } = host();
    filter.catch(err('P2025'), h);
    expect(status).toHaveBeenCalledWith(404);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404, code: 'NOT_FOUND' }));
  });

  it('P2020 (fuera de rango / desbordamiento numérico) → 400, con code de la red de seguridad existente', () => {
    const { host: h, status, json } = host();
    filter.catch(err('P2020'), h);
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, code: 'VALIDATION_ERROR' }));
  });

  it('código NO mapeado → 500 genérico, sin el mensaje de Prisma en el cuerpo, logueado completo', () => {
    const { host: h, status, json } = host();
    filter.catch(err('P2999', 'detalle interno sensible de la tabla X'), h);
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({ statusCode: 500, message: 'Internal server error' });
    expect(JSON.stringify(json.mock.calls[0])).not.toContain('detalle interno sensible');
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('P2999'));
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('detalle interno sensible de la tabla X'));
  });
});
