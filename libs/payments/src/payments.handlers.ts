import { Injectable } from '@nestjs/common';
import { Events, OrderCreatedEvent } from '@app/contracts';
import { HandlesEvent } from '@app/messaging';
import { PaymentsService } from './payments.service';

@Injectable()
export class PaymentsEventHandlers {
  constructor(private readonly payments: PaymentsService) {}

  @HandlesEvent(Events.OrderCreated)
  onOrderCreated(event: OrderCreatedEvent): Promise<void> {
    return this.payments.processOrder(event);
  }
}
