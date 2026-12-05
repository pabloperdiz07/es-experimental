import { Injectable } from '@nestjs/common';
import { Events, PaymentApprovedEvent, PaymentRejectedEvent } from '@app/contracts';
import { HandlesEvent } from '@app/messaging';
import { OrdersService } from './orders.service';

@Injectable()
export class OrdersEventHandlers {
  constructor(private readonly orders: OrdersService) {}

  @HandlesEvent(Events.PaymentApproved)
  onPaymentApproved(event: PaymentApprovedEvent): Promise<void> {
    return this.orders.markPaid(event.orderId);
  }

  @HandlesEvent(Events.PaymentRejected)
  onPaymentRejected(event: PaymentRejectedEvent): Promise<void> {
    return this.orders.markCancelled(event.orderId, event.reason);
  }
}
