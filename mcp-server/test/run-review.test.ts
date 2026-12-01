import { describe, expect, it } from 'vitest';
import { ApiError, ApiUnreachableError } from '../src/api/port.js';
import { runAndWait } from '../src/domain/run-review.js';
import { formatFailure } from '../src/domain/resolve.js';
import { U, fakeApi, fakeClock, finding, review, run } from './helpers.js';

const input = { repo: 'acme/shop', pr: 3, agent: 'general' };
const RID = U(500);

describe('runAndWait', () => {
  it('warms the diff (GET pull) before POST, then returns verdict/score/counts on done', async () => {
    const clock = fakeClock();
    let polls = 0;
    const { api, calls } = fakeApi({
      listRuns: async () => (++polls < 3 ? [run(RID, 'running')] : [run(RID, 'done', { score: 40 })]),
      listReviews: async () => [
        review(RID, [finding('CRITICAL', 'a', 1), finding('WARNING', 'a', 2), finding('WARNING', 'a', 3)], { score: 40 }),
      ],
    });
    const r = await runAndWait({ api, ...clock }, input);
    expect(calls.indexOf('getPull')).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf('getPull')).toBeLessThan(calls.indexOf('startReview'));
    expect(r).toMatchObject({
      run_id: RID,
      status: 'done',
      agent: 'General',
      verdict: 'request_changes',
      score: 40,
      counts: { critical: 1, warning: 2, suggestion: 0 },
    });
    expect(r.next).toContain(RID);
  });

  it('failed and cancelled runs become errors carrying the run error', async () => {
    for (const status of ['failed', 'cancelled']) {
      const { api } = fakeApi({ listRuns: async () => [run(RID, status, { error: 'boom: model down' })] });
      await expect(runAndWait({ api, ...fakeClock() }, input)).rejects.toMatchObject({
        reason: expect.stringContaining('boom: model down'),
      });
    }
  });

  it('returns status running with run_id at the 90 s deadline', async () => {
    const { api } = fakeApi({ listRuns: async () => [run(RID, 'running')] });
    const r = await runAndWait({ api, ...fakeClock() }, input);
    expect(r).toMatchObject({ status: 'running', run_id: RID, verdict: null, score: null, counts: null });
    expect(r.elapsed_s).toBeGreaterThanOrEqual(90);
    expect(r.elapsed_s).toBeLessThan(100);
  });

  it('a failing poll does not abort the wait', async () => {
    let n = 0;
    const { api } = fakeApi({
      listRuns: async () => {
        if (++n === 1) throw new ApiUnreachableError('down');
        return [run(RID, 'done')];
      },
    });
    expect((await runAndWait({ api, ...fakeClock() }, input)).status).toBe('done');
  });

  it('429 on start is an error and POST is not retried', async () => {
    let posts = 0;
    const { api } = fakeApi({
      startReview: async () => {
        posts++;
        throw new ApiError(429, 'rate_limited', 'slow down');
      },
    });
    const err = await runAndWait({ api, ...fakeClock() }, input).catch((e) => e);
    expect(posts).toBe(1);
    const msg = formatFailure(err);
    expect(msg).toMatch(/rate limit/i);
    expect(msg).toContain('Next:');
  });
});
