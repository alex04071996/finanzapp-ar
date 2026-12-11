import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateDebitTransactionDto } from '../../debit/transactions/dto/create-transaction.dto';
import { UpdateTransactionDto } from '../../debit/transactions/dto/update-transaction.dto';
import { CategorizeMovementsDto, UpdateMovementCategoryDto } from './categorize.dto';
import { MovementsQueryDto } from './movements-query.dto';

// Fase 7a-1 — validación de los DTO de categoría (formato de cable).
const errorsOf = async <T extends object>(cls: new () => T, plain: object) =>
  (await validate(plainToInstance(cls, plain), { whitelist: true, forbidNonWhitelisted: true })).map((e) => e.property);

const ID = '6f1c1f8e-2a7e-4b8e-9f43-0d3a2b1c4e5f';

describe('DTO de categorías (Fase 7a-1)', () => {
  it('PATCH de categoría: categoría seleccionable o null; ausente, derivada o desconocida → error', async () => {
    expect(await errorsOf(UpdateMovementCategoryDto, { category: 'SUPERMERCADO' })).toEqual([]);
    expect(await errorsOf(UpdateMovementCategoryDto, { category: 'NOMINA' })).toEqual([]);
    expect(await errorsOf(UpdateMovementCategoryDto, { category: null })).toEqual([]);
    expect(await errorsOf(UpdateMovementCategoryDto, {})).toEqual(['category']);
    expect(await errorsOf(UpdateMovementCategoryDto, { category: 'RENDIMIENTOS' })).toEqual(['category']);
    expect(await errorsOf(UpdateMovementCategoryDto, { category: 'X' })).toEqual(['category']);
  });

  it('clasificación masiva: items válidos, filtro anidado con "Sin categoría", tope de 1000', async () => {
    expect(await errorsOf(CategorizeMovementsDto, { category: 'OTROS', items: [{ source: 'debit', id: ID }], dry_run: true })).toEqual([]);
    expect(
      await errorsOf(CategorizeMovementsDto, { category: 'OTROS', filter: { uncategorized: true, category: ['SUPERMERCADO', 'RENDIMIENTOS'], kind: ['expense'] } }),
    ).toEqual([]);
    expect(await errorsOf(CategorizeMovementsDto, { category: 'OTROS', items: [{ source: 'otro', id: ID }] })).toEqual(['items']);
    expect(await errorsOf(CategorizeMovementsDto, { category: 'OTROS', items: [] })).toEqual(['items']);
    const many = Array.from({ length: 1001 }, () => ({ source: 'debit', id: ID }));
    expect(await errorsOf(CategorizeMovementsDto, { category: 'OTROS', items: many })).toEqual(['items']);
    expect(await errorsOf(CategorizeMovementsDto, { category: 'OTROS', filter: { category: ['NOPE'] } })).toEqual(['filter']);
  });

  it('feed: uncategorized desde la query ("true") y categorías nuevas', async () => {
    const dto = plainToInstance(MovementsQueryDto, { uncategorized: 'true', category: 'NOMINA,COMISIONES_INTERESES' });
    expect(await validate(dto)).toEqual([]);
    expect(dto.uncategorized).toBe(true);
    expect(dto.category).toEqual(['NOMINA', 'COMISIONES_INTERESES']);
  });

  it('gasto/depósito de débito: category opcional; en el PATCH acepta null', async () => {
    const base = { account_id: ID, type: 'expense', amount: 1, description: 'x', transaction_date: '2026-11-25' };
    expect(await errorsOf(CreateDebitTransactionDto, base)).toEqual([]);
    expect(await errorsOf(CreateDebitTransactionDto, { ...base, category: 'VIAJES' })).toEqual([]);
    expect(await errorsOf(CreateDebitTransactionDto, { ...base, category: 'X' })).toEqual(['category']);
    expect(await errorsOf(UpdateTransactionDto, { category: null })).toEqual([]);
  });
});
