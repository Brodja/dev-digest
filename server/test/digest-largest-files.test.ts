import { describe, it, expect } from 'vitest';
import { largestFiles, totalSize } from '../src/modules/digest/index.js';

const files = [
  { path: 'src/a.ts', bytes: 1_200 },
  { path: 'src/b.ts', bytes: 50_000 },
];

describe('largestFiles', () => {
  it('sorts biggest first and formats sizes', () => {
    expect(largestFiles(files, 5)).toEqual(['src/b.ts (50 kB)', 'src/a.ts (1.2 kB)']);
  });

  it('returns nothing for an empty PR', () => {
    expect(largestFiles([], 3)).toEqual([]);
  });
});

describe('totalSize', () => {
  it('sums all patches', () => {
    expect(totalSize(files)).toBe('51.2 kB');
  });
});
