import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/platform/config.js';

/** Numeric env variables: an empty value (`KEY=` in .env) means "not set". */
describe('loadConfig — numeric variables', () => {
  it('falls back to the defaults when the value is empty', () => {
    const config = loadConfig({ CONTEXT_BUDGET_TOKENS: '', API_PORT: '', WEB_PORT: '' });
    // Expected: the documented default budget — an empty value is "not set", not 0.
    expect(config.contextBudgetTokens).toBe(16000);
    // Expected: the default API port — 0 would make the API listen on a random port.
    expect(config.apiPort).toBe(3001);
    // Expected: the default web port — 0 would put a dead origin in the CORS allow-list.
    expect(config.webPort).toBe(3000);
  });

  it('uses the values that are set', () => {
    const config = loadConfig({ CONTEXT_BUDGET_TOKENS: '500', API_PORT: '3011', WEB_PORT: '3010' });
    // Expected: each variable reaches its own field as a number.
    expect([config.contextBudgetTokens, config.apiPort, config.webPort]).toEqual([500, 3011, 3010]);
  });

  it.each(['0', '-1', 'abc'])('rejects CONTEXT_BUDGET_TOKENS=%s', (value) => {
    // Expected: an error that names the variable — only an empty value means the default.
    expect(() => loadConfig({ CONTEXT_BUDGET_TOKENS: value })).toThrow(/CONTEXT_BUDGET_TOKENS/);
  });

  it.each(['API_PORT', 'WEB_PORT'])('rejects a non-numeric %s', (key) => {
    // Expected: an error that names the variable, as before the empty value was allowed.
    expect(() => loadConfig({ [key]: 'abc' })).toThrow(new RegExp(key));
  });
});

describe('server/.env.example', () => {
  it('starts the API when it is copied to .env unchanged', () => {
    const example = parse(readFileSync(new URL('../.env.example', import.meta.url)));
    // Expected: the file was read and still lists the variable that once broke the start.
    expect(example).toHaveProperty('CONTEXT_BUDGET_TOKENS');
    // Expected: no validation error for any line of the example.
    expect(() => loadConfig(example)).not.toThrow();
  });
});
