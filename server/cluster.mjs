import cluster from 'node:cluster';
import os from 'node:os';
import { createApiServerAsync } from './index.mjs';

/* ============================================================================
 * Lanceur multi-cœurs (node:cluster) pour absorber 148+ tablettes et
 * plusieurs centaines de requêtes/s sans saturation mono-thread.
 * Usage : RGCS_WORKERS=4 npm run server:cluster
 * ========================================================================== */

const cpuCount = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const requested = Number(process.env.RGCS_WORKERS || 0);
const workerCount = requested > 0 ? Math.min(32, requested) : Math.max(2, Math.min(8, cpuCount));
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';

if (cluster.isPrimary) {
  console.log(`[RGCS CLUSTER] Primary PID=${process.pid} — démarrage de ${workerCount} worker(s) sur ${host}:${port}`);
  let shuttingDown = false;

  for (let i = 0; i < workerCount; i += 1) {
    cluster.fork();
  }

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    console.warn(`[RGCS CLUSTER] Worker PID=${worker.process.pid} arrêté (code=${code}, signal=${signal}) — relance…`);
    setTimeout(() => {
      if (!shuttingDown) cluster.fork();
    }, 500);
  });

  const shutdown = (sig) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[RGCS CLUSTER] Signal ${sig} reçu — arrêt gracieux des workers…`);
    for (const w of Object.values(cluster.workers || {})) {
      w?.send?.({ type: 'SHUTDOWN' });
      w?.disconnect?.();
    }
    setTimeout(() => process.exit(0), 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
} else {
  const { server, closeAll, db } = await createApiServerAsync();
  server.listen(port, host, () => {
    console.log(`[RGCS WORKER ${process.pid}] Listening on http://${host}:${port} (db=${db.engine})`);
  });
  const stop = async () => {
    await closeAll().catch(() => {});
    process.exit(0);
  };
  process.on('message', (msg) => {
    if (msg?.type === 'SHUTDOWN') void stop();
  });
  process.on('SIGTERM', () => void stop());
  process.on('SIGINT', () => void stop());
}
