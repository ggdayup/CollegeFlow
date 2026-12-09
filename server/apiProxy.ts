/**
 * @intent: BFF-to-FastAPI proxy middleware with Redis-backed caching and in-memory fallback.
 * @hard-gate: Degrade gracefully to in-memory cache when Redis is unavailable; keep `FASTAPI_SERVICE_URL` configurable (default `http://localhost:38080`).
 * @hard-gate: Authenticate BFF-to-FastAPI calls via `X-Internal-Secret` from `INTERNAL_FASTAPI_SECRET` with zero hardcoded fallback secrets; return 503 when unset in production.
 */

import Redis from 'ioredis';

// Redis connection URI.
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:36379';
const FASTAPI_SERVICE_URL = process.env.FASTAPI_SERVICE_URL || 'http://localhost:38080';
const MAX_MEMORY_CACHE_ENTRIES = 1000;
const PROXY_TIMEOUT_MS = 15_000;

// Simple In-memory cache fallback in case Redis is offline or not installed
class MemoryCache {
  private cache = new Map<string, { value: string; expiry: number }>();

  async get(key: string): Promise<string | null> {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiry) {
      this.cache.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    const now = Date.now();
    if (this.cache.size >= MAX_MEMORY_CACHE_ENTRIES && !this.cache.has(key)) {
      for (const [k, v] of this.cache.entries()) {
        if (v.expiry <= now) {
          this.cache.delete(k);
        }
      }
      while (this.cache.size >= MAX_MEMORY_CACHE_ENTRIES) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey === undefined) break;
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(key, {
      value,
      expiry: now + ttlSeconds * 1000,
    });
  }
}

// Instantiate Redis with lazy connection & failure handling
let redisClient: Redis | null = null;
let useMemoryFallback = false;
const fallbackCache = new MemoryCache();

try {
  redisClient = new Redis(REDIS_URL, {
    maxRetriesPerRequest: 1,
    connectTimeout: 2000,
    lazyConnect: true,
  });

  redisClient.on('error', (err) => {
    console.warn('⚠️ Redis Connection Error. Falling back to In-Memory Cache layer.', err.message);
    useMemoryFallback = true;
  });

  redisClient.on('connect', () => {
    console.log('✅ Connected to local Redis instance successfully.');
    useMemoryFallback = false;
  });
} catch (e) {
  console.warn('⚠️ Failed to initialize Redis. Using In-Memory Cache fallback.', e);
  useMemoryFallback = true;
}

// ----------------------------------------------------
// Caching Helpers
// ----------------------------------------------------
export async function getCachedData(key: string): Promise<string | null> {
  if (useMemoryFallback || !redisClient) {
    return fallbackCache.get(key);
  }
  try {
    return await redisClient.get(key);
  } catch (err) {
    console.error('Redis get error:', err);
    return fallbackCache.get(key);
  }
}

export async function setCachedData(key: string, value: string, ttlSeconds = 300): Promise<void> {
  if (useMemoryFallback || !redisClient) {
    await fallbackCache.set(key, value, ttlSeconds);
    return;
  }
  try {
    await redisClient.set(key, value, 'EX', ttlSeconds);
  } catch (err) {
    console.error('Redis set error:', err);
    await fallbackCache.set(key, value, ttlSeconds);
  }
}

// ----------------------------------------------------
// Secure Server Proxy Logic
// ----------------------------------------------------
/**
 * Core function that proxies incoming request threads to FastAPI services,
 * protecting endpoints, stripping auth, injecting system headers, and caching.
 */
export async function handleProxyRequest(
  method: string,
  urlPath: string,
  bodyData?: any,
  headers: Record<string, string> = {}
): Promise<{ status: number; data: any; fromCache: boolean }> {
  // Generate cache key based on route path, method, and stringified body
  const cacheKey = `proxy:cache:${method}:${urlPath}:${bodyData ? JSON.stringify(bodyData) : ''}`;

  // Only GET requests should be cached in standard proxy strategies
  if (method.toUpperCase() === 'GET') {
    const cached = await getCachedData(cacheKey);
    if (cached) {
      try {
        return { status: 200, data: JSON.parse(cached), fromCache: true };
      } catch {
        return { status: 200, data: cached, fromCache: true };
      }
    }
  }

  // Construct target Python FastAPI microservice URL
  const targetUrl = `${FASTAPI_SERVICE_URL.replace(/\/$/, '')}/${urlPath.replace(/^\//, '')}`;

  const internalSecret = process.env.INTERNAL_FASTAPI_SECRET?.trim();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!internalSecret && isProduction) {
    console.error('⚠️ INTERNAL_FASTAPI_SECRET is not configured in production; refusing to proxy request.');
    return {
      status: 503,
      data: { error: 'Service Unavailable. Internal proxy authentication is not configured.' },
      fromCache: false,
    };
  }

  // Build clean, secure forwarding headers
  const secureHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (internalSecret) {
    secureHeaders['X-Internal-Secret'] = internalSecret;
  }

  const gatewayToken = process.env.GATEWAY_SECURE_TOKEN?.trim();
  if (gatewayToken) {
    secureHeaders['X-Gateway-Security'] = gatewayToken;
  }

  // Pass along acceptable client headers
  if (headers['accept-language']) secureHeaders['accept-language'] = headers['accept-language'];
  if (headers['user-agent']) secureHeaders['user-agent'] = headers['user-agent'];

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

  try {
    const response = await fetch(targetUrl, {
      method: method.toUpperCase(),
      headers: secureHeaders,
      body: bodyData && method.toUpperCase() !== 'GET' ? JSON.stringify(bodyData) : undefined,
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') || '';
    let responseData: any;

    if (contentType.includes('application/json')) {
      responseData = await response.json();
    } else {
      responseData = await response.text();
    }

    if (response.ok) {
      if (method.toUpperCase() === 'GET') {
        // Cache the successful response for 5 minutes (300 seconds)
        await setCachedData(cacheKey, JSON.stringify(responseData), 300);
      }
      return { status: response.status, data: responseData, fromCache: false };
    } else {
      return { status: response.status, data: responseData, fromCache: false };
    }
  } catch (error: any) {
    console.error('⚠️ Proxy Request Failed:', error?.message || error);
    return {
      status: 502,
      data: { error: 'Bad Gateway. Failed to proxy request to FastAPI microservice.' },
      fromCache: false,
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}

// ----------------------------------------------------
// Express-compatible Middleware/Handler
// ----------------------------------------------------
export async function expressProxyMiddleware(req: any, res: any) {
  const method = req.method;
  const path = req.path || req.url;
  const body = req.body;
  const headers = req.headers;

  const result = await handleProxyRequest(method, path, body, headers);
  
  res.set('X-Cache-Status', result.fromCache ? 'HIT' : 'MISS');
  res.status(result.status).json(result.data);
}
