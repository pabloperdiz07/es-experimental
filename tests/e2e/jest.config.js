/**
 * Suíte de equivalência funcional: os MESMOS testes rodam contra o gateway (:8080) das duas arquiteturas.
 * Pressupõe uma pilha recém-criada (o produto 1000 começa com estoque 10).
 */
module.exports = {
  rootDir: '../..',
  roots: ['<rootDir>/tests/e2e'],
  testRegex: '.*\\.e2e\\.ts$',
  testEnvironment: 'node',
  testTimeout: 60_000,
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
};
