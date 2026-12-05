import { Controller, Get, Query } from '@nestjs/common';
import { NotificationView, OrderIdQueryDto } from '@app/contracts';
import { NotificationsService } from './notifications.service';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(@Query() query: OrderIdQueryDto): Promise<NotificationView[]> {
    return this.notifications.listByOrder(query.orderId);
  }
}
