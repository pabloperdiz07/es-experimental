import { ConflictException, Inject, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import {
  CATALOG_PORT,
  CatalogPort,
  CreateOrderDto,
  Events,
  INVENTORY_PORT,
  InventoryPort,
  OrderView,
} from '@app/contracts';
import { EVENT_BUS, EventBus } from '@app/messaging';
import { normalizeLines, priceLines, UnknownProductError } from './orders.domain';
import { Order, OrderItem } from './orders.entities';

@Injectable()
export class OrdersService {
  constructor(
    @Inject(CATALOG_PORT) private readonly catalog: CatalogPort,
    @Inject(INVENTORY_PORT) private readonly inventory: InventoryPort,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(OrderItem) private readonly orderItems: Repository<OrderItem>,
  ) {}

  /**
   * Checkout: cotação (síncrona) → reserva de estoque (síncrona) → grava PENDING → publica order.created.
   * O pagamento acontece de forma assíncrona (coreografia), e o pedido vira PAID ou CANCELLED depois.
   */
  async place(dto: CreateOrderDto): Promise<OrderView> {
    const lines = normalizeLines(dto.items);
    const quotes = await this.catalog.getPrices(lines.map((l) => l.productId));

    let priced: ReturnType<typeof priceLines>;
    try {
      priced = priceLines(lines, quotes);
    } catch (err) {
      if (err instanceof UnknownProductError) throw new UnprocessableEntityException(err.message);
      throw err;
    }

    const orderId = randomUUID();
    const reservation = await this.inventory.reserve({ orderId, items: lines });
    if (!reservation.ok) throw new ConflictException(reservation);

    const createdAt = await this.dataSource.transaction(async (em) => {
      const inserted = await em.insert(Order, {
        id: orderId,
        customerId: dto.customerId,
        status: 'PENDING',
        totalCents: priced.totalCents,
        rejectionReason: null,
        paidAt: null,
        cancelledAt: null,
      });
      await em.insert(
        OrderItem,
        priced.items.map((i) => ({ orderId, ...i })),
      );
      return inserted.generatedMaps[0]?.createdAt as Date | undefined;
    });

    await this.bus.publish(Events.OrderCreated, {
      orderId,
      customerId: dto.customerId,
      totalCents: priced.totalCents,
      items: lines,
      occurredAt: new Date().toISOString(),
    });

    return {
      id: orderId,
      customerId: dto.customerId,
      status: 'PENDING',
      totalCents: priced.totalCents,
      rejectionReason: null,
      createdAt: (createdAt ?? new Date()).toISOString(),
      items: priced.items,
    };
  }

  async get(id: string): Promise<OrderView | null> {
    const order = await this.orders.findOneBy({ id });
    if (!order) return null;
    const items = await this.orderItems.find({ where: { orderId: id }, order: { productId: 'ASC' } });
    return {
      id: order.id,
      customerId: order.customerId,
      status: order.status,
      totalCents: order.totalCents,
      rejectionReason: order.rejectionReason,
      createdAt: order.createdAt.toISOString(),
      items: items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPriceCents: i.unitPriceCents })),
    };
  }

  /** Transições idempotentes: só um pedido PENDING muda de estado (o WHERE faz a guarda no banco). */
  async markPaid(orderId: string): Promise<void> {
    await this.orders.update({ id: orderId, status: 'PENDING' }, { status: 'PAID', paidAt: () => 'now()' });
  }

  async markCancelled(orderId: string, reason: string): Promise<void> {
    await this.orders.update(
      { id: orderId, status: 'PENDING' },
      { status: 'CANCELLED', cancelledAt: () => 'now()', rejectionReason: reason.slice(0, 64) },
    );
  }
}
