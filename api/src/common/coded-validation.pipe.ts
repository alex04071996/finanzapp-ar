import { BadRequestException, HttpException, ValidationError, ValidationPipe } from '@nestjs/common';

// Fase 6-1: ValidationPipe global con `code: VALIDATION_ERROR` en el cuerpo del
// 400. Aditivo: `message` sigue siendo la misma lista de textos que arma Nest
// (la web la une con ". "; el APK 1.4.0 solo mira el estado).
export class CodedValidationPipe extends ValidationPipe {
  public override createExceptionFactory(): (errors?: ValidationError[]) => unknown {
    const base = super.createExceptionFactory();
    return (errors: ValidationError[] = []) => {
      const original = base(errors);
      if (!(original instanceof HttpException)) return original;
      const r = original.getResponse();
      const fields = typeof r === 'object' && r !== null ? r : { message: r };
      return new BadRequestException({ statusCode: 400, error: 'Bad Request', ...fields, code: 'VALIDATION_ERROR' });
    };
  }
}
