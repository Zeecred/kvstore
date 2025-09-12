import { KVStore } from "../src";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let redis_host = process.env.REDIS_HOST ?? "127.0.0.1";
let redis_port = process.env.REDIS_PORT ?? 6379;
let redis_pass = process.env.REDIS_PASS ?? "redispass";

let mysql_host = process.env.MYSQL_HOST ?? "127.0.0.1";
let mysql_port = process.env.MYSQL_PORT ?? 3306;
let mysql_user = process.env.MYSQL_USER ?? "appuser";
let mysql_pass = process.env.MYSQL_PASS ?? "apppass";
let mysql_db = process.env.MYSQL_DB ?? "appdb";

console.log("Connecting to redis:", redis_host, ":", redis_port);
console.log("Connecting to mysql:", mysql_host, ":", mysql_port);

(async () => {
  const kv = await KVStore.connect({
    prefix: "zk",
    redis: {
      host: redis_host,
      port: redis_port,
      password: redis_pass
    },
    mysql: {
      host: mysql_host,
      port: mysql_port,
      user: mysql_user,
      password: mysql_pass,
      database: mysql_db,
    },
    defaultTtlSeconds: 17, // 17sec just to set something to distinguish from default value
    autoMigrate: true
  });

  const key = "ttl:demo";
  await kv.set(key, { hello: "world" }, { ttlSeconds: 2 });
  console.log("v0:", await kv.get(key));    // -> { hello: 'world' }

  await wait(2500);
  console.log("v1:", await kv.get(key));    // -> null (expired in both Redis and MySQL)

  // Optional: demonstrate refreshTtl (extending BOTH stores)
  await kv.set(key, { ping: "pong" }, { ttlSeconds: 2 });
  await wait(1500);
  console.log("v2 before refresh:", await kv.get(key, { refreshTtl: true })); // -> { ping: 'pong' }, TTL bumped
  await wait(1500);
  console.log("v3 still alive:", await kv.get(key)); // -> { ping: 'pong' } (because we refreshed both)
  await wait(2100);
  console.log("v4 after extended TTL:", await kv.get(key)); // -> null

  await kv.close();
})();
