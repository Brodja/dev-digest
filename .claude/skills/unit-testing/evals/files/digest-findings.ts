export type Severity = 'CRITICAL' | 'WARNING' | 'SUGGESTION';

export interface FindingLine {
  title: string;
  severity: Severity;
}

export interface CompletionRequest {
  model: string;
  messages: { role: 'system' | 'user'; content: string }[];
}

export interface CompletionResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

export interface TextModel {
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export interface ReviewDigest {
  summary: string;
  critical: number;
  generatedAt: string;
  tokens: number;
}

export async function digestFindings(
  llm: TextModel,
  model: string,
  findings: FindingLine[],
): Promise<ReviewDigest> {
  const generatedAt = new Date().toISOString();
  if (findings.length === 0) {
    return { summary: 'No findings.', critical: 0, generatedAt, tokens: 0 };
  }
  const list = findings.map((f) => `- [${f.severity}] ${f.title}`).join('\n');
  const res = await llm.complete({
    model,
    messages: [
      { role: 'system', content: 'Summarize these code review findings in one sentence.' },
      { role: 'user', content: list },
    ],
  });
  return {
    summary: res.text.trim(),
    critical: findings.filter((f) => f.severity === 'CRITICAL').length,
    generatedAt,
    tokens: res.tokensIn + res.tokensOut,
  };
}
