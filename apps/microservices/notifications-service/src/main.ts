import { Module } from '@nestjs/common';
import { RabbitMqMessagingModule } from '@app/messaging/rabbitmq';
import { NotificationsModule } from '@app/notifications';
import { bootstrapHttp, DatabaseModule, env, envInt } from '@app/shared';

@Module({
  imports: [
    DatabaseModule.forRoot(),
    RabbitMqMessagingModule.forRoot({
      url: env('RABBITMQ_URL'),
      serviceName: 'notifications',
      prefetch: envInt('RABBITMQ_PREFETCH', 32),
    }),
    NotificationsModule,
  ],
})
export class NotificationsServiceModule {}

bootstrapHttp(NotificationsServiceModule, 'notifications-service').catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
