import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { EventName, EventPayloads } from '@app/contracts';
import { EventBus } from '../event-bus';
import { EventHandlerExplorer, RegisteredHandler } from '../event-handler.explorer';

/**
 * Barramento em processo (monólito). A publicação retorna imediatamente e cada handler roda
 * de forma assíncrona no próximo ciclo do event loop, como um listener assíncrono de eventos.
 * Entrega at-most-once: um erro no handler é registrado e o evento não é reprocessado.
 */
@Injectable()
export class InProcessEventBus implements EventBus, OnApplicationBootstrap {
  private readonly logger = new Logger(InProcessEventBus.name);
  private readonly handlers = new Map<EventName, RegisteredHandler[]>();

  constructor(private readonly explorer: EventHandlerExplorer) {}

  onApplicationBootstrap(): void {
    for (const handler of this.explorer.explore()) {
      const list = this.handlers.get(handler.event) ?? [];
      list.push(handler);
      this.handlers.set(handler.event, list);
    }
  }

  async publish<N extends EventName>(event: N, payload: EventPayloads[N]): Promise<void> {
    for (const handler of this.handlers.get(event) ?? []) {
      setImmediate(() => {
        handler.handle(payload).catch((err: unknown) => {
          this.logger.error(`Falha em ${handler.consumer} (${event}): ${String(err)}`);
        });
      });
    }
  }
}
