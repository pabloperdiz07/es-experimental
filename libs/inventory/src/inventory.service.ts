import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ReservationRequest, ReservationResult, StockView } from '@app/contracts';
import { aggregateLines, checkAvailability } from './inventory.domain';

/** API pública do módulo de Estoque (também usada pelo adaptador local do monólito). */
@Injectable()
export class InventoryService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async getStock(productId: number): Promise<StockView | null> {
    const rows: { product_id: number; available: number; reserved: number }[] = await this.dataSource.query(
      'SELECT product_id, available, reserved FROM inventory.stock_items WHERE product_id = $1',
      [productId],
    );
    const row = rows[0];
    return row ? { productId: row.product_id, available: row.available, reserved: row.reserved } : null;
  }

  /** Reserva tudo ou nada, com lock pessimista nas linhas de estoque. Idempotente por orderId. */
  reserve(request: ReservationRequest): Promise<ReservationResult> {
    const lines = aggregateLines(request.items);
    const productIds = lines.map((l) => l.productId);
    const quantities = lines.map((l) => l.quantity);

    return this.dataSource.transaction(async (em) => {
      const existing: unknown[] = await em.query('SELECT 1 FROM inventory.reservations WHERE order_id = $1 LIMIT 1', [
        request.orderId,
      ]);
      if (existing.length > 0) return { ok: true } as const;

      const rows: { product_id: number; available: number }[] = await em.query(
        `SELECT product_id, available FROM inventory.stock_items
          WHERE product_id = ANY($1::int[]) ORDER BY product_id FOR UPDATE`,
        [productIds],
      );
      const result = checkAvailability(lines, new Map(rows.map((r) => [r.product_id, r.available])));
      if (!result.ok) return result;

      await em.query(
        `UPDATE inventory.stock_items s
            SET available = s.available - r.qty, reserved = s.reserved + r.qty, updated_at = now()
           FROM unnest($1::int[], $2::int[]) AS r(product_id, qty)
          WHERE s.product_id = r.product_id`,
        [productIds, quantities],
      );
      await em.query(
        `INSERT INTO inventory.reservations (order_id, product_id, quantity, status)
         SELECT $1, r.product_id, r.qty, 'RESERVED' FROM unnest($2::int[], $3::int[]) AS r(product_id, qty)`,
        [request.orderId, productIds, quantities],
      );
      return result;
    });
  }

  /** Pagamento aprovado: a reserva vira baixa definitiva. Idempotente (só age sobre reservas RESERVED). */
  async confirm(orderId: string): Promise<void> {
    await this.dataSource.query(
      `WITH r AS (
         UPDATE inventory.reservations SET status = 'CONFIRMED'
          WHERE order_id = $1 AND status = 'RESERVED'
          RETURNING product_id, quantity)
       UPDATE inventory.stock_items s
          SET reserved = s.reserved - r.quantity, updated_at = now()
         FROM r WHERE s.product_id = r.product_id`,
      [orderId],
    );
  }

  /** Pagamento recusado: devolve as quantidades ao disponível. Idempotente. */
  async release(orderId: string): Promise<void> {
    await this.dataSource.query(
      `WITH r AS (
         UPDATE inventory.reservations SET status = 'RELEASED'
          WHERE order_id = $1 AND status = 'RESERVED'
          RETURNING product_id, quantity)
       UPDATE inventory.stock_items s
          SET available = s.available + r.quantity, reserved = s.reserved - r.quantity, updated_at = now()
         FROM r WHERE s.product_id = r.product_id`,
      [orderId],
    );
  }
}
