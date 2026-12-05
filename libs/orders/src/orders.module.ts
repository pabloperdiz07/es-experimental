import { DynamicModule, Module, Type } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OrdersController } from './orders.controller';
import { Order, OrderItem } from './orders.entities';
import { OrdersEventHandlers } from './orders.handlers';
import { OrdersService } from './orders.service';

export interface OrdersModuleOptions {
  /**
   * Módulo que exporta CATALOG_PORT e INVENTORY_PORT. É aqui que as arquiteturas divergem:
   * adaptadores locais no monólito, adaptadores HTTP no serviço de Pedidos.
   */
  ports: Type<unknown> | DynamicModule;
}

@Module({})
export class OrdersModule {
  static register(options: OrdersModuleOptions): DynamicModule {
    return {
      module: OrdersModule,
      imports: [TypeOrmModule.forFeature([Order, OrderItem]), options.ports],
      controllers: [OrdersController],
      providers: [OrdersService, OrdersEventHandlers],
      exports: [OrdersService],
    };
  }
}
