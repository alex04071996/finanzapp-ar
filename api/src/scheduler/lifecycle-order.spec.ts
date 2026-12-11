import { Global, Injectable, Module, OnApplicationBootstrap, OnModuleInit } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { TasksService } from './tasks.service';

// Fase U-1 — los cron jobs arrancan en onApplicationBootstrap: Nest lo llama
// después de TODOS los onModuleInit, así la config de instancia (global, cargada
// en su onModuleInit) ya está lista aunque cambie el orden entre módulos.
const log: string[] = [];

@Injectable()
class FakeConfig implements OnModuleInit {
  tz: string | null = null;
  async onModuleInit() {
    await new Promise((r) => setTimeout(r, 20));
    this.tz = 'America/Mexico_City';
    log.push('config');
  }
}
@Global()
@Module({ providers: [FakeConfig], exports: [FakeConfig] })
class FakeConfigModule {}

@Injectable()
class FakeTasks implements OnApplicationBootstrap {
  constructor(private readonly config: FakeConfig) {}
  onApplicationBootstrap() {
    log.push(`jobs:${this.config.tz}`);
  }
}
@Module({ providers: [FakeTasks] })
class FakeTasksModule {}

describe('Fase U-1 — orden de arranque del scheduler', () => {
  it('TasksService usa onApplicationBootstrap (no onModuleInit)', () => {
    expect(typeof TasksService.prototype.onApplicationBootstrap).toBe('function');
    expect((TasksService.prototype as unknown as { onModuleInit?: unknown }).onModuleInit).toBeUndefined();
  });

  it('onApplicationBootstrap corre después de los onModuleInit de los demás módulos', async () => {
    // El módulo de las tareas se importa ANTES que el de la config.
    const m = await Test.createTestingModule({ imports: [FakeTasksModule, FakeConfigModule] }).compile();
    await m.createNestApplication().init();
    expect(log).toEqual(['config', 'jobs:America/Mexico_City']);
  });
});
