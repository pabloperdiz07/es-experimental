import { BadGatewayException, Module, OnModuleDestroy } from '@nestjs/common';
import {
  CATALOG_PORT,
  CatalogPort,
  INVENTORY_PORT,
  InventoryPort,
  PriceQuote,
  ReservationRequest,
  ReservationResult,
} from '@app/contracts';
import { env, envInt } from '@app/shared';
import { HttpJsonClient } from './http-json.client';

/** Microsserviços: as portas de Pedidos viram chamadas HTTP para as rotas internas dos outros serviços. */

export class CatalogHttpAdapter implements CatalogPort, OnModuleDestroy {
  constructor(private readonly http: HttpJsonClient) {}

  async getPrices(productIds: number[]): Promise<PriceQuote[]> {
    const res = await this.http.post<PriceQuote[]>('/internal/catalog/prices', { productIds });
    if (res.status !== 200 || !res.body) throw new BadGatewayException(`catalog-service respondeu ${res.status}`);
    return res.body;
  }

  onModuleDestroy(): Promise<void> {
    return this.http.close();
  }
}

export class InventoryHttpAdapter implements InventoryPort, OnModuleDestroy {
  constructor(private readonly http: HttpJsonClient) {}

  async reserve(request: ReservationRequest): Promise<ReservationResult> {
    const res = await this.http.post<ReservationResult>('/internal/inventory/reservations', request);
    if ((res.status === 200 || res.status === 409) && res.body) return res.body;
    throw new BadGatewayException(`inventory-service respondeu ${res.status}`);
  }

  onModuleDestroy(): Promise<void> {
    return this.http.close();
  }
}

const client = (urlVar: string) =>
  new HttpJsonClient(env(urlVar), envInt('HTTP_POOL_CONNECTIONS', 64), envInt('HTTP_TIMEOUT_MS', 10_000));

@Module({
  providers: [
    { provide: CATALOG_PORT, useFactory: () => new CatalogHttpAdapter(client('CATALOG_URL')) },
    { provide: INVENTORY_PORT, useFactory: () => new InventoryHttpAdapter(client('INVENTORY_URL')) },
  ],
  exports: [CATALOG_PORT, INVENTORY_PORT],
})
export class HttpPortsModule {}
