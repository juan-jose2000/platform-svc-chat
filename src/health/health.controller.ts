import { Controller, Get } from '@nestjs/common';
import { Public } from '@org/platform-lib-common';
import { DataSource } from 'typeorm';

@Controller('health')
export class HealthController {
  constructor(private readonly dataSource: DataSource) {}

  /** Si la base de datos falla, la consulta lanza y Nest responde 500. */
  @Public()
  @Get()
  async check() {
    await this.dataSource.query('SELECT 1');
    return { status: 'ok' };
  }
}
