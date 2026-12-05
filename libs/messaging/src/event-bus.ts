import { EventName, EventPayloads } from '@app/contracts';

export const EVENT_BUS = Symbol('EVENT_BUS');

/**
 * Porta de publicação de eventos. Os módulos de domínio dependem só desta interface;
 * a implementação (em processo ou RabbitMQ) é escolhida pela aplicação que os compõe.
 */
export interface EventBus {
  publish<N extends EventName>(event: N, payload: EventPayloads[N]): Promise<void>;
}
