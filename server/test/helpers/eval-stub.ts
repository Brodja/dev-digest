import type { LLMProvider, StructuredRequest, StructuredResult } from '@devdigest/shared';

/** What a stub model answers for one engine call. */
export interface StubAnswer {
  findings: Array<{ file: string; start_line: number; end_line: number; title?: string }>;
  /** An answer that fails the Review schema (what the engine sees after its own retries). */
  invalid?: boolean;
  costUsd?: number | null;
  tokensIn?: number;
  tokensOut?: number;
}

export type StubHandler = (callNo: number, req: StructuredRequest<unknown>) => StubAnswer | Promise<StubAnswer>;

/**
 * A scripted model for eval tests. `handler` gets the 0-based call number and the request;
 * it may throw (provider error), return a never-settling promise (hang) or wait on a gate (held run).
 */
export class StubLLM implements LLMProvider {
  readonly id: 'openai' | 'anthropic' | 'openrouter';
  readonly calls: StructuredRequest<unknown>[] = [];
  other = 0;

  constructor(
    public handler: StubHandler = () => ({ findings: [] }),
    id: 'openai' | 'anthropic' | 'openrouter' = 'openai',
  ) {
    this.id = id;
  }

  async listModels() {
    this.other += 1;
    return [];
  }
  async complete(): Promise<never> {
    this.other += 1;
    throw new Error('stub: complete() is not expected');
  }
  async embed(): Promise<number[][]> {
    this.other += 1;
    return [];
  }

  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const n = this.calls.length;
    this.calls.push(req as StructuredRequest<unknown>);
    const a = await this.handler(n, req as StructuredRequest<unknown>);
    const raw = {
      verdict: a.invalid ? 'not-a-verdict' : 'comment',
      summary: 's',
      score: 50,
      findings: a.findings.map((f, i) => ({
        id: `f${n}-${i}`,
        severity: 'WARNING',
        category: 'bug',
        title: f.title ?? `stub finding ${i}`,
        file: f.file,
        start_line: f.start_line,
        end_line: f.end_line,
        rationale: 'r',
        confidence: 0.9,
      })),
    };
    return {
      data: req.schema.parse(raw),
      model: req.model,
      tokensIn: a.tokensIn ?? 10,
      tokensOut: a.tokensOut ?? 5,
      costUsd: a.costUsd === undefined ? 0.001 : a.costUsd,
      raw: JSON.stringify(raw),
      attempts: 1,
    };
  }

  /** Total model calls of any kind. */
  get total(): number {
    return this.calls.length + this.other;
  }
}

/** A promise a test settles by hand (hold a stub call until `release()`). */
export function gate(): { promise: Promise<void>; release: () => void } {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}
