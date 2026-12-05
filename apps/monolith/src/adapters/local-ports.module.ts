import { Injectable, Module } from '@nestjs/common';
import {
  CATALOG_PORT,
  CatalogPort,
  INVENTORY_PORT,
  InventoryPort,
  PriceQuote,
  ReservationRequest,
  ReservationResult,
} from '@app/contracts';
import { CatalogModule, CatalogService } from '@app/catalog';
import { InventoryModule, InventoryService } from '@app/inventory';

/** Monólito: as portas de Pedidos viram chamadas de método para a API pública dos outros módulos. */

@Injectable()
export class CatalogLocalAdapter implements CatalogPort {
  constructor(private readonly catalog: CatalogService) {}

  getPrices(productIds: number[]): Promise<PriceQuote[]> {
    return this.catalog.getPrices(productIds);
  }
}

@Injectable()
export class InventoryLocalAdapter implements InventoryPort {
  constructor(private readonly inventory: InventoryService) {}

  reserve(request: ReservationRequest): Promise<ReservationResult> {
    return this.inventory.reserve(request);
  }
}

@Module({
  imports: [CatalogModule, InventoryModule],
  providers: [
    { provide: CATALOG_PORT, useClass: CatalogLocalAdapter },
    { provide: INVENTORY_PORT, useClass: InventoryLocalAdapter },
  ],
  exports: [CATALOG_PORT, INVENTORY_PORT],
})
export class LocalPortsModule {}
