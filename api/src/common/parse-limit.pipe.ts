import { ArgumentMetadata, BadRequestException, Injectable, ParseIntPipe, PipeTransform } from '@nestjs/common';

// N-3 (Fase 13-2) — los 3 endpoints "legacy" que leen `limit` directo de @Query (sin pasar
// por un DTO de class-validator, a diferencia de movements-query.dto.ts/client-errors.dto.ts,
// que ya tenían su propio @Max): sin tope, un `limit` enorme obliga a Postgres/Nest a construir
// y serializar una página gigantesca por request. Mismo tope (100) que el resto del API.
const intPipe = new ParseIntPipe();

@Injectable()
export class ParseLimitPipe implements PipeTransform<string, Promise<number>> {
  constructor(private readonly max = 100) {}

  async transform(value: string, metadata: ArgumentMetadata): Promise<number> {
    const n = await intPipe.transform(value, metadata);
    if (n == null) throw new BadRequestException('limit inválido');
    if (n > this.max) throw new BadRequestException(`limit no puede ser mayor que ${this.max}`);
    return n;
  }
}
