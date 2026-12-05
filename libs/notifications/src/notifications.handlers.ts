import { Injectable } from '@nestjs/common';
import { Events, OrderCreatedEvent, PaymentApprovedEvent, PaymentRejectedEvent } from '@app/contracts';
import { HandlesEvent } from '@app/messaging';
import { NotificationsService } from './notifications.service';

@Injectable()
export class NotificationsEventHandlers {
  constructor(private readonly notifications: NotificationsService) {}

  @HandlesEvent(Events.OrderCreated)
  onOrderCreated(event: OrderCreatedEvent): Promise<void> {
    return this.notifications.record(event.orderId, Events.OrderCreated);
  }

  @HandlesEvent(Events.PaymentApproved)
  onPaymentApproved(event: PaymentApprovedEvent): Promise<void> {
    return this.notifications.record(event.orderId, Events.PaymentApproved);
  }

  @HandlesEvent(Events.PaymentRejected)
  onPaymentRejected(event: PaymentRejectedEvent): Promise<void> {
    return this.notifications.record(event.orderId, Events.PaymentRejected);
  }
}
