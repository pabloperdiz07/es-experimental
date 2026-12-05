import cluster from 'node:cluster';
import { bootstrapHttp, envInt } from '@app/shared';
import { MonolithModule } from './monolith.module';

/**
 * O Node executa JavaScript numa thread só. Para que o monólito use o mesmo orçamento de CPU que os
 * microsserviços (que somam várias CPUs em vários processos), ele roda WORKERS processos com node:cluster,
 * dividindo a mesma porta.
 */
const workers = envInt('WORKERS', 1);

if (workers > 1 && cluster.isPrimary) {
  let shuttingDown = false;
  for (let i = 0; i < workers; i++) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    console.error(`worker ${worker.process.pid} terminou (code=${code}, signal=${signal}); iniciando outro`);
    cluster.fork();
  });

  const stop = () => {
    shuttingDown = true;
    for (const worker of Object.values(cluster.workers ?? {})) worker?.kill('SIGTERM');
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} else {
  bootstrapHttp(MonolithModule, 'monolith').catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
}
