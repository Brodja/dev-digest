import { log } from './log.js';

export interface Config {
  apiUrl: string;
  httpTimeoutMs: number;
}

const DEFAULT_API_URL = 'http://127.0.0.1:3001';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Returns the config, or an error string when DEVDIGEST_API_URL is not a loopback http(s) URL. */
export function parseConfig(env: NodeJS.ProcessEnv): Config | string {
  const raw = env['DEVDIGEST_API_URL'] ?? DEFAULT_API_URL;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `DEVDIGEST_API_URL is not a valid URL: ${raw}`;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `DEVDIGEST_API_URL must use http or https, got ${url.protocol}`;
  }
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    return `DEVDIGEST_API_URL must point to loopback (localhost, 127.0.0.1, [::1]), got host ${url.hostname}`;
  }
  return { apiUrl: url.origin, httpTimeoutMs: 30_000 };
}

/** Exits the process with code 1 (message on stderr) when the config is invalid. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = parseConfig(env);
  if (typeof result === 'string') {
    log(result);
    process.exit(1);
  }
  return result;
}
