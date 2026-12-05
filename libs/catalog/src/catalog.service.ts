import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { Page, PriceQuote, ProductView } from '@app/contracts';
import { Product } from './product.entity';

/** API pública do módulo de Catálogo (também usada pelo adaptador local do monólito). */
@Injectable()
export class CatalogService {
  constructor(@InjectRepository(Product) private readonly products: Repository<Product>) {}

  async list(page: number, size: number): Promise<Page<ProductView>> {
    const [rows, total] = await this.products.findAndCount({
      order: { id: 'ASC' },
      skip: (page - 1) * size,
      take: size,
    });
    return { items: rows.map(toView), page, size, total };
  }

  async get(id: number): Promise<ProductView | null> {
    const product = await this.products.findOneBy({ id });
    return product ? toView(product) : null;
  }

  async getPrices(productIds: number[]): Promise<PriceQuote[]> {
    const rows = await this.products.find({
      where: { id: In([...new Set(productIds)]) },
      select: { id: true, name: true, priceCents: true },
    });
    return rows.map((p) => ({ productId: p.id, name: p.name, priceCents: p.priceCents }));
  }
}

function toView(p: Product): ProductView {
  return { id: p.id, sku: p.sku, name: p.name, description: p.description, priceCents: p.priceCents };
}
