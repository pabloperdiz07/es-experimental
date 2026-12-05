import { Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post } from '@nestjs/common';
import { ReservationResult, ReserveStockDto, StockView } from '@app/contracts';
import { InventoryService } from './inventory.service';

@Controller('inventory')
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get(':productId')
  async get(@Param('productId', ParseIntPipe) productId: number): Promise<StockView> {
    const stock = await this.inventory.getStock(productId);
    if (!stock) throw new NotFoundException(`Sem estoque cadastrado para o produto ${productId}`);
    return stock;
  }
}

/** Rota interna: nos microsserviços é chamada pelo serviço de Pedidos. 409 carrega o motivo da recusa. */
@Controller('internal/inventory')
export class InventoryInternalController {
  constructor(private readonly inventory: InventoryService) {}

  @Post('reservations')
  @HttpCode(200)
  async reserve(@Body() dto: ReserveStockDto): Promise<ReservationResult> {
    const result = await this.inventory.reserve(dto);
    if (!result.ok) throw new ConflictException(result);
    return result;
  }
}
