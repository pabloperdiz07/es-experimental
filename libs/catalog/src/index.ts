// API pública do módulo. Outros módulos não podem importar daqui (regra no dependency-cruiser);
// só as aplicações (composição) podem.
export * from './catalog.module';
export * from './catalog.service';
