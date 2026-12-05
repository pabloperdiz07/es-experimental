import { Inject, Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { AmqpConnectionManager, ChannelWrapper, connect } from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { EventName, EventPayloads } from '@app/contracts';
import { EventBus } from '../event-bus';
import { EventHandlerExplorer, RegisteredHandler } from '../event-handler.explorer';

export const RABBITMQ_OPTIONS = Symbol('RABBITMQ_OPTIONS');

export interface RabbitMqOptions {
  url: string;
  /** Prefixo das filas deste serviço, ex.: "orders" -> fila "orders.OrdersEventHandlers.onPaymentApproved". */
  serviceName: string;
  /** Mensagens não confirmadas por consumidor. */
  prefetch: number;
}

const EXCHANGE = 'shop.events';
const DEAD_LETTER_EXCHANGE = 'shop.events.dlx';
const DEAD_LETTER_QUEUE = 'shop.events.dead-letter';

/**
 * Barramento RabbitMQ (microsserviços). Exchange topic durável; uma fila durável por handler,
 * ligada pela routing key = nome do evento. A publicação espera a confirmação do broker (publisher confirms).
 * Entrega at-least-once: ack após o handler; em erro, a mensagem vai para a dead-letter queue (sem retry).
 */
@Injectable()
export class RabbitMqEventBus implements EventBus, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RabbitMqEventBus.name);
  private connection?: AmqpConnectionManager;
  private publisher?: ChannelWrapper;
  private consumer?: ChannelWrapper;

  constructor(
    @Inject(RABBITMQ_OPTIONS) private readonly options: RabbitMqOptions,
    private readonly explorer: EventHandlerExplorer,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // TCP_NODELAY: o amqplib deixa o algoritmo de Nagle ligado por padrão; combinado com o ACK atrasado do
    // Linux, isso soma ~40 ms a cada publicação confirmada. Desligá-lo é a configuração usual em produção.
    const connection = connect([this.options.url], { connectionOptions: { noDelay: true } });
    this.connection = connection;
    this.publisher = connection.createChannel({
      json: true,
      confirm: true,
      setup: (ch: ConfirmChannel) => ch.assertExchange(EXCHANGE, 'topic', { durable: true }),
    });
    await this.publisher.waitForConnect();

    const handlers = this.explorer.explore();
    if (handlers.length === 0) return;

    this.consumer = connection.createChannel({
      setup: async (ch: ConfirmChannel) => {
        await ch.assertExchange(EXCHANGE, 'topic', { durable: true });
        await ch.assertExchange(DEAD_LETTER_EXCHANGE, 'fanout', { durable: true });
        await ch.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
        await ch.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, '');
        await ch.prefetch(this.options.prefetch);
        for (const handler of handlers) {
          const queue = `${this.options.serviceName}.${handler.consumer}`;
          await ch.assertQueue(queue, { durable: true, deadLetterExchange: DEAD_LETTER_EXCHANGE });
          await ch.bindQueue(queue, EXCHANGE, handler.event);
          await ch.consume(queue, (msg) => this.dispatch(ch, msg, handler));
        }
      },
    });
    await this.consumer.waitForConnect();
  }

  async publish<N extends EventName>(event: N, payload: EventPayloads[N]): Promise<void> {
    if (!this.publisher) throw new Error('RabbitMqEventBus ainda não inicializado');
    await this.publisher.publish(EXCHANGE, event, payload, { persistent: true, contentType: 'application/json' });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.consumer?.close();
    await this.publisher?.close();
    await this.connection?.close();
  }

  private dispatch(ch: ConfirmChannel, msg: ConsumeMessage | null, handler: RegisteredHandler): void {
    if (!msg) return;
    let payload: unknown;
    try {
      payload = JSON.parse(msg.content.toString('utf8'));
    } catch {
      ch.nack(msg, false, false);
      return;
    }
    handler.handle(payload).then(
      () => ch.ack(msg),
      (err: unknown) => {
        this.logger.error(`Falha em ${handler.consumer} (${handler.event}): ${String(err)}`);
        ch.nack(msg, false, false);
      },
    );
  }
}
