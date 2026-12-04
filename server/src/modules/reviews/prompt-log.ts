import { createHash } from 'node:crypto';
import { sliceDiff } from '@devdigest/reviewer-core';
import type { PromptAssembly, TraceSkill, UnifiedDiff } from '@devdigest/shared';

/**
 * Structured `review.prompt` log record (same shape idea as the classifier's
 * `intent.prompt`). METADATA ONLY: names, sizes, token counts, hashes. No section
 * text, diff line, PR body, skill or spec content ever ends up in the record.
 */
export interface PromptLogSection {
  name: string;
  source: 'trusted' | 'untrusted';
  chars: number;
  tokens: number;
  /** Verbose only: first 12 hex chars of sha256 of the section text. */
  sha256?: string;
}

/** NFR-4: how many documents a run sent and skipped, and the tokens of the whole block. */
export interface ProjectContextLog {
  sent: number;
  skipped: number;
  tokens: number;
}

export interface PromptLogRecord {
  correlationId: string;
  runId: string;
  prId: string;
  agent: string;
  provider: string;
  model: string;
  sections: PromptLogSection[];
  total_tokens: number;
  /** Project-context counts (never document text); present only when the agent had a document list. */
  project_context?: ProjectContextLog;
  /** Verbose (development + PROMPT_LOG_VERBOSE) only. */
  verbose?: {
    mode: string;
    files: { path: string; additions: number; deletions: number; tokens: number }[];
    skills: { name: string; version: number; tokens: number }[];
    /** map-reduce: one entry per per-file call. */
    chunks?: { label: string; tokens: number }[];
  };
}

export interface PromptLogInput {
  runId: string;
  prId: string;
  agent: { name: string; provider: string; model: string };
  assembly: PromptAssembly;
  diff: UnifiedDiff;
  skills: TraceSkill[];
  /** Omit when the agent has no document list: the record then stays as before. */
  projectContext?: ProjectContextLog;
  mode: string;
  countTokens: (text: string) => number;
  verbose: boolean;
}

/** Verbose is a local-development aid only; ignored in test and production. */
export function isPromptLogVerbose(nodeEnv: string, flag: boolean): boolean {
  return flag && nodeEnv === 'development';
}

const shortHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 12);

export function buildPromptLog(input: PromptLogInput): PromptLogRecord {
  const { assembly, diff, countTokens, verbose } = input;
  const candidates: { name: string; source: 'trusted' | 'untrusted'; text: string | null | undefined }[] = [
    { name: 'system', source: 'trusted', text: assembly.system },
    { name: 'skills', source: 'untrusted', text: assembly.skills },
    { name: 'intent', source: 'untrusted', text: assembly.intent },
    { name: 'pr_description', source: 'untrusted', text: assembly.pr_description },
    { name: 'callers', source: 'untrusted', text: assembly.callers },
    { name: 'repo_map', source: 'untrusted', text: assembly.repo_map },
    { name: 'memory', source: 'trusted', text: assembly.memory },
    { name: 'specs', source: 'untrusted', text: assembly.specs },
    { name: 'diff', source: 'untrusted', text: diff.raw },
  ];
  const sections: PromptLogSection[] = candidates
    .filter((c): c is typeof c & { text: string } => typeof c.text === 'string' && c.text.length > 0)
    .map((c) => ({
      name: c.name,
      source: c.source,
      chars: c.text.length,
      tokens: countTokens(c.text),
      ...(verbose ? { sha256: shortHash(c.text) } : {}),
    }));

  const record: PromptLogRecord = {
    correlationId: `run:${input.runId}`,
    runId: input.runId,
    prId: input.prId,
    agent: input.agent.name,
    provider: input.agent.provider,
    model: input.agent.model,
    sections,
    // The two messages actually sent: system + the assembled user message.
    total_tokens: countTokens(assembly.system) + countTokens(assembly.user),
    ...(input.projectContext
      ? {
          project_context: {
            sent: input.projectContext.sent,
            skipped: input.projectContext.skipped,
            tokens: input.projectContext.tokens,
          },
        }
      : {}),
  };

  if (verbose) {
    const files = diff.files.map((f) => ({
      path: f.path,
      additions: f.additions,
      deletions: f.deletions,
      tokens: countTokens(sliceDiff(diff, f.path)),
    }));
    record.verbose = {
      mode: input.mode,
      files,
      skills: input.skills.map((s) => ({ name: s.name, version: s.version, tokens: s.tokens })),
      ...(input.mode === 'map-reduce'
        ? { chunks: files.map((f) => ({ label: f.path, tokens: f.tokens })) }
        : {}),
    };
  }
  return record;
}
