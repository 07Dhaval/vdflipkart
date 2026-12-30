import { mkdir, readFile, writeFile, rename, link, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const prefix = 'vd:checkout:';

export class RedisOrderStore {
  constructor(url, token, fetchImpl = fetch) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
    this.fetch = fetchImpl;
  }
  async command(args) {
    const response = await this.fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Order storage is unavailable.');
    const result = await response.json();
    if (result.error) throw new Error('Order storage is unavailable.');
    return result.result;
  }
  async get(key) {
    const value = await this.command(['GET', prefix + key]);
    return value ? JSON.parse(value) : null;
  }
  async set(key, value, { nx = false, ttl } = {}) {
    const args = ['SET', prefix + key, JSON.stringify(value)];
    if (nx) args.push('NX');
    if (ttl) args.push('EX', String(ttl));
    return (await this.command(args)) === 'OK';
  }
  async release(key, value) {
    return this.command(['EVAL', "if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end", '1', prefix + key, JSON.stringify(value)]);
  }
  async limit(key, maximum, seconds) {
    const count = await this.command(['EVAL', "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n", '1', prefix + 'rate:' + key, String(seconds)]);
    return count <= maximum;
  }
}

// Development only. Production must use durable, shared storage.
export class FileOrderStore {
  constructor(directory = path.resolve('.data/orders')) {
    this.directory = directory;
    this.rates = new Map();
  }
  file(key) { return path.join(this.directory, encodeURIComponent(key) + '.json'); }
  async get(key) {
    try {
      const entry = JSON.parse(await readFile(this.file(key), 'utf8'));
      if (entry.expires && entry.expires < Date.now()) return null;
      return entry.value;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  async set(key, value, { nx = false, ttl } = {}) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const target = this.file(key);
    const entry = JSON.stringify({ value, expires: ttl ? Date.now() + ttl * 1000 : null });
    if (nx) {
      // Expiring locks may be recreated after their lease has elapsed.
      try {
        const previous = JSON.parse(await readFile(target, 'utf8'));
        if (previous.expires && previous.expires < Date.now()) await unlink(target);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      // Publish a complete file atomically; another request must never observe
      // half-written JSON during an exclusive claim.
      const temporary = target + '.' + randomUUID() + '.tmp';
      await writeFile(temporary, entry, { mode: 0o600 });
      try {
        await link(temporary, target);
        return true;
      } catch (error) { if (error.code === 'EEXIST') return false; throw error; }
      finally { await unlink(temporary); }
    }
    const temporary = target + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, entry, { mode: 0o600 });
    await rename(temporary, target);
    return true;
  }
  async release(key, value) {
    if ((await this.get(key)) === value) {
      try { await unlink(this.file(key)); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  async limit(key, maximum, seconds) {
    const now = Date.now();
    const entry = this.rates.get(key);
    if (!entry || entry.until < now) {
      if (this.rates.size > 2048) for (const [name, item] of this.rates) if (item.until < now) this.rates.delete(name);
      if (this.rates.size > 4096) this.rates.delete(this.rates.keys().next().value);
      this.rates.set(key, { count: 1, until: now + seconds * 1000 });
      return true;
    }
    entry.count++;
    return entry.count <= maximum;
  }
}

export function makeOrderStore(env, fetchImpl = fetch) {
  // Keep each provider URL paired with its own token. Vercel Marketplace uses
  // KV_REST_API_*; a complete explicit Upstash pair takes precedence.
  const credentials = env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN
    ? { url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }
    : env.KV_REST_API_URL && env.KV_REST_API_TOKEN
      ? { url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN }
      : null;
  if (credentials) {
    const url = new URL(credentials.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use a secure Redis REST URL.');
    return new RedisOrderStore(credentials.url, credentials.token, fetchImpl);
  }
  if (env.VERCEL || env.NODE_ENV === 'production' || env.CASHFREE_ENV === 'production') return null;
  return new FileOrderStore();
}
