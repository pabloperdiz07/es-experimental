import { DynamicModule, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { EVENT_BUS } from '../event-bus';
import { EventHandlerExplorer } from '../event-handler.explorer';
import { InProcessEventBus } from './in-process-event-bus';

@Module({})
export class InProcessMessagingModule {
  static forRoot(): DynamicModule {
    return {
      module: InProcessMessagingModule,
      global: true,
      imports: [DiscoveryModule],
      providers: [EventHandlerExplorer, InProcessEventBus, { provide: EVENT_BUS, useExisting: InProcessEventBus }],
      exports: [EVENT_BUS],
    };
  }
}
