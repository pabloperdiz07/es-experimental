import { Module } from '@nestjs/common';
import { CatalogModule } from '@app/catalog';
import { bootstrapHttp, DatabaseModule } from '@app/shared';

/** Serviço de Catálogo: só atende HTTP (público e interno); não usa mensageria. */
@Module({ imports: [DatabaseModule.forRoot(), CatalogModule] })
export class CatalogServiceModule {}

bootstrapHttp(CatalogServiceModule, 'catalog-service').catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
