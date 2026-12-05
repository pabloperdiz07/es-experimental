// Configuração usada só para medir complexidade ciclomática (McCabe) de cada função.
// O limite 0 faz o ESLint reportar TODAS as funções, cada uma com a sua complexidade na mensagem.
import tseslint from 'typescript-eslint';

export default [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaVersion: 'latest', sourceType: 'module' } },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: { complexity: ['warn', { max: 0 }] },
  },
];
