import { KVStore } from "../src";
(async () => {
    const kv = await KVStore.connect({
        prefix: "zk",
        redis: { host: process.env.REDIS_HOST ?? "127.0.0.1", port: 6379 },
        mysql: {
            host: process.env.MYSQL_HOST ?? "127.0.0.1",
            port: 3306,
            user: process.env.MYSQL_USER ?? "appuser",
            password: process.env.MYSQL_PASS ?? "apppass",
            database: process.env.MYSQL_DB ?? "appdb",
        },
        defaultTtlSeconds: 300, // 5min
        autoMigrate: true
    });
    await kv.set("demo:key", { hello: "world" }, { ttlSeconds: 60 });
    console.log("GET:", await kv.get("demo:key"));
    console.log("TTL:", await kv.ttl("demo:key"));
    await kv.close();
})();
