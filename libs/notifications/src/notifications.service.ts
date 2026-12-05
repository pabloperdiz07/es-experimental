import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventName, NotificationView } from '@app/contracts';
import { Notification } from './notification.entity';

/** Simula o envio de notificações ao cliente gravando um registro por (pedido, evento). */
@Injectable()
export class NotificationsService {
  constructor(@InjectRepository(Notification) private readonly notifications: Repository<Notification>) {}

  async record(orderId: string, event: EventName): Promise<void> {
    // ON CONFLICT DO NOTHING: reentregas do mesmo evento não duplicam a notificação.
    await this.notifications.createQueryBuilder().insert().values({ orderId, event }).orIgnore().execute();
  }

  async listByOrder(orderId: string): Promise<NotificationView[]> {
    const rows = await this.notifications.find({ where: { orderId }, order: { id: 'ASC' } });
    return rows.map((n) => ({ orderId: n.orderId, event: n.event, createdAt: n.createdAt.toISOString() }));
  }
}
