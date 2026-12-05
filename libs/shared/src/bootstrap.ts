import { LogLevel, Type, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Server } from 'node:http';
import { env, envInt } from './env';

const LOG_LEVELS: Record<string, LogLevel[]> = {
  error: ['error'],
  warn: ['error', 'warn'],
  log: ['error', 'warn', 'log'],
  debug: ['error', 'warn', 'log', 'debug', 'verbose'],
};

/**
 * Inicialização HTTP comum a todas as aplicações (monólito e serviços), para que a pilha
 * de requisição seja idêntica nas duas arquiteturas.
 */
export async function bootstrapHttp(rootModule: Type<unknown>, appName: string): Promise<void> {
  const app = await NestFactory.create(rootModule, { logger: LOG_LEVELS[env('LOG_LEVEL', 'log')] ?? LOG_LEVELS.log });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.enableShutdownHooks();
  await app.listen(envInt('PORT', 3000), '0.0.0.0');

  // Keep-alive acima do tempo do NGINX/undici evita que o servidor feche uma conexão que o cliente vai reutilizar (502 esporádicos).
  const server = app.getHttpServer() as Server;
  server.keepAliveTimeout = 75_000;
  server.headersTimeout = 76_000;

  // Linha estruturada lida pelo runner do experimento (tempo de boot da aplicação).
  console.log(
    JSON.stringify({ event: 'ready', app: appName, pid: process.pid, uptimeMs: Math.round(process.uptime() * 1000) }),
  );
}
