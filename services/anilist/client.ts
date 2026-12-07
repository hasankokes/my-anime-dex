/**
 * AniList GraphQL API Client
 * 
 * Handles HTTP requests to https://graphql.anilist.co
 * with rate limit management, automatic retries, and in-memory caching.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { isNetworkError, isOnlineNow } from '../../lib/connectivity';

const ANILIST_URL = 'https://graphql.anilist.co';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Simple in-memory cache
const cache = new Map<string, { data: any; timestamp: number }>();
const DEFAULT_CACHE_DURATION = 1000 * 60 * 5; // 5 minutes

// Service availability: flips to 'down' when AniList itself is unreachable
// (outage, 403 "API disabled", 5xx, timeouts) so the UI can explain empty screens.
export type AniListStatus = 'ok' | 'down';
let serviceStatus: AniListStatus = 'ok';
const statusListeners = new Set<(status: AniListStatus) => void>();

function setServiceStatus(next: AniListStatus) {
  if (next === serviceStatus) return;
  serviceStatus = next;
  statusListeners.forEach(listener => listener(next));
}

export function getAniListStatus(): AniListStatus {
  return serviceStatus;
}

export function subscribeAniListStatus(listener: (status: AniListStatus) => void): () => void {
  statusListeners.add(listener);
  return () => { statusListeners.delete(listener); };
}

/** HTTP statuses that mean the service is unavailable (not "your query was wrong / not found") */
const isOutageStatus = (status: number) => status === 403 || status >= 500;

interface FetchOptions {
  /** Cache key — if provided, result is cached and reused until expiry */
  cacheKey?: string;
  /** Cache duration in milliseconds (default: 5 minutes) */
  cacheDuration?: number;
  /** Number of retry attempts on transient errors (default: 5) */
  retries?: number;
  /**
   * Also keep the last good response on disk, so the screen still has something to show offline
   * or during an AniList outage (stale-if-error). Needs cacheKey.
   */
  persist?: boolean;
}

// ---------------------------------------------------------------------------
// Persisted (disk) cache: last good response per key, served when the network fails
// ---------------------------------------------------------------------------
const PERSIST_PREFIX = 'anilist_persist_v1:';
const PERSIST_INDEX_KEY = 'anilist_persist_index_v1';
// Storage is shared with the session and the list outbox (web localStorage ~5 MB, Android 6 MB):
// keep this copy small. Detail pages are ~10-20 KB, list pages ~40 KB.
const PERSIST_MAX_ENTRIES = 60;
const PERSIST_MAX_BYTES = 120 * 1024;

let persistIndexPromise: Promise<Record<string, number>> | null = null;
const loadPersistIndex = (): Promise<Record<string, number>> => {
  if (!persistIndexPromise) {
    persistIndexPromise = AsyncStorage.getItem(PERSIST_INDEX_KEY)
      .then(raw => (raw ? JSON.parse(raw) : {}))
      .catch(() => ({}));
  }
  return persistIndexPromise;
};

// Index updates run one at a time
let persistChain: Promise<unknown> = Promise.resolve();

function writePersisted(key: string, data: any, timestamp: number) {
  persistChain = persistChain.then(() => writePersistedNow(key, data, timestamp), () => writePersistedNow(key, data, timestamp));
}

async function writePersistedNow(key: string, data: any, timestamp: number) {
  try {
    const payload = JSON.stringify({ data, timestamp });
    if (payload.length > PERSIST_MAX_BYTES) return;
    const index = await loadPersistIndex();
    index[key] = timestamp;
    const keys = Object.keys(index);
    const evicted: string[] = [];
    if (keys.length > PERSIST_MAX_ENTRIES) {
      keys.sort((a, b) => index[a] - index[b]);
      for (const old of keys.slice(0, keys.length - PERSIST_MAX_ENTRIES)) {
        delete index[old];
        evicted.push(PERSIST_PREFIX + old);
      }
    }
    await AsyncStorage.setItem(PERSIST_PREFIX + key, payload);
    await AsyncStorage.setItem(PERSIST_INDEX_KEY, JSON.stringify(index));
    if (evicted.length) await AsyncStorage.multiRemove(evicted);
  } catch {
    // disk full or unavailable: the in-memory cache still works
  }
}

async function readPersisted(key: string): Promise<{ data: any; timestamp: number } | null> {
  try {
    const raw = await AsyncStorage.getItem(PERSIST_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** Errors where an older copy is better than nothing: no network, timeout, outage (not "not found"). */
const shouldServeStale = (error: any) => {
  if (error?.gqlErrors?.some((e: any) => e.status === 404 || e.status === 400)) return false;
  if (isNetworkError(error) || !isOnlineNow()) return true;
  const msg = String(error?.message ?? '').toLowerCase();
  return msg.includes('timed out') || /http (403|5\d\d)/.test(msg) || msg.includes('rate limit');
};

/**
 * Execute a GraphQL query against the AniList API.
 * Handles 429 rate-limit responses with exponential back-off.
 */
// Throttling: Ensure minimum spacing between network requests to avoid AniList rate limits
// Slots are reserved synchronously so concurrent callers queue up instead of all firing together.
let nextRequestSlot = 0;
const MIN_REQUEST_INTERVAL = 350; // ms between requests
const REQUEST_TIMEOUT = 15000; // ms before a request is aborted

function reserveRequestSlot(): number {
  const now = Date.now();
  const slot = Math.max(now, nextRequestSlot);
  nextRequestSlot = slot + MIN_REQUEST_INTERVAL;
  return slot - now;
}

export async function fetchGraphQL<T = any>(
  query: string,
  variables?: Record<string, any>,
  options?: FetchOptions
): Promise<T> {
  const cacheDuration = options?.cacheDuration ?? DEFAULT_CACHE_DURATION;

  // Check cache
  const fullCacheKey = options?.cacheKey ? `v3_${options.cacheKey}` : undefined;
  if (fullCacheKey) {
    const cached = cache.get(fullCacheKey);
    if (cached && Date.now() - cached.timestamp < cacheDuration) {
      return cached.data as T;
    }
  }

  const staleCopy = async (): Promise<T | undefined> => {
    if (!fullCacheKey) return undefined;
    const inMemory = cache.get(fullCacheKey);
    if (inMemory) return inMemory.data as T;
    if (!options?.persist) return undefined;
    const onDisk = await readPersisted(fullCacheKey);
    if (!onDisk) return undefined;
    cache.set(fullCacheKey, onDisk);
    return onDisk.data as T;
  };

  // Known offline: answer from the saved copy right away instead of waiting for a timeout.
  // Without one, still try: the "offline" reading can be wrong (VPNs, captive checks).
  if (!isOnlineNow()) {
    const stale = await staleCopy();
    if (stale !== undefined) return stale;
  }

  try {
    const data = await requestGraphQL<T>(query, variables, options?.retries ?? 5);
    if (fullCacheKey) {
      const timestamp = Date.now();
      cache.set(fullCacheKey, { data, timestamp });
      if (options?.persist) writePersisted(fullCacheKey, data, timestamp);
    }
    return data;
  } catch (error) {
    if (shouldServeStale(error)) {
      const stale = await staleCopy();
      if (stale !== undefined) return stale;
    }
    throw error;
  }
}

async function requestGraphQL<T>(
  query: string,
  variables: Record<string, any> | undefined,
  retries: number
): Promise<T> {
  let retriesLeft = retries;

  while (true) {
    // Throttle network requests
    const delay = reserveRequestSlot();
    if (delay > 0) {
      await wait(delay);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

    try {
      const response = await fetch(ANILIST_URL, {
        signal: controller.signal,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'User-Agent': 'MyAnimeDexApp/1.0',
        },
        body: JSON.stringify({ query, variables }),
      });

      // HTTP Level Rate limit
      if (response.status === 429) {
        if (retriesLeft > 0) {
          const retryAfter = response.headers.get('Retry-After');
          const retryAfterSec = retryAfter ? parseInt(retryAfter, 10) : NaN;
          const waitMs = Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : 3500;
          console.warn(`[AniList] HTTP 429 Rate limited. Waiting ${waitMs}ms… (${retriesLeft} retries left)`);
          await wait(waitMs);
          retriesLeft--;
          continue;
        }
        throw new Error('AniList rate limit exceeded. Please try again in a few moments.');
      }

      if (!response.ok) {
        if (isOutageStatus(response.status)) setServiceStatus('down');
        // Keep AniList's reason (e.g. "Private User" vs "Not Found" are both 404)
        let detail = '';
        try {
          const body = await response.json();
          detail = (body?.errors ?? []).map((e: any) => e.message).filter(Boolean).join('; ');
        } catch {
          // non-JSON body
        }
        throw new Error(`AniList API returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      }

      const json = await response.json();

      // GraphQL Level Errors
      if (json.errors?.length) {
        const isRateLimited = json.errors.some(
          (e: any) => e.status === 429 || e.message?.toLowerCase().includes('too many requests')
        );

        if (isRateLimited && retriesLeft > 0) {
          console.warn(`[AniList] GraphQL 429 Rate limited. Waiting 3500ms… (${retriesLeft} retries left)`);
          await wait(3500);
          retriesLeft--;
          continue;
        }

        if (json.errors.some((e: any) => typeof e.status === 'number' && isOutageStatus(e.status))) {
          setServiceStatus('down');
        }

        const msg = json.errors.map((e: any) => e.message).join('; ');
        const err: any = new Error(`GraphQL Error: ${msg}`);
        err.gqlErrors = json.errors;
        throw err;
      }

      setServiceStatus('ok');
      return json.data as T;
    } catch (error) {
      const errMsg = error instanceof Error ? error.message.toLowerCase() : '';
      const isRateLimit = errMsg.includes('rate limit') || errMsg.includes('too many requests') || errMsg.includes('429');

      if (retriesLeft > 0 && isRateLimit) {
        retriesLeft--;
        console.warn(`[AniList] Retrying after error (${retriesLeft} retries left): ${errMsg}`);
        await wait(3000 * (retries - retriesLeft + 1));
        continue;
      }
      if (error instanceof Error && error.name === 'AbortError') {
        // A timeout on a dead connection is not AniList's fault
        if (isOnlineNow()) setServiceStatus('down');
        throw new Error('AniList request timed out. Please try again.');
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

/** Clear the entire in-memory query cache */
export function clearAniListCache(): void {
  cache.clear();
}

/**
 * Lightweight probe used by the "try again" button: one tiny uncached query.
 * Updates the shared status either way and resolves to whether AniList is back.
 */
export async function checkAniListStatus(): Promise<boolean> {
  try {
    await fetchGraphQL('query { Media(id: 1, type: ANIME) { id } }', undefined, { retries: 0 });
    setServiceStatus('ok');
    return true;
  } catch {
    return getAniListStatus() === 'ok';
  }
}
