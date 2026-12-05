import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InventoryController, InventoryInternalController } from './inventory.controller';
import { Reservation, StockItem } from './inventory.entities';
import { InventoryEventHandlers } from './inventory.handlers';
import { InventoryService } from './inventory.service';

@Module({
  imports: [TypeOrmModule.forFeature([StockItem, Reservation])],
  controllers: [InventoryController, InventoryInternalController],
  providers: [InventoryService, InventoryEventHandlers],
  exports: [InventoryService],
})
export class InventoryModule {}
