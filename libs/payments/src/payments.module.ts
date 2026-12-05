import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { envInt, env } from '@app/shared';
import { Payment } from './payment.entity';
import { PAYMENT_POLICY, PaymentPolicy } from './payments.domain';
import { PaymentsEventHandlers } from './payments.handlers';
import { PaymentsService } from './payments.service';

@Module({
  imports: [TypeOrmModule.forFeature([Payment])],
  providers: [
    PaymentsService,
    PaymentsEventHandlers,
    {
      provide: PAYMENT_POLICY,
      useFactory: (): PaymentPolicy => ({
        limitCents: envInt('PAYMENT_LIMIT_CENTS', 1_000_000),
        blockedCustomerPrefix: env('PAYMENT_BLOCKED_PREFIX', 'blocked-'),
        delayMs: envInt('PAYMENT_DELAY_MS', 0),
      }),
    },
  ],
})
export class PaymentsModule {}
