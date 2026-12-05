import { DynamicModule, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { env, envInt } from './env';
import { HealthController } from './health.controller';

/**
 * Conexão PostgreSQL. O DDL vem dos scripts em infra/postgres (o mesmo nas duas arquiteturas),
 * por isso synchronize fica desligado. Cada módulo registra as próprias entidades com forFeature.
 */
@Module({})
export class DatabaseModule {
  static forRoot(): DynamicModule {
    return {
      module: DatabaseModule,
      imports: [
        TypeOrmModule.forRootAsync({
          useFactory: () => ({
            type: 'postgres' as const,
            host: env('DB_HOST', 'localhost'),
            port: envInt('DB_PORT', 5432),
            username: env('DB_USER'),
            password: env('DB_PASSWORD'),
            database: env('DB_NAME'),
            poolSize: envInt('DB_POOL_SIZE', 10),
            autoLoadEntities: true,
            synchronize: false,
            logging: false,
          }),
        }),
      ],
      controllers: [HealthController],
    };
  }
}
