import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { QueryFailedError, Repository } from 'typeorm';
import { Events, OrderCreatedEvent } from '@app/contracts';
import { EVENT_BUS, EventBus } from '@app/messaging';
import { Payment } from './payment.entity';
import { decidePayment, PAYMENT_POLICY, PaymentPolicy } from './payments.domain';

const UNIQUE_VIOLATION = '23505';

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment) private readonly payments: Repository<Payment>,
    @Inject(EVENT_BUS) private readonly bus: EventBus,
    @Inject(PAYMENT_POLICY) private readonly policy: PaymentPolicy,
  ) {}

  /**
   * Processa o pagamento de um pedido. Idempotente: se o pedido já tem pagamento, republica a decisão gravada
   * (cobre a falha entre gravar e publicar quando a mensagem é reentregue).
   */
  async processOrder(event: OrderCreatedEvent): Promise<void> {
    const existing = await this.payments.findOneBy({ orderId: event.orderId });
    if (existing) return this.announce(existing);

    const decision = decidePayment({ amountCents: event.totalCents, customerId: event.customerId }, this.policy);
    if (this.policy.delayMs > 0) await sleep(this.policy.delayMs);

    const payment: Payment = this.payments.create({
      id: randomUUID(),
      orderId: event.orderId,
      amountCents: event.totalCents,
      status: decision.approved ? 'APPROVED' : 'REJECTED',
      reason: decision.approved ? null : decision.reason,
    });
    try {
      await this.payments.insert(payment);
    } catch (err) {
      // Entrega concorrente do mesmo evento: o outro consumidor já gravou e publicou.
      if (err instanceof QueryFailedError && (err.driverError as { code?: string }).code === UNIQUE_VIOLATION) return;
      throw err;
    }
    await this.announce(payment);
  }

  private async announce(payment: Payment): Promise<void> {
    const occurredAt = new Date().toISOString();
    if (payment.status === 'APPROVED') {
      await this.bus.publish(Events.PaymentApproved, {
        orderId: payment.orderId,
        paymentId: payment.id,
        amountCents: payment.amountCents,
        occurredAt,
      });
    } else {
      await this.bus.publish(Events.PaymentRejected, {
        orderId: payment.orderId,
        paymentId: payment.id,
        reason: payment.reason ?? 'UNKNOWN',
        occurredAt,
      });
    }
  }
}
