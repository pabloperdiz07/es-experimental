import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { EVENT_BUS } from '../event-bus';
import { EventHandlerExplorer } from '../event-handler.explorer';
import { RABBITMQ_OPTIONS, RabbitMqEventBus, RabbitMqOptions } from './rabbitmq-event-bus';

@Module({})
export class RabbitMqMessagingModule {
  static forRoot(options: RabbitMqOptions): DynamicModule {
    return {
      module: RabbitMqMessagingModule,
      global: true,
      imports: [DiscoveryModule],
      providers: [
        { provide: RABBITMQ_OPTIONS, useValue: options },
        EventHandlerExplorer,
        RabbitMqEventBus,
        { provide: EVENT_BUS, useExisting: RabbitMqEventBus },
      ],
      exports: [EVENT_BUS],
    };
  }
}
