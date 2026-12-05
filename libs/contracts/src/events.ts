/**
 * Eventos de domínio trocados entre módulos.
 * Monólito: entregues em processo. Microsserviços: publicados no RabbitMQ (exchange topic).
 * O nome do evento é também a routing key.
 */
export const Events = {
  OrderCreated: 'order.created',
  PaymentApproved: 'payment.approved',
  PaymentRejected: 'payment.rejected',
} as const;

export type EventName = (typeof Events)[keyof typeof Events];

export interface OrderLine {
  productId: number;
  quantity: number;
}

export interface OrderCreatedEvent {
  orderId: string;
  customerId: string;
  totalCents: number;
  items: OrderLine[];
  occurredAt: string;
}

export interface PaymentApprovedEvent {
  orderId: string;
  paymentId: string;
  amountCents: number;
  occurredAt: string;
}

export interface PaymentRejectedEvent {
  orderId: string;
  paymentId: string;
  reason: string;
  occurredAt: string;
}

export interface EventPayloads {
  'order.created': OrderCreatedEvent;
  'payment.approved': PaymentApprovedEvent;
  'payment.rejected': PaymentRejectedEvent;
}
