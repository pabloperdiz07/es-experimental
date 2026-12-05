import { Module } from '@nestjs/common';
import { InventoryModule } from '@app/inventory';
import { RabbitMqMessagingModule } from '@app/messaging/rabbitmq';
import { bootstrapHttp, DatabaseModule, env, envInt } from '@app/shared';

@Module({
  imports: [
    DatabaseModule.forRoot(),
    RabbitMqMessagingModule.forRoot({
      url: env('RABBITMQ_URL'),
      serviceName: 'inventory',
      prefetch: envInt('RABBITMQ_PREFETCH', 32),
    }),
    InventoryModule,
  ],
})
export class InventoryServiceModule {}

bootstrapHttp(InventoryServiceModule, 'inventory-service').catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
