import { Injectable } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { setImmediate as tick } from 'node:timers/promises';
import { Events, OrderCreatedEvent, PaymentApprovedEvent } from '@app/contracts';
import { EVENT_BUS, EventBus } from '../event-bus';
import { HandlesEvent } from '../handles-event.decorator';
import { InProcessMessagingModule } from './in-process-messaging.module';

@Injectable()
class Recorder {
  readonly received: string[] = [];

  @HandlesEvent(Events.OrderCreated)
  async onOrderCreated(e: OrderCreatedEvent): Promise<void> {
    this.received.push(`created:${e.orderId}`);
  }

  @HandlesEvent(Events.PaymentApproved)
  async onApproved(e: PaymentApprovedEvent): Promise<void> {
    this.received.push(`approved:${e.orderId}`);
  }

  notAHandler(): void {}
}

describe('InProcessEventBus', () => {
  it('descobre os @HandlesEvent e entrega cada evento só aos seus handlers, de forma assíncrona', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [InProcessMessagingModule.forRoot()],
      providers: [Recorder],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();

    const bus = app.get<EventBus>(EVENT_BUS);
    const recorder = app.get(Recorder);

    await bus.publish(Events.OrderCreated, {
      orderId: 'o-1',
      customerId: 'c',
      totalCents: 1,
      items: [],
      occurredAt: '',
    });
    expect(recorder.received).toEqual([]); // publicação não espera o handler

    await tick();
    expect(recorder.received).toEqual(['created:o-1']);

    await app.close();
  });
});
