import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config.js';

describe('parseConfig', () => {
  it('defaults to http://127.0.0.1:3001 and accepts loopback hosts only', () => {
    expect(parseConfig({})).toMatchObject({ apiUrl: 'http://127.0.0.1:3001' });
    for (const url of ['http://localhost:3001', 'http://127.0.0.1:4000', 'http://[::1]:3001']) {
      expect(parseConfig({ DEVDIGEST_API_URL: url })).toMatchObject({ apiUrl: expect.any(String) });
    }
    for (const url of ['http://example.com:3001', 'http://192.168.1.5:3001', 'http://0.0.0.0:3001', 'http://127.0.0.1.evil.com', 'ftp://127.0.0.1', 'not a url']) {
      expect(typeof parseConfig({ DEVDIGEST_API_URL: url })).toBe('string');
    }
  });
});
