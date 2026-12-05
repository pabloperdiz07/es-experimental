import { Module } from '@nestjs/common';
import { RabbitMqMessagingModule } from '@app/messaging/rabbitmq';
import { OrdersModule } from '@app/orders';
import { bootstrapHttp, DatabaseModule, env, envInt } from '@app/shared';
import { HttpPortsModule } from './adapters/http-ports.module';

@Module({
  imports: [
    DatabaseModule.forRoot(),
    RabbitMqMessagingModule.forRoot({
      url: env('RABBITMQ_URL'),
      serviceName: 'orders',
      prefetch: envInt('RABBITMQ_PREFETCH', 32),
    }),
    OrdersModule.register({ ports: HttpPortsModule }),
  ],
})
export class OrdersServiceModule {}

bootstrapHttp(OrdersServiceModule, 'orders-service').catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
