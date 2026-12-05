import { Injectable } from '@nestjs/common';
import { Events, PaymentApprovedEvent, PaymentRejectedEvent } from '@app/contracts';
import { HandlesEvent } from '@app/messaging';
import { InventoryService } from './inventory.service';

@Injectable()
export class InventoryEventHandlers {
  constructor(private readonly inventory: InventoryService) {}

  @HandlesEvent(Events.PaymentApproved)
  onPaymentApproved(event: PaymentApprovedEvent): Promise<void> {
    return this.inventory.confirm(event.orderId);
  }

  @HandlesEvent(Events.PaymentRejected)
  onPaymentRejected(event: PaymentRejectedEvent): Promise<void> {
    return this.inventory.release(event.orderId);
  }
}
