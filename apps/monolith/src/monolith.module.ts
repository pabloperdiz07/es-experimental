import { Module } from '@nestjs/common';
import { CatalogModule } from '@app/catalog';
import { InventoryModule } from '@app/inventory';
import { InProcessMessagingModule } from '@app/messaging/inprocess';
import { NotificationsModule } from '@app/notifications';
import { OrdersModule } from '@app/orders';
import { PaymentsModule } from '@app/payments';
import { DatabaseModule } from '@app/shared';
import { LocalPortsModule } from './adapters/local-ports.module';

/** Monólito modular: os cinco módulos num processo, eventos em memória, um banco com um schema por módulo. */
@Module({
  imports: [
    DatabaseModule.forRoot(),
    InProcessMessagingModule.forRoot(),
    CatalogModule,
    InventoryModule,
    OrdersModule.register({ ports: LocalPortsModule }),
    PaymentsModule,
    NotificationsModule,
  ],
})
export class MonolithModule {}
