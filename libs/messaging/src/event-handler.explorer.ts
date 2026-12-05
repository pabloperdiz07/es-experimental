import { Injectable } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import { EventName } from '@app/contracts';
import { HANDLES_EVENT } from './handles-event.decorator';

export interface RegisteredHandler {
  event: EventName;
  /** Identificador estável do consumidor: Classe.metodo */
  consumer: string;
  handle: (payload: unknown) => Promise<void>;
}

/** Encontra todos os métodos anotados com @HandlesEvent nos providers da aplicação. */
@Injectable()
export class EventHandlerExplorer {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  explore(): RegisteredHandler[] {
    const handlers: RegisteredHandler[] = [];
    for (const wrapper of this.discovery.getProviders()) {
      const instance = wrapper.instance as Record<string, unknown> | undefined;
      if (!instance || typeof instance !== 'object' || !wrapper.isDependencyTreeStatic()) continue;
      const prototype = Object.getPrototypeOf(instance) as object;
      for (const method of this.scanner.getAllMethodNames(prototype)) {
        const fn = instance[method];
        if (typeof fn !== 'function') continue;
        const event = this.reflector.get<EventName | undefined>(HANDLES_EVENT, fn as () => unknown);
        if (!event) continue;
        handlers.push({
          event,
          consumer: `${instance.constructor.name}.${method}`,
          handle: async (payload) => {
            await (fn as (p: unknown) => unknown).call(instance, payload);
          },
        });
      }
    }
    return handlers;
  }
}
