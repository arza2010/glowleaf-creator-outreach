import type { RedisLike } from "@/ports/redis";

/** Just enough Redis for RedisStore: strings with TTL and NX, lists, sets, incrby, and the lock-release script. */
export class FakeRedis implements RedisLike {
  data = new Map<string, unknown>();
  expiry = new Map<string, number>();
  now = () => Date.now();

  private alive(key: string): boolean {
    const exp = this.expiry.get(key);
    if (exp !== undefined && exp <= this.now()) {
      this.data.delete(key);
      this.expiry.delete(key);
    }
    return this.data.has(key);
  }
  async get(key: string) {
    return this.alive(key) ? this.data.get(key) : null;
  }
  async set(key: string, value: string, opts?: { ex?: number; px?: number; nx?: boolean }) {
    if (opts?.nx && this.alive(key)) return null;
    this.data.set(key, value);
    if (opts?.ex) this.expiry.set(key, this.now() + opts.ex * 1000);
    else if (opts?.px) this.expiry.set(key, this.now() + opts.px);
    else this.expiry.delete(key);
    return "OK";
  }
  async del(...keys: string[]) {
    keys.forEach((k) => this.data.delete(k));
    return keys.length;
  }
  private list(key: string): string[] {
    this.alive(key);
    return (this.data.get(key) as string[] | undefined) ?? [];
  }
  async lpush(key: string, ...values: string[]) {
    const l = this.list(key);
    for (const v of values) l.unshift(v);
    this.data.set(key, l);
    return l.length;
  }
  async ltrim(key: string, start: number, stop: number) {
    this.data.set(key, this.list(key).slice(start, stop + 1));
    return "OK";
  }
  async lrange(key: string, start: number, stop: number) {
    return this.list(key).slice(start, stop + 1);
  }
  private setOf(key: string): Set<string> {
    this.alive(key);
    return (this.data.get(key) as Set<string> | undefined) ?? new Set();
  }
  async sadd(key: string, ...members: string[]) {
    const s = this.setOf(key);
    members.forEach((m) => s.add(m));
    this.data.set(key, s);
    return members.length;
  }
  async srem(key: string, ...members: string[]) {
    const s = this.setOf(key);
    members.forEach((m) => s.delete(m));
    this.data.set(key, s);
    return members.length;
  }
  async smembers(key: string) {
    return [...this.setOf(key)];
  }
  async mget(...keys: string[]) {
    return Promise.all(keys.map((k) => this.get(k)));
  }
  async expire(key: string, seconds: number) {
    if (this.alive(key)) this.expiry.set(key, this.now() + seconds * 1000);
    return 1;
  }
  async incrby(key: string, by: number) {
    const n = Number(await this.get(key)) || 0;
    this.data.set(key, String(n + by));
    return n + by;
  }
  async eval(script: string, keys: string[], args: string[]) {
    if (script.includes('redis.call("get"')) {
      if ((await this.get(keys[0])) === args[0]) {
        this.data.delete(keys[0]);
        return 1;
      }
      return 0;
    }
    throw new Error("FakeRedis: unsupported script");
  }
}
