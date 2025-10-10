// src/kvstore.ts
// import Redis, { type RedisOptions } from 'ioredis';
const Redis = require("ioredis");
import mysql from "mysql2/promise";
import { createPool }  from "mysql2/promise";
import type { RedisConnOptions, MySQLOptions, KVStoreOptions, GetOptions, SetOptions } from "./types.js";

const isConnErr = (e: unknown) => {
  const msg = (e as any)?.message ?? "";
  const code = (e as any)?.code ?? "";
  return /Connection is closed|ECONNRESET|ETIMEDOUT|EPIPE|READONLY|ECONNREFUSED/i.test(msg + " " + code);
};

const now = () => new Date();
const toSeconds = (ms: number) => Math.max(0, Math.floor(ms / 1000));

export class KVStore {
  private redis: typeof Redis;
  private pool: mysql.Pool;
  private opts: KVStoreOptions;

  // independent states
  private redisEnded = false;
  private mysqlEnded = false;

  // overall lifecycle (stop all ops)
  private storeClosed = false;

  private constructor(r: typeof Redis, p: mysql.Pool, opts: KVStoreOptions) {
    this.redis = r;
    this.pool = p;
    this.opts = {
      defaultTtlSeconds: 0,
      touchOnGet: false,           // STRICT TTL by default
      serialize: JSON.stringify,
      deserialize: JSON.parse,
      ...opts,
    };
  }

  /** Build Redis with consistent reconnect behavior. */
  private static createRedis(optsOrRedis: KVStoreOptions | typeof Redis | null): typeof Redis {
    if (optsOrRedis instanceof Redis) {
      return optsOrRedis;
    }
    const opts = optsOrRedis as KVStoreOptions;
    if (null!==opts.redis) {
      const r = new Redis({
        host: (opts.redis as RedisConnOptions).host,
        port: (opts.redis as RedisConnOptions).port ?? 6379,
        db: (opts.redis as RedisConnOptions).db ?? 0,
        password: (opts.redis as RedisConnOptions).password,
        keyPrefix: (opts.redis as RedisConnOptions).keyPrefix ?? (opts.prefix ? `${opts.prefix}:` : ""),
        lazyConnect: false,
        enableReadyCheck: true,
        maxRetriesPerRequest: null,
        retryStrategy: (attempt: number) => Math.min(200 * attempt, 3000),
        reconnectOnError: (err: Error) => /READONLY|ETIMEDOUT|ECONNRESET|EPIPE/i.test(err.message),
      });
      r.on("end", () => { /* mark ended; allow transparent recreate */ });
      r.on("close", () => { /* noop */ });
      r.on("error", () => { /* avoid unhandled */ });
      return r;      
    } else {
      throw new Error("opts.redis is required");
    }
  }

  /** Build MySQL pool. */
  private static createMySQL(optsOrPool: KVStoreOptions | import("mysql2/promise").Pool | null) {
    if ((optsOrPool as any).query) {
      // Looks like a Pool
      return optsOrPool as import("mysql2/promise").Pool;
    }

    const opts = optsOrPool as KVStoreOptions;
    if (null !== opts.mysql) {
      return createPool({
        host: (opts.mysql as MySQLOptions).host,
        port: (opts.mysql as MySQLOptions).port ?? 3306,
        user: (opts.mysql as MySQLOptions).user,
        password: (opts.mysql as MySQLOptions).password,
        database: (opts.mysql as MySQLOptions).database,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
      });      
    } else {
      throw new Error("opts.mysql is required");
    }
  }

  static async connect(opts: KVStoreOptions): Promise<KVStore> {

    var redis: any, pool: any;
    if (opts.redis instanceof Redis) {
      redis = opts.redis;
    } else {
      redis = KVStore.createRedis(opts);
    }

    if ((opts.mysql as any).query) {
      pool = opts.mysql;
    } else {
      pool = KVStore.createMySQL(opts);
    }

    const kv = new KVStore(redis, pool, opts);

    await redis.ping();
    const c = await pool.getConnection(); c.release();

    return kv;
  }

  // ---------------- Connectivity helpers (independent) ----------------

  private async recreateRedis() {
    try { this.redis.disconnect(false); } catch { }
    this.redisEnded = false;
    this.redis = KVStore.createRedis(this.opts);
    await this.redis.ping();
  }

  private async recreatePool() {
    try { await this.pool.end(); } catch { }
    this.mysqlEnded = false;
    this.pool = KVStore.createMySQL(this.opts);
    const c = await this.pool.getConnection(); c.release();
  }

  /** Run Redis op with at-most-once reconnect. */
  private async withRedis<T>(op: (r: typeof Redis) => Promise<T>): Promise<T> {
    if (this.storeClosed) throw new Error("KVStore is closed");
    try {
      return await op(this.redis);
    } catch (e) {
      if (isConnErr(e)) {
        this.redisEnded = true;
        await this.recreateRedis();
        return await op(this.redis);
      }
      throw e;
    }
  }

  /** Run MySQL op with at-most-once recreate. */
  private async withMysql<T>(op: (p: mysql.Pool) => Promise<T>): Promise<T> {
    if (this.storeClosed) throw new Error("KVStore is closed");
    try {
      return await op(this.pool);
    } catch (e) {
      if (isConnErr(e)) {
        this.mysqlEnded = true;
        await this.recreatePool();
        return await op(this.pool);
      }
      throw e;
    }
  }

  /** Proactive check when you need (does NOT unify states). */
  public async ensureConnected(): Promise<void> {
    if (this.storeClosed) throw new Error("KVStore is closed");
    // Redis
    try { await this.redis.ping(); }
    catch { await this.recreateRedis(); }
    // MySQL
    try { const c = await this.pool.getConnection(); c.release(); }
    catch { await this.recreatePool(); }
  }

  // ---------------- TTL / KV API ----------------

  private namespacedKey(key: string) {
    return this.opts.prefix ? `${this.opts.prefix}:${key}` : key;
  }

  /** Updates MySQL expires_at and ttl_seconds in sync with Redis refresh. */
  private async bumpMySqlExpiry(k: string, ttl: number) {
    await this.withMysql(async (p) => {
      await p.query(
        `UPDATE kv_items
           SET ttl_seconds = ?, expires_at = NOW() + INTERVAL ? SECOND
         WHERE k = ?`,
        [ttl, ttl, k]
      );
    });
  }

  async get<T = unknown>(key: string, options?: GetOptions): Promise<T | null> {
    const k = this.namespacedKey(key);

    // 1) Try Redis first
    const cached = await this.withRedis((r) => r.get(k));
    if (cached !== null) {
      const v = (this.opts.deserialize as any)(cached) as T;

      // STRICT TTL by default: do NOT auto-extend here.
      if (options?.refreshTtl) {
        const ttl = this.opts.defaultTtlSeconds ?? 0;
        if (ttl > 0) {
          await Promise.all([
            this.withRedis((r) => r.expire(k, ttl)),
            this.bumpMySqlExpiry(k, ttl),       // keep MySQL mirror in sync
          ]);
        }
      }
      return v;
    }

    // 2) Cache miss → fallback to MySQL with strict TTL filtering
    const row = await this.withMysql(async (p) => {
      const [rows] = await p.query<mysql.RowDataPacket[]>(
        `SELECT v, ttl_seconds, expires_at
           FROM kv_items
          WHERE k = ?
            AND (expires_at IS NULL OR expires_at > NOW())
          LIMIT 1`,
        [k]
      );
      return rows[0] as any;
    });

    if (!row) return null;       // STRICT: expired rows do not return

    const value: T = row.v;
    const ttlSeconds: number | null = row.ttl_seconds ?? null;
    const expiresAt: Date | null = row.expires_at ? new Date(row.expires_at) : null;

    // Repopulate Redis honoring remaining TTL (if any)
    if (ttlSeconds && expiresAt) {
      const remaining = toSeconds(expiresAt.getTime() - now().getTime());
      if (remaining > 0) {
        await this.withRedis((r) => r.set(k, (this.opts.serialize as any)(value), "EX", remaining));
      } else {
        // already expired by the time we checked → treat as null
        return null;
      }
    } else {
      // no TTL in DB → permanent cache
      await this.withRedis((r) => r.set(k, (this.opts.serialize as any)(value)));
    }
    return value;
  }

  async set<T = unknown>(key: string, value: T, opts?: SetOptions): Promise<void> {
    const k = this.namespacedKey(key);
    const ttl = opts?.ttlSeconds ?? this.opts.defaultTtlSeconds ?? 0;
    const expiresSQL = ttl && ttl > 0 ? `NOW() + INTERVAL ${Math.floor(ttl)} SECOND` : `NULL`;

    // 1) Persist (write-through)
    await this.withMysql(async (p) => {
      await p.query(
        `INSERT INTO kv_items (k, v, ver, content_type, ttl_seconds, expires_at)
         VALUES (?, CAST(? AS JSON), 0, ?, ?, ${expiresSQL})
         ON DUPLICATE KEY UPDATE
           v = VALUES(v),
           ver = ver + 1,
           content_type = VALUES(content_type),
           ttl_seconds = VALUES(ttl_seconds),
           expires_at = ${expiresSQL}`,
        [k, (this.opts.serialize as any)(value), opts?.contentType ?? "json", ttl || null]
      );
    });

    // 2) Cache
    if (ttl && ttl > 0) {
      await this.withRedis((r) => r.set(k, (this.opts.serialize as any)(value), "EX", Math.floor(ttl)));
    } else {
      await this.withRedis((r) => r.set(k, (this.opts.serialize as any)(value)));
    }
  }

  async del(key: string): Promise<void> {
    const k = this.namespacedKey(key);
    await Promise.all([
      this.withRedis((r) => r.del(k)),
      this.withMysql((p) => p.query(`DELETE FROM kv_items WHERE k = ?`, [k])),
    ]);
  }

  async ttl(key: string): Promise<number | null> {
    const k = this.namespacedKey(key);
    const t: number = await this.withRedis((r) => r.ttl(k));
    if (t >= 0) return t;

    const row = await this.withMysql(async (p) => {
      const [rows] = await p.query<mysql.RowDataPacket[]>(
        `SELECT expires_at FROM kv_items WHERE k = ? LIMIT 1`,
        [k]
      );
      return rows[0] as any;
    });
    if (!row?.expires_at) return null;

    const remaining = toSeconds(new Date(row.expires_at).getTime() - now().getTime());
    return remaining > 0 ? remaining : 0;
  }

  // ---------------- External visibility for each backend ----------------
  public async isRedisConnected(): Promise<boolean> {
    try { await this.redis.ping(); return true; } catch { return false; }
  }
  public async isMySqlConnected(): Promise<boolean> {
    try { const c = await this.pool.getConnection(); c.release(); return true; } catch { return false; }
  }

  async close(): Promise<void> {
    this.storeClosed = true;
    try { await this.redis.quit(); } catch { }
    try { await this.pool.end(); } catch { }
    this.redisEnded = true;
    this.mysqlEnded = true;
  }
}
