/**
 * Regras de fronteira entre módulos. São elas que fazem do monólito um monólito *modular*:
 * nenhum módulo de domínio enxerga outro; a ligação acontece só na composição (apps/), por portas e eventos.
 */
const DOMAIN = '(catalog|inventory|orders|payments|notifications)';

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'dominio-nao-importa-dominio',
      comment: 'Um módulo de domínio não pode depender de outro; use portas (contracts) ou eventos (messaging).',
      severity: 'error',
      from: { path: `^libs/${DOMAIN}/` },
      to: { path: `^libs/${DOMAIN}/`, pathNot: '^libs/$1/' },
    },
    {
      name: 'dominio-so-usa-libs-de-base',
      comment: 'Módulos de domínio só podem usar contracts, o núcleo de messaging e shared (além de pacotes npm).',
      severity: 'error',
      from: { path: `^libs/${DOMAIN}/` },
      to: { path: '^libs/', pathNot: [`^libs/$1/`, '^libs/contracts/', '^libs/shared/', '^libs/messaging/src/[^/]+\\.ts$'] },
    },
    {
      name: 'libs-de-base-nao-conhecem-dominio',
      severity: 'error',
      from: { path: '^libs/(contracts|messaging|shared)/' },
      to: { path: `^libs/${DOMAIN}/` },
    },
    {
      name: 'apps-usam-so-a-api-publica',
      comment: 'Aplicações importam só o index.ts de cada lib (a API pública), nunca arquivos internos.',
      severity: 'error',
      from: { path: '^apps/' },
      to: {
        path: '^libs/',
        pathNot: ['^libs/[^/]+/src/index\\.ts$', '^libs/messaging/src/(inprocess|rabbitmq)/index\\.ts$'],
      },
    },
    {
      name: 'microsservico-usa-so-o-proprio-dominio',
      severity: 'error',
      from: { path: `^apps/microservices/${DOMAIN}-service/` },
      to: { path: `^libs/${DOMAIN}/`, pathNot: '^libs/$1/' },
    },
    {
      name: 'apps-nao-importam-apps',
      comment: 'Cada aplicação (apps/monolith ou apps/microservices/<serviço>) só importa o próprio código e as libs.',
      severity: 'error',
      from: { path: '^apps/(microservices/[^/]+|[^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'sem-ciclos',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '\\.spec\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: { exportsFields: ['exports'], conditionNames: ['import', 'require', 'node', 'default'] },
  },
};
