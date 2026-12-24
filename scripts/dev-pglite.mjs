import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 55441);

const { PGlite } = await import('@electric-sql/pglite');
const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
const pg = new PGlite({ extensions: { pg_trgm } });

for (const role of ['anon', 'authenticated', 'service_role']) {
  await pg.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$`);
}
await pg.exec('create schema if not exists extensions');

const DEMO_BEFORE = "do $$ begin if to_regproc('demo.drop_views') is not null then perform demo.drop_views(); end if; end $$";
const DEMO_AFTER = "do $$ begin if to_regproc('demo.sync') is not null then perform demo.sync(); end if; end $$";
const failed = [];
for (const f of readdirSync(join(root, 'migrations-pg')).filter((x) => x.endsWith('.sql')).sort()) {
  try { await pg.exec(`begin;\n${DEMO_BEFORE};\n${readFileSync(join(root, 'migrations-pg', f), 'utf8')}\n;${DEMO_AFTER};\ncommit;`); }
  catch (e) { await pg.exec('rollback').catch(() => {}); failed.push(`${f}: ${e.message}`); }
}
console.log(failed.length ? `migrations that did not apply on PGlite:\n  ${failed.join('\n  ')}` : 'all migrations applied');
await pg.exec('set search_path = pos, public');

const server = new PGLiteSocketServer({ db: pg, port: PORT, maxConnections: 20 });
const STICKY = new Set([0x50, 0x42, 0x44, 0x45, 0x43, 0x48]);
const queue = server.queryQueue;
queue.sticky = null;
queue.processQueue = async function () {
  if (this.processing || this.queue.length === 0) return;
  this.processing = true;
  while (this.queue.length > 0) {
    const owner = this.sticky ?? (this.db.isInTransaction() ? this.lastHandlerId : null);
    const at = owner == null ? 0 : this.queue.findIndex(q => q.handlerId === owner);
    if (at === -1) break;
    const item = this.queue.splice(at, 1)[0];
    try {
      await this.db.runExclusive(() => this.db.execProtocolRawStream(item.message, { onRawData: d => item.onData(d) }));
    } catch (e) {
      this.sticky = null;
      item.reject(e);
      continue;
    }
    this.lastHandlerId = item.handlerId;
    this.sticky = STICKY.has(item.message[0]) ? item.handlerId : null;
    item.resolve(0);
  }
  this.processing = false;
};
const clearFor = queue.clearQueueForHandler.bind(queue);
queue.clearQueueForHandler = function (id) {
  clearFor(id);
  if (this.sticky === id) { this.sticky = null; setImmediate(() => this.processQueue()); }
};
await server.start();
const url = `postgres://pos_app:local@127.0.0.1:${PORT}/postgres`;
await new Promise((resolve, reject) => {
  spawn(process.execPath, ['scripts/local-demo-setup.mjs'], { cwd: root, stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } })
    .on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`local-demo-setup exited ${code}`))));
});
try { await pg.exec(readFileSync(join(root, 'scripts', 'demo-reviews-messages.sql'), 'utf8')); console.log('reviews and messages demo loaded'); }
catch (e) { console.log(`reviews and messages demo not loaded: ${e.message}`); }
await pg.exec('set search_path = pos, public');
console.log(`ready: ${url}`);
