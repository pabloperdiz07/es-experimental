import { Controller, Get } from '@nestjs/common';
import { DataSource } from 'typeorm';

/** Usado pelo healthcheck do Docker e para medir o tempo até a aplicação ficar pronta. */
@Controller('health')
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  async check(): Promise<{ status: 'ok' }> {
    await this.dataSource.query('SELECT 1');
    return { status: 'ok' };
  }
}
