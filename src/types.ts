// src/types.ts
import Redis from "ioredis";
import mysql from "mysql2/promise";

export type RedisConnOptions = {
  host: string;
  port?: number;
  db?: number;
  password?: string;
  keyPrefix?: string;
};

export type MySQLOptions = {
  host: string;
  port?: number;
  user: string;
  password: string;
  database: string;
  uri?: string;
};

export type KVStoreOptions = {
  redis: RedisConnOptions | typeof Redis | null;
  mysql: MySQLOptions | import("mysql2/promise").Pool | null;
  defaultTtlSeconds?: number;   // applies to set() when ttl not provided
  prefix?: string;
  autoMigrate?: boolean;
  touchOnGet?: boolean;         // default = false (strict TTL; get() does NOT extend)
  serialize?: (v: any) => string;
  deserialize?: (raw: string) => any;
};

export type GetOptions = {
  refreshTtl?: boolean;         // if true, extends BOTH Redis TTL and MySQL expires_at
};

export type SetOptions = {
  ttlSeconds?: number | null;   // null/undefined => no TTL
  contentType?: string;
};
