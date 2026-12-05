import { SetMetadata } from '@nestjs/common';
import { EventName } from '@app/contracts';

export const HANDLES_EVENT = 'messaging:handles-event';

/**
 * Marca um método de provider como consumidor de um evento de domínio.
 * O mesmo decorator serve às duas arquiteturas: o barramento ativo descobre os métodos
 * marcados na inicialização e os liga ao transporte (em processo ou fila no RabbitMQ).
 */
export const HandlesEvent = (event: EventName): MethodDecorator => SetMetadata(HANDLES_EVENT, event);
