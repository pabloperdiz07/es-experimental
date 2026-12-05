import { OrderLine } from './events';

/**
 * Portas síncronas que o módulo de Pedidos usa para falar com Catálogo e Estoque.
 * Monólito: adaptadores locais (chamada de método). Microsserviços: adaptadores HTTP.
 */

export const CATALOG_PORT = Symbol('CATALOG_PORT');

export interface PriceQuote {
  productId: number;
  name: string;
  priceCents: number;
}

export interface CatalogPort {
  /** Devolve as cotações dos produtos existentes; ids desconhecidos são omitidos. */
  getPrices(productIds: number[]): Promise<PriceQuote[]>;
}

export const INVENTORY_PORT = Symbol('INVENTORY_PORT');

export interface ReservationRequest {
  orderId: string;
  items: OrderLine[];
}

export type ReservationFailureReason = 'INSUFFICIENT_STOCK' | 'UNKNOWN_PRODUCT';

export type ReservationResult =
  | { ok: true }
  | { ok: false; reason: ReservationFailureReason; productId: number };

export interface InventoryPort {
  /** Reserva todos os itens ou nenhum. Idempotente por orderId. */
  reserve(request: ReservationRequest): Promise<ReservationResult>;
}
