import { Module } from '@nestjs/common';
import { RabbitMqMessagingModule } from '@app/messaging/rabbitmq';
import { PaymentsModule } from '@app/payments';
import { bootstrapHttp, DatabaseModule, env, envInt } from '@app/shared';

@Module({
  imports: [
    DatabaseModule.forRoot(),
    RabbitMqMessagingModule.forRoot({
      url: env('RABBITMQ_URL'),
      serviceName: 'payments',
      prefetch: envInt('RABBITMQ_PREFETCH', 32),
    }),
    PaymentsModule,
  ],
})
export class PaymentsServiceModule {}

bootstrapHttp(PaymentsServiceModule, 'payments-service').catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
