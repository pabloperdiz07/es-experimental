import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Page, PageQueryDto, PriceQueryDto, PriceQuote, ProductView } from '@app/contracts';
import { CatalogService } from './catalog.service';

@Controller('products')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get()
  list(@Query() query: PageQueryDto): Promise<Page<ProductView>> {
    return this.catalog.list(query.page, query.size);
  }

  @Get(':id')
  async get(@Param('id', ParseIntPipe) id: number): Promise<ProductView> {
    const product = await this.catalog.get(id);
    if (!product) throw new NotFoundException(`Produto ${id} não encontrado`);
    return product;
  }
}

/** Rotas internas: não são expostas pelo gateway; nos microsserviços são chamadas pelo serviço de Pedidos. */
@Controller('internal/catalog')
export class CatalogInternalController {
  constructor(private readonly catalog: CatalogService) {}

  @Post('prices')
  @HttpCode(200)
  prices(@Body() dto: PriceQueryDto): Promise<PriceQuote[]> {
    return this.catalog.getPrices(dto.productIds);
  }
}
