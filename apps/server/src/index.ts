// SPDX-License-Identifier: AGPL-3.0-or-later

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createDb, migrate } from './db.ts';

/** Migrations sit next to the code: apps/server/migrations, or beside the bundle in the image. */
const MIGRATIONS = process.env.MIGRATIONS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const db = createDb(config.DATABASE_URL);
  const app = buildApp({ config, db });
  await migrate(db, MIGRATIONS, (m) => app.log.info(m));
  await app.listen({ host: config.HOST, port: config.PORT });

  let closing = false;
  const stop = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal}: shutting down`);
    await app.close();
    await db.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
