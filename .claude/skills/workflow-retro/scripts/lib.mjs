// Pure analysis for /workflow-retro: session journals and .run-plan state → metrics, signals,
// suggestion candidates and a ledger row. Node builtins only (Node 20+), no files, no processes.
//
// Privacy contract: nothing returned or printed here carries prompt, brief, report or tool-output
// text. Briefs and reports are reduced to line hashes, line counts and keyword counts on the way in;
// what goes out is numbers, agent / tool / model names, repo-relative paths and 3-token command labels.

import crypto from 'node:crypto';

export const IDLE_GAP_MS = 5 * 60_000; // a longer gap between records is waiting, not work
export const REPORT_CAP = 30; // lines an agent's final report may have (agents' contract)
export const OUTSIDE = '<outside-repo>';

const AGENT_TOOLS = new Set(['Agent', 'Task']);
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const HANDBACK = 'SubagentHandback'; // a background agent hands its final report back through this tool
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const CHECK_RE = /\b(vitest|tsc|typecheck|test|tests|checks\.mjs|depcruise[\w.-]*|lint|e2e:hermetic)\b/;
const FAIL_RE = /\b[1-9]\d* (failed|errors?)\b|\bNEW [1-9]|\bFAIL\b/;
const FIX_RE = /\bfix (round|mode)\b/i;
const FLAG_WORDS = ['BLOCKED', 'PARTIAL', 'MISSING', 'CRITICAL', 'WARNING'];
const MIN_DUP_LINE = 40; // shorter brief lines (headings, "none") are not counted as duplicated context

const BITE_WORD = /\b(?:flip|bite)\b/i; // `mutation` is left out: test files and hooks are named after it
const SED_SUB = /(?<![A-Za-z_\\-])s([/|#,:@])((?:\\.|(?!\1)[^\\\n])+)\1((?:\\.|(?!\1)[^\\\n])*)\1/g;

/**
 * Is this shell command a deliberate red run — a test-writer's bite check? Two forms: a `sed` substitution
 * and its exact reversal in one command (flip, run, restore), or the word flip / bite in the command (a
 * `flip.py` script, a `# flip checks` comment). A heuristic on text: a run of such a command that fails for
 * another reason (a wrong path) is counted as a bite too. Nothing of the text is kept.
 */
export function isBiteCommand(cmd) {
  const s = String(cmd ?? '');
  if (BITE_WORD.test(s)) return true;
  const unescape = (x) => x.replace(/\\(.)/g, '$1');
  const subs = [...s.matchAll(SED_SUB)].map((m) => [unescape(m[2]), unescape(m[3])]);
  return subs.some(([a, b], i) => a !== b && subs.slice(i + 1).some(([c, d]) => c === b && d === a));
}

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const tsOf = (r) => (typeof r.timestamp === 'string' ? Date.parse(r.timestamp) : Number.NaN);
const approxTokens = (chars) => Math.round(chars / 4);

/** One record per non-empty line; unparsable lines are counted, not thrown. */
export function parseJsonl(text) {
  const records = [];
  let bad = 0;
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) continue;
    try {
      records.push(JSON.parse(l));
    } catch {
      bad++;
    }
  }
  return { records, bad };
}

/** Git Bash `/d/x` → `D:/x`; backslashes → `/`. */
export function normPath(p) {
  let s = String(p).replace(/\\/g, '/');
  const m = s.match(/^\/([a-zA-Z])\/(.*)$/);
  if (m) s = `${m[1].toUpperCase()}:/${m[2]}`;
  return s;
}

/** Repo-relative path, or OUTSIDE for a path under none of the roots (case-insensitive prefix). */
export function relPath(p, roots) {
  const s = normPath(p);
  if (s.startsWith('..')) return OUTSIDE;
  const abs = /^[a-zA-Z]:\//.test(s) || s.startsWith('/') || s.startsWith('~');
  if (!abs) return s.replace(/^\.\//, '');
  const low = s.toLowerCase();
  for (const root of roots) {
    if (!root) continue;
    const r = normPath(root).replace(/\/+$/, '');
    if (low === r.toLowerCase()) return '.';
    if (low.startsWith(`${r.toLowerCase()}/`)) return s.slice(r.length + 1);
  }
  return OUTSIDE;
}

const SKIP_SEGMENT = /^(cd|export|set|fnm|source|Invoke-Expression|\$env:)/i;

/** Short label of a shell command: the first 3 tokens of its first real segment, paths made repo-relative. */
export function commandLabel(cmd, roots) {
  const segs = String(cmd).split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);
  const seg = segs.find((s) => !SKIP_SEGMENT.test(s)) ?? segs[0] ?? '';
  const toks = (seg.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).slice(0, 3);
  return toks
    .map((t) => {
      const quoted = /^["']/.test(t);
      const u = t.replace(/^["']|["']$/g, '');
      if (/^([a-zA-Z]:[\\/]|\/[a-zA-Z0-9._~-]|~|\.\.)/.test(u)) return relPath(u, roots);
      if (quoted) return '"…"';
      return u.length > 40 ? `${u.slice(0, 39)}…` : u;
    })
    .join(' ');
}

// ── usage ─────────────────────────────────────────────────────────────────────────────────────

export const emptyUsage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0, thinking: 0, requests: 0 });

export function usageOf(u = {}) {
  const cw = u.cache_creation_input_tokens ?? 0;
  let w1h = 0;
  let w5m = cw;
  if (u.cache_creation) {
    w1h = u.cache_creation.ephemeral_1h_input_tokens ?? 0;
    w5m = u.cache_creation.ephemeral_5m_input_tokens ?? 0;
    if (w5m + w1h < cw) w5m = cw - w1h;
  }
  return {
    input: u.input_tokens ?? 0,
    output: u.output_tokens ?? 0,
    cacheRead: u.cache_read_input_tokens ?? 0,
    cacheWrite5m: w5m,
    cacheWrite1h: w1h,
    thinking: u.output_tokens_details?.thinking_tokens ?? 0,
    requests: 1,
  };
}

export function addUsage(a, b) {
  for (const k of Object.keys(a)) a[k] += b[k] ?? 0;
  return a;
}

export const totalTokens = (u) => u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;

/** The model that used the most tokens. */
export const dominantModel = (byModel) => Object.entries(byModel).sort((x, y) => totalTokens(y[1]) - totalTokens(x[1]))[0]?.[0] ?? null;

/** Price row for a model id: exact key, then the longest key the id starts with (`[1m]` and date suffixes). */
export function priceFor(model, prices) {
  const id = String(model).replace(/\[.*\]$/, '');
  if (prices[id]) return prices[id];
  const key = Object.keys(prices).filter((k) => !k.startsWith('_') && id.startsWith(k)).sort((x, y) => y.length - x.length)[0];
  return key ? prices[key] : null;
}

/** Estimated USD of per-model usage; models without a price are listed, not guessed. */
export function costOf(byModel, prices) {
  let usd = 0;
  const unknown = [];
  for (const [model, u] of Object.entries(byModel)) {
    const p = priceFor(model, prices);
    if (!p) {
      if (totalTokens(u)) unknown.push(model);
      continue;
    }
    usd += (u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite5m * p.cacheWrite5m + u.cacheWrite1h * p.cacheWrite1h) / 1e6;
  }
  return { usd, unknown };
}

// ── one transcript ────────────────────────────────────────────────────────────────────────────

function stableJson(v) {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

const resultText = (content) =>
  typeof content === 'string' ? content : Array.isArray(content) ? content.map((b) => (typeof b?.text === 'string' ? b.text : '')).join('\n') : '';

/** Brief → hashed, normalised lines long enough to count as context (no text is kept). */
function briefDigest(text) {
  const lines = new Map();
  for (const raw of String(text).split('\n')) {
    const l = raw.trim().replace(/\s+/g, ' ');
    if (l.length >= MIN_DUP_LINE) lines.set(hash(l), l.length);
  }
  return { chars: String(text).length, lines };
}

const STATUS_RE = /^[\s>*#_|-]*(?:status|result|verdict|outcome)\b[^\n]*?\b(BLOCKED|INCOMPLETE|COMPLETE|PARTIAL|DONE|NOT READY|READY|PASS|FAIL(?:ED)?)\b/im;

/** The status word of a final report: from a Status/Result line, else BLOCKED in its first 3 lines. */
export function reportStatus(text) {
  const s = String(text);
  const head = s.trim().split('\n').slice(0, 3).join('\n');
  return s.match(STATUS_RE)?.[1] ?? (/\bBLOCKED\b/.test(head) ? 'BLOCKED' : null);
}

/**
 * Flag words of a final report with their counts. A word followed by a number is a labelled count
 * (`CRITICAL 0 · WARNING 3`, `PARTIAL: 2`): the first such number is the count, so `CRITICAL 0` is not
 * one CRITICAL. A word with no labelled count anywhere counts its bare mentions (finding rows). Zeros
 * are left out.
 */
export function flagCounts(text) {
  const s = String(text ?? '');
  const out = {};
  for (const w of FLAG_WORDS) {
    const labelled = s.match(new RegExp(`\\b${w}\\b\\**[ \\t]*[:=×]?[ \\t]*\\**(\\d+)(?![\\d-]|[.:/]\\d)`));
    const n = labelled ? Number(labelled[1]) : (s.match(new RegExp(`\\b${w}\\b`, 'g')) ?? []).length;
    if (n) out[w] = n;
  }
  return out;
}

const NOTIF_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const tag = (body, name) => body.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]?.trim() ?? null;

/** Completion notices of background agents: ids, status and the harness's usage numbers only. */
export function parseNotifications(text) {
  const out = [];
  for (const m of String(text).matchAll(NOTIF_RE)) {
    const body = m[1].replace(/<result>[\s\S]*?<\/result>/g, '');
    const num = (n) => {
      const v = tag(body, n);
      return v == null || v === '' ? null : Number(v);
    };
    out.push({
      agentId: tag(body, 'task-id'),
      toolUseId: tag(body, 'tool-use-id'),
      status: tag(body, 'status'),
      tokens: num('subagent_tokens') ?? num('total_tokens'),
      toolUses: num('tool_uses'),
      durationMs: num('duration_ms'),
    });
  }
  return out;
}

/**
 * Metrics of one transcript. `sidechain: false` (the main session file) skips sidechain records an
 * older Claude Code inlined there; subagent files are all sidechain. `since`/`until` are epoch ms.
 */
export function analyzeTranscript(records, { roots = [], since = -Infinity, until = Infinity, sidechain = false } = {}) {
  const t = {
    cwd: null,
    times: [],
    byMsg: new Map(),
    tools: {},
    toolCalls: 0,
    errors: 0,
    hookBlocks: 0,
    repeats: 0,
    checkRuns: 0,
    failedChecks: 0,
    biteChecks: 0,
    compactions: 0,
    reads: new Map(),
    writes: new Set(),
    commands: new Map(),
    launches: [],
    links: new Map(),
    notifications: new Map(),
  };
  const toolById = new Map();
  const callKeys = new Set();
  let seq = 0; // order of tool calls, to place a failed check between two edits
  const edits = []; // Edit calls as hashes only: { seq, file, a: hash(old), b: hash(new) }
  const failedSeqs = []; // seq of every failed check run
  const textByMsg = new Map();
  const msgOrder = [];
  const msgSeen = new Set();
  const seenNotif = new Set();
  const tool = (n) => (t.tools[n] ??= { calls: 0, errors: 0 });
  const allRoots = () => [...roots, t.cwd];

  const takeNotifications = (text) => {
    for (const n of parseNotifications(text)) {
      if (!n.agentId) continue;
      const key = stableJson(n);
      if (seenNotif.has(key)) continue;
      seenNotif.add(key);
      const prev = t.notifications.get(n.agentId);
      if (prev) {
        prev.tokens = (prev.tokens ?? 0) + (n.tokens ?? 0);
        prev.toolUses = (prev.toolUses ?? 0) + (n.toolUses ?? 0);
        prev.durationMs = (prev.durationMs ?? 0) + (n.durationMs ?? 0);
        prev.status = n.status;
        prev.toolUseId ??= n.toolUseId;
      } else t.notifications.set(n.agentId, { ...n });
    }
  };

  for (const r of records) {
    const time = tsOf(r);
    if (!Number.isNaN(time) && (time < since || time > until)) continue;
    if (r.type === 'queue-operation' && r.operation === 'enqueue' && typeof r.content === 'string') takeNotifications(r.content);
    if (!sidechain && r.isSidechain) continue;
    if (r.cwd && !t.cwd) t.cwd = r.cwd;
    if (r.type === 'system' && r.subtype === 'compact_boundary') t.compactions++;
    if (['user', 'assistant', 'system'].includes(r.type) && !Number.isNaN(time)) t.times.push(time);

    if (r.type === 'assistant' && r.message) {
      const msgId = r.message.id ?? r.uuid;
      const model = r.message.model ?? 'unknown';
      if (!msgSeen.has(msgId)) msgSeen.add(msgId), msgOrder.push(msgId);
      if (model !== '<synthetic>' && r.message.usage) t.byMsg.set(msgId, { model, usage: usageOf(r.message.usage) }); // repeated per block: last wins
      for (const b of r.message.content ?? []) {
        if (b.type === 'text' && b.text) textByMsg.set(msgId, `${textByMsg.get(msgId) ?? ''}${b.text}\n`);
        if (b.type === 'tool_use' && b.name === HANDBACK && typeof b.input?.message === 'string') textByMsg.set(msgId, b.input.message); // a background agent's report
        if (b.type !== 'tool_use' || toolById.has(b.id)) continue;
        const input = b.input ?? {};
        const info = { name: b.name, check: false, seq: ++seq };
        toolById.set(b.id, info);
        tool(b.name).calls++;
        t.toolCalls++;
        const key = `${b.name}:${stableJson(input)}`;
        if (callKeys.has(key)) t.repeats++;
        callKeys.add(key);
        const file = input.file_path ?? input.notebook_path;
        if (b.name === 'Read' && file) {
          const p = relPath(file, allRoots());
          t.reads.set(p, (t.reads.get(p) ?? 0) + 1);
        }
        if (WRITE_TOOLS.has(b.name) && file) t.writes.add(relPath(file, allRoots()));
        if (b.name === 'Edit' && file && typeof input.old_string === 'string' && typeof input.new_string === 'string')
          edits.push({ seq: info.seq, file: relPath(file, allRoots()), a: hash(input.old_string), b: hash(input.new_string) });
        if (SHELL_TOOLS.has(b.name) && typeof input.command === 'string') {
          const h = hash(input.command);
          const c = t.commands.get(h) ?? { label: commandLabel(input.command, allRoots()), count: 0 };
          c.count++;
          t.commands.set(h, c);
          if (CHECK_RE.test(input.command)) {
            info.check = true;
            info.bite = isBiteCommand(input.command);
            t.checkRuns++;
          }
        }
        if (AGENT_TOOLS.has(b.name)) {
          const prompt = String(input.prompt ?? '');
          t.launches.push({
            toolUseId: b.id,
            msgId,
            time,
            type: input.subagent_type ?? 'general-purpose',
            model: input.model ?? null,
            background: !!input.run_in_background,
            fixRound: FIX_RE.test(prompt),
            brief: briefDigest(prompt),
          });
        }
      }
    }

    if (r.type === 'user' && r.message) {
      const c = r.message.content;
      if (Array.isArray(c)) {
        for (const b of c) {
          if (b.type !== 'tool_result') continue;
          const info = toolById.get(b.tool_use_id);
          const text = resultText(b.content);
          if (b.is_error) {
            tool(info?.name ?? 'unknown').errors++;
            t.errors++;
            if (/hook/i.test(text) && /block|denied|refus/i.test(text)) t.hookBlocks++;
          }
          if (info?.check && (b.is_error || FAIL_RE.test(text))) {
            if (info.bite) t.biteChecks++;
            else failedSeqs.push(info.seq);
          }
        }
        const tur = r.toolUseResult;
        const first = c.find((b) => b.type === 'tool_result');
        if (tur && typeof tur === 'object' && !Array.isArray(tur) && tur.agentId && first) t.links.set(first.tool_use_id, tur.agentId);
      }
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b.type === 'text' ? b.text : '')).join('\n') : '';
      if (text.includes('<task-notification>')) takeNotifications(text);
    }
  }

  // A failed check between an Edit and its exact reversal (same file, old ↔ new swapped) is a bite
  // check too — a deliberate red run (test-writer's assertion flip), not a failure of the agent. Flips
  // done inside one shell command were counted above (isBiteCommand).
  for (const s of failedSeqs) {
    const before = edits.findLast((e) => e.seq < s);
    const after = edits.find((e) => e.seq > s);
    const flip = before && after && before.file === after.file && before.a !== before.b && before.a === after.b && before.b === after.a;
    if (flip) t.biteChecks++;
    else t.failedChecks++;
  }

  const usage = emptyUsage();
  const byModel = {};
  for (const { model, usage: u } of t.byMsg.values()) {
    addUsage(usage, u);
    addUsage((byModel[model] ??= emptyUsage()), u);
  }
  const lastText = [...msgOrder].reverse().map((id) => textByMsg.get(id)).find(Boolean) ?? '';
  const final = lastText
    ? {
        lines: lastText.trim().split('\n').length,
        status: reportStatus(lastText),
        mentions: flagCounts(lastText),
      }
    : null;
  t.times.sort((a, b) => a - b);
  const { byMsg, ...rest } = t;
  return { ...rest, usage, byModel, final, firstTs: t.times[0] ?? null, lastTs: t.times.at(-1) ?? null };
}

// ── the whole session ─────────────────────────────────────────────────────────────────────────

/** Sum of gaps between consecutive timestamps that are at most IDLE_GAP_MS. */
export function activeMs(times) {
  const s = [...times].sort((a, b) => a - b);
  let ms = 0;
  for (let i = 1; i < s.length; i++) {
    const d = s[i] - s[i - 1];
    if (d <= IDLE_GAP_MS) ms += d;
  }
  return ms;
}

/** Highest number of intervals open at once. */
export function maxConcurrency(intervals) {
  const ev = [];
  for (const [a, b] of intervals) {
    if (a == null || b == null) continue;
    ev.push([a, 1], [b, -1]);
  }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let cur = 0;
  let max = 0;
  for (const [, d] of ev) max = Math.max(max, (cur += d));
  return max;
}

/** Length of the union of intervals. */
function unionMs(intervals) {
  const s = intervals.filter(([a, b]) => a != null && b != null).sort((x, y) => x[0] - y[0]);
  let ms = 0;
  let end = -Infinity;
  for (const [a, b] of s) {
    if (b <= end) continue;
    ms += b - Math.max(a, end);
    end = b;
  }
  return ms;
}

/**
 * main: records of the session file. subs: [{ agentId, records, meta }] — every agent-*.jsonl under the
 * session folder, at any depth. Returns the agent tree with per-agent and total metrics.
 */
export function buildSession(main, subs, { roots = [], since, until, prices = {} } = {}) {
  const cwd = main.find((r) => r.cwd)?.cwd ?? null;
  const allRoots = [...roots, cwd];
  const opts = { roots: allRoots, since, until };
  const m = analyzeTranscript(main, { ...opts, sidechain: false });

  const nodes = new Map();
  for (const s of subs) {
    const a = analyzeTranscript(s.records, { ...opts, sidechain: true });
    if (!a.times.length && !a.usage.requests) continue; // outside the window
    nodes.set(s.agentId, { id: s.agentId, meta: s.meta ?? {}, a });
  }

  const owners = [['main', m], ...[...nodes].map(([id, n]) => [id, n.a])];
  const launchById = new Map();
  for (const [pid, a] of owners) for (const l of a.launches) launchById.set(l.toolUseId, { parent: pid, launch: l });
  const linkOf = (agentId) => {
    for (const [, a] of owners) {
      for (const [tu, aid] of a.links) if (aid === agentId) return tu;
      const n = a.notifications.get(agentId);
      if (n?.toolUseId) return n.toolUseId;
    }
    return null;
  };

  // Launches whose agent left no transcript: keep them with the harness's notification numbers.
  for (const [pid, a] of owners) {
    for (const l of a.launches) {
      const agentId = a.links.get(l.toolUseId) ?? [...a.notifications.values()].find((n) => n.toolUseId === l.toolUseId)?.agentId;
      if (!agentId || nodes.has(agentId)) continue;
      const n = a.notifications.get(agentId);
      nodes.set(agentId, { id: agentId, meta: {}, a: null, phantom: n ?? { tokens: null }, parentHint: pid });
    }
  }

  for (const n of nodes.values()) {
    const tu = n.meta.toolUseId ?? linkOf(n.id);
    const li = tu ? launchById.get(tu) : null;
    n.parent = li?.parent ?? n.parentHint ?? 'main';
    n.launch = li?.launch ?? null;
    n.unlinked = !li;
    n.type = n.launch?.type ?? n.meta.agentType ?? 'unknown'; // a resumed agent's meta may say general-purpose
    n.start = n.a?.firstTs ?? n.launch?.time ?? null;
    n.end = n.a?.lastTs ?? (n.start != null && n.phantom?.durationMs != null ? n.start + n.phantom.durationMs : null);
  }
  const depthOf = (n, seen = new Set()) => {
    if (n.parent === 'main' || seen.has(n.id)) return n.unlinked ? (n.meta.spawnDepth ?? 1) : 1;
    seen.add(n.id);
    const p = nodes.get(n.parent);
    return p ? depthOf(p, seen) + 1 : 1;
  };
  const list = [...nodes.values()].sort((x, y) => (x.start ?? Infinity) - (y.start ?? Infinity));
  const perType = {};
  for (const n of list) perType[n.type] = (perType[n.type] ?? 0) + 1;
  const seenType = {};
  for (const n of list) {
    n.depth = depthOf(n);
    seenType[n.type] = (seenType[n.type] ?? 0) + 1;
    n.label = perType[n.type] > 1 ? `${n.type}#${seenType[n.type]}` : n.type;
  }
  const labelOf = (id) => (id === 'main' ? 'main' : nodes.get(id)?.label ?? id);
  const labelByToolUse = new Map(list.filter((n) => n.launch).map((n) => [n.launch.toolUseId, n.label]));
  const byStart = [['main', m], ...list.filter((n) => n.a).map((n) => [n.id, n.a])]; // transcripts in start order

  // per-agent rows
  const agents = list.map((n) => {
    const a = n.a;
    const cost = a ? costOf(a.byModel, prices) : { usd: null, unknown: [] };
    const model = (a && dominantModel(a.byModel)) ?? n.meta.model ?? null;
    return {
      id: n.id,
      label: n.label,
      type: n.type,
      parent: labelOf(n.parent),
      depth: n.depth,
      unlinked: n.unlinked,
      transcript: !!a,
      model,
      background: n.launch?.background ?? null,
      start: n.start,
      end: n.end,
      durationMs: n.start != null && n.end != null ? n.end - n.start : null,
      activeMs: a ? activeMs(a.times) : null,
      usage: a ? a.usage : null,
      tokens: a ? totalTokens(a.usage) : null,
      finalContext: a ? null : (n.phantom?.tokens ?? null), // the notice's subagent_tokens: the last request's context, not spend
      usd: cost.usd,
      toolCalls: a ? a.toolCalls : (n.phantom?.toolUses ?? null),
      tools: a ? a.tools : {},
      errors: a?.errors ?? 0,
      hookBlocks: a?.hookBlocks ?? 0,
      repeats: a?.repeats ?? 0,
      checkRuns: a?.checkRuns ?? 0,
      failedChecks: a?.failedChecks ?? 0,
      biteChecks: a?.biteChecks ?? 0,
      compactions: a?.compactions ?? 0,
      readOnly: a ? ![...Object.keys(a.tools)].some((k) => WRITE_TOOLS.has(k) || SHELL_TOOLS.has(k)) : null,
      final: a?.final ?? null,
      briefTokens: n.launch ? approxTokens(n.launch.brief.chars) : null,
      fixRound: n.launch?.fixRound ?? false,
      writes: a ? [...a.writes].filter((p) => p !== OUTSIDE) : [],
    };
  });

  // totals
  const usage = addUsage(emptyUsage(), m.usage);
  const byModel = {};
  for (const [k, u] of Object.entries(m.byModel)) addUsage((byModel[k] ??= emptyUsage()), u);
  for (const n of list) if (n.a) for (const [k, u] of Object.entries(n.a.byModel)) addUsage((byModel[k] ??= emptyUsage()), u), addUsage(usage, u);
  const noTranscriptContext = list.reduce((s, n) => s + (n.a ? 0 : n.phantom?.tokens ?? 0), 0);
  const cost = costOf(byModel, prices);
  const mainCost = costOf(m.byModel, prices);
  const allTimes = [...m.times, ...list.flatMap((n) => n.a?.times ?? [])];
  const first = allTimes.length ? allTimes.reduce((x, y) => Math.min(x, y)) : null; // no spread: long sessions have 10k+ records
  const last = allTimes.length ? allTimes.reduce((x, y) => Math.max(x, y)) : null;
  const intervals = agents.map((x) => [x.start, x.end]);
  const agentMs = agents.reduce((s, x) => s + (x.durationMs ?? 0), 0);

  // waves: two or more agents launched from one assistant message
  const waves = [];
  for (const [pid, a] of byStart) {
    const byMsg = new Map();
    for (const l of a.launches) byMsg.set(l.msgId, [...(byMsg.get(l.msgId) ?? []), l]);
    for (const ls of byMsg.values()) if (ls.length > 1) waves.push({ parent: labelOf(pid), agents: ls.map((l) => labelByToolUse.get(l.toolUseId) ?? l.type) });
  }
  const fixWaves = new Set();
  for (const [pid, a] of byStart) for (const l of a.launches) if (l.fixRound) fixWaves.add(`${pid}:${l.msgId}`);

  // the same repo file read, or the same command run, by two or more agents
  const share = (pick) => {
    const map = new Map();
    for (const [id, a] of byStart) for (const [k, v] of pick(a)) {
      const e = map.get(k) ?? { agents: new Set(), count: 0, label: v.label ?? k };
      e.agents.add(labelOf(id));
      e.count += v.count ?? v;
      map.set(k, e);
    }
    return [...map.values()].filter((e) => e.agents.size > 1).map((e) => ({ what: e.label, agents: [...e.agents], count: e.count })).sort((x, y) => y.agents.length - x.agents.length || y.count - x.count);
  };
  const sharedReads = share((a) => [...a.reads].filter(([p]) => p !== OUTSIDE));
  const sharedCommands = share((a) => [...a.commands]);
  const outsideReads = byStart.reduce((s, [, a]) => s + (a.reads.get(OUTSIDE) ?? 0), 0);

  // context repeated across briefs
  const briefs = byStart.flatMap(([, a]) => a.launches).map((l) => ({ label: labelByToolUse.get(l.toolUseId) ?? l.type, brief: l.brief }));
  const lineOwners = new Map();
  for (const [i, b] of briefs.entries()) for (const [h, len] of b.brief.lines) {
    const e = lineOwners.get(h) ?? { len, briefs: new Set() };
    e.briefs.add(i);
    lineOwners.set(h, e);
  }
  const groups = new Map();
  let dupLines = 0;
  let dupChars = 0;
  for (const e of lineOwners.values()) {
    if (e.briefs.size < 2) continue;
    dupLines++;
    dupChars += e.len * (e.briefs.size - 1); // the first copy is needed; the rest are repeats
    const key = [...new Set([...e.briefs].map((i) => briefs[i].label))].sort().join(' + ');
    const g = groups.get(key) ?? { agents: key.split(' + '), lines: 0, tokens: 0 };
    g.lines++;
    g.tokens += approxTokens(e.len * (e.briefs.size - 1));
    groups.set(key, g);
  }
  const briefChars = briefs.reduce((s, b) => s + b.brief.chars, 0);

  // agents that ran at the same time and wrote the same file
  const concurrentWrites = [];
  for (let i = 0; i < agents.length; i++) for (let j = i + 1; j < agents.length; j++) {
    const x = agents[i];
    const y = agents[j];
    if (x.start == null || y.start == null || x.end == null || y.end == null) continue;
    if (x.start > y.end || y.start > x.end) continue;
    const both = x.writes.filter((p) => y.writes.includes(p));
    if (both.length) concurrentWrites.push({ agents: [x.label, y.label], paths: both });
  }

  return {
    session: {
      first,
      last,
      wallMs: first != null ? last - first : 0,
      activeMs: activeMs(allTimes),
      agentMs,
      agentSpanMs: unionMs(intervals),
      maxConcurrency: maxConcurrency(intervals),
      agents: agents.length,
      nested: agents.filter((x) => x.depth > 1).length,
      unlinked: agents.filter((x) => x.unlinked).length,
      withoutTranscript: agents.filter((x) => !x.transcript).length,
      compactions: m.compactions + agents.reduce((s, x) => s + x.compactions, 0),
    },
    main: { model: dominantModel(m.byModel), usage: m.usage, tokens: totalTokens(m.usage), usd: mainCost.usd, toolCalls: m.toolCalls, tools: m.tools, errors: m.errors, hookBlocks: m.hookBlocks, repeats: m.repeats, checkRuns: m.checkRuns, failedChecks: m.failedChecks, biteChecks: m.biteChecks },
    totals: { usage, tokens: totalTokens(usage), noTranscriptContext, byModel, usd: cost.usd, unknownModels: cost.unknown },
    agents,
    waves,
    fixRounds: fixWaves.size,
    sharedReads,
    sharedCommands,
    outsideReads,
    briefs: { count: briefs.length, tokens: approxTokens(briefChars), dupLines, dupTokens: approxTokens(dupChars), groups: [...groups.values()].sort((a, b) => b.tokens - a.tokens) },
    concurrentWrites,
  };
}

// ── .run-plan/<NNN>/ ──────────────────────────────────────────────────────────────────────────

const LOG_RE = /^(.+?)-(client|server|reviewer-core|e2e|mcp-server|agent-runner)-(typecheck\.log|vitest\.json|vitest\.log)$/;

/** Requirement IDs of a spec: AC-n, NFR-n, C-n, U-n (unique). */
export function specIds(text) {
  const ids = { AC: new Set(), NFR: new Set(), C: new Set(), U: new Set() };
  for (const m of String(text ?? '').matchAll(/\b(AC|NFR|C|U)-(\d+)\b/g)) ids[m[1]].add(m[2]);
  return Object.fromEntries(Object.entries(ids).map(([k, s]) => [k, s.size]));
}

/**
 * Requirement IDs the plan's §13 Traceability table cites (first column of its rows), counted like
 * specIds. A plan may cover only part of its spec (007 = P2a of a spec shared with 008), so per-AC cost
 * divides by these, not by every AC of the spec. null when the plan has no §13 or it cites no ID.
 */
export function planTraceIds(planText) {
  const text = String(planText ?? '');
  const head = text.match(/^##[ \t]*13\b[^\n]*\n/m);
  if (!head) return null;
  const rest = text.slice(head.index + head[0].length);
  const end = rest.search(/^##[ \t]/m);
  const ids = { AC: new Set(), NFR: new Set(), C: new Set(), U: new Set() };
  for (const line of (end < 0 ? rest : rest.slice(0, end)).split('\n')) {
    if (!line.trimStart().startsWith('|')) continue;
    const first = line.split('|')[1] ?? '';
    for (const m of first.matchAll(/\b(AC|NFR|C|U)-(\d+)\b/g)) ids[m[1]].add(m[2]);
  }
  const counts = Object.fromEntries(Object.entries(ids).map(([k, s]) => [k, s.size]));
  return counts.AC + counts.NFR + counts.C + counts.U ? counts : null;
}

/**
 * Status counts of summary.md's requirement table: the cells of its `Status` column that start with PASS,
 * PARTIAL, MISSING or MANUAL (a cell may carry a note after the word). null when there is no such table.
 */
export function summaryTableCounts(text) {
  const counts = { pass: 0, partial: 0, missing: 0, manual: 0 };
  let col = -1;
  let width = 0;
  let rows = 0;
  for (const raw of String(text ?? '').replace(/\r/g, '').split('\n')) {
    const l = raw.trim();
    if (!l.startsWith('|')) { col = -1; continue; }
    const cells = l.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    const head = cells.findIndex((c) => /^\**status\**$/i.test(c));
    if (head !== -1) { col = head; width = cells.length; continue; }
    if (col < 0) continue;
    // a `|` inside an earlier cell (a test name) adds cells: count the Status column from the right
    const at = cells.length > width ? cells.length - (width - col) : col;
    const word = (cells[at] ?? '').replace(/[*_`]/g, '').match(/^(PASS|PARTIAL|MISSING|MANUAL)\b/i)?.[1]?.toLowerCase();
    if (word) { counts[word]++; rows++; }
  }
  return rows ? counts : null;
}

/**
 * The numbers of summary.md's Result line. A count the line does not give as a number (`PASS all (…)`, no
 * count at all) comes from the requirement table's Status column, else it is null — never NaN. `manual` =
 * rows MANUAL (a manual check with the stack, the only gap: Result `COMPLETE (manual pending)`).
 */
export function parseSummaryResult(text) {
  const line = String(text ?? '').match(/\*\*Result:\*\*\s*([^\n]*)/)?.[1];
  if (!line) return null;
  const table = summaryTableCounts(text);
  const n = (re, key = null) => {
    const m = line.match(re);
    return m ? Number(m[1]) : (key ? table?.[key] : null) ?? null;
  };
  const rounds = line.match(/rounds\s+(\d+)\s*\/\s*(\d+)/);
  const status = line.match(/\b(INCOMPLETE|COMPLETE)\b(\s*\(manual pending\))?/);
  return {
    status: status?.[1] ?? null,
    manualPending: !!status?.[2],
    pass: n(/PASS\s+(\d+)/, 'pass'),
    partial: n(/PARTIAL\s+(\d+)/, 'partial'),
    missing: n(/MISSING\s+(\d+)/, 'missing'),
    manual: n(/MANUAL\s+(\d+)/, 'manual'),
    openFindings: n(/open findings\s+(\d+)/),
    rounds: rounds ? Number(rounds[1]) : null,
    roundsMax: rounds ? Number(rounds[2]) : null,
  };
}

/**
 * state: state.json · summary: summary.md text · logs: [{ name, failures }] where failures are the
 * failure keys of that log (vitest JSON or tsc output, parsed by the caller) · baseline: baseline.json ·
 * snapshots: file names · spec: the spec's text · plan: the plan's text (its §13 sets the per-AC divisor).
 */
export function analyzeRunPlan({ state, summary, logs = [], baseline, snapshots = [], spec, plan }) {
  const runs = new Map();
  for (const l of logs) {
    const m = l.name.match(LOG_RE);
    if (!m || m[3] === 'vitest.log') continue;
    const [, tagName, pkg, file] = m;
    const kind = file === 'typecheck.log' ? 'typecheck' : 'vitest';
    const base = baseline?.packages?.[pkg]?.[kind]?.keys;
    const run = runs.get(tagName) ?? { tag: tagName, checks: 0, failed: 0, NEW: 0 };
    run.checks++;
    run.failed += l.failures.length;
    if (base) run.NEW += l.failures.filter((k) => !base.includes(k)).length;
    runs.set(tagName, run);
  }
  const ordered = [...runs.values()].sort((a, b) => a.tag.localeCompare(b.tag));
  const ids = specIds(spec);
  const planIds = planTraceIds(plan);
  const cost = planIds ?? ids; // the IDs this run was meant to deliver
  return {
    nnn: state?.nnn ?? null,
    plan: state?.plan ?? null,
    spec: state?.spec ?? null,
    createdAt: state?.createdAt ?? null,
    groups: state?.run?.length ?? null,
    parallel: state?.parallel ?? null,
    packages: state?.packages ?? [],
    dirtyAtStart: state?.dirtyAtStart?.length ?? 0,
    ids,
    planIds,
    idsFrom: planIds ? 'plan §13' : 'spec',
    acCount: cost.AC,
    reqCount: cost.AC + cost.NFR + cost.C + cost.U,
    result: parseSummaryResult(summary),
    checkRuns: ordered.length,
    runsWithNew: ordered.slice(1).filter((r) => r.NEW > 0).length, // the first run is the baseline
    newTotal: ordered.slice(1).reduce((s, r) => s + r.NEW, 0),
    fixRounds: snapshots.length,
  };
}

// ── suggestions ───────────────────────────────────────────────────────────────────────────────

/** Rule-based candidates, biggest estimated saving first. The orchestrator picks 3–5 and words them. */
export function suggest(s, rp = null, prices = {}) {
  const out = [];
  const add = (kind, weight, text) => out.push({ kind, weight, text });
  const total = s?.totals?.tokens || 1;

  if (s) {
    for (const g of s.briefs.groups.slice(0, 2))
      if (g.tokens >= 150) add('dedupe-brief', g.tokens * 10, `${g.lines} brief lines (~${fmtTok(g.tokens)} tok) repeat across ${g.agents.join(', ')} — move them to one file the briefs name by path, or send them once`);
    for (const r of s.sharedReads.slice(0, 3))
      if (r.agents.length >= 3) add('shared-file', r.agents.length * 1000, `${r.what} was read by ${r.agents.length} agents (${r.count}×) — put the needed part in the briefs or a shared digest up front`);
    for (const c of s.sharedCommands.slice(0, 2))
      if (c.agents.length >= 3) add('shared-command', c.agents.length * 800, `\`${c.what}\` ran in ${c.agents.length} agents (${c.count}×) — run it once and pass the result`);
    for (const a of s.agents) {
      const share = (a.tokens ?? 0) / total;
      if (s.agents.length > 1 && share > 0.5 && (a.toolCalls ?? 0) > 60)
        add('split-role', share * 1e5, `${a.label} used ${Math.round(share * 100)}% of the tokens in ${a.toolCalls} tool calls — split its role or its tasks`);
      if (a.readOnly && /opus|fable|mythos/.test(a.model ?? '') && a.usage) {
        const alt = costOf({ 'claude-sonnet-5-5': a.usage }, prices).usd;
        add('cheaper-model', (a.usd ?? 0) * 1000, `${a.label} is read-only on ${a.model} ($${fmtUsd(a.usd)}) — try sonnet (~$${fmtUsd(alt)})`);
      }
      if (a.repeats >= 3) add('repeats', a.repeats * 300, `${a.label} repeated ${a.repeats} identical tool calls — give it the result in the brief or tell it what is already known`);
      if (a.failedChecks >= 2) add('failing-checks', a.failedChecks * 400, `${a.label} hit ${a.failedChecks} failing checks — pass known (OLD) failures and the exact check command in its brief`);
      if (a.hookBlocks) add('hook-blocks', a.hookBlocks * 500, `${a.label} was blocked by a hook ${a.hookBlocks}× — state that limit in its brief or agent prompt`);
      if (a.final?.status === 'BLOCKED') add('blocked', 5000, `${a.label} ended BLOCKED — the missing decision or input belongs in the plan or the brief`);
    }
    const long = s.agents.filter((a) => a.final && a.final.lines > REPORT_CAP).sort((x, y) => y.final.lines - x.final.lines);
    if (long.length)
      add('report-cap', long.reduce((n, a) => n + a.final.lines, 0) * 20, `${long.length} report(s) over ${REPORT_CAP} lines (${long.slice(0, 4).map((a) => `${a.label} ${a.final.lines}`).join(', ')}) — tighten the report contract in those agents' prompts or briefs`);
    for (const w of s.concurrentWrites.slice(0, 2))
      add('reduce-parallel', 4000, `${w.agents.join(' ∥ ')} ran in parallel and both wrote ${w.paths.slice(0, 2).join(', ')} — run them in sequence or give disjoint Owns`);
    const u = s.totals.usage;
    const inAll = u.input + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;
    if (inAll > 0 && u.cacheRead / inAll < 0.6) add('cache', 2000, `cache read is only ${Math.round((u.cacheRead / inAll) * 100)}% of input — look for what changes the prompt prefix between turns`);
  }
  if (rp?.runsWithNew) add('new-failures', rp.newTotal * 500, `${rp.runsWithNew} check run(s) after the baseline had NEW failures (${rp.newTotal}) — see which task introduced them`);
  if (rp?.fixRounds >= 2) add('fix-rounds', 3000, `${rp.fixRounds} fix rounds — the first pass missed requirements: check the slices carry the AC text`);

  return out.sort((a, b) => b.weight - a.weight).map((x, i) => ({ id: `S${i + 1}`, kind: x.kind, text: x.text }));
}

// ── formatting ────────────────────────────────────────────────────────────────────────────────

export function fmtTok(n) {
  if (n == null) return '—';
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

export function fmtDur(ms) {
  if (ms == null) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
}

export const fmtUsd = (v) => (v == null ? '—' : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');
const shortModel = (m) => (m ? m.replace(/^claude-/, '') : '—');
const hhmm = (t) => (t == null ? '—' : new Date(t).toISOString().slice(11, 16));
/** `Chk ✗` cell: failed / check runs; deliberate red runs (bite-check flips) are shown apart, not as failures. */
const chk = (x) => `${x.failedChecks}/${x.checkRuns}${x.biteChecks ? ` +${x.biteChecks} bite` : ''}`;

/** The script's report: markdown, numbers and names only. */
export function formatReport({ s, rp, sessionId, suggestions, window }) {
  const L = [];
  if (!s && rp) L.push(`## workflow-retro · /run-plan ${rp.nnn ?? '?'} (run state only, no journals)`);
  if (s) {
    const ss = s.session;
    const u = s.totals.usage;
    const inAll = u.input + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;
    L.push(`## workflow-retro · session ${String(sessionId).slice(0, 8)} · ${ss.first ? new Date(ss.first).toISOString().slice(0, 16).replace('T', ' ') : '—'} UTC${window ? ` · window ${window}` : ''}`);
    L.push(`**Time:** wall ${fmtDur(ss.wallMs)} · active ${fmtDur(ss.activeMs)} (waiting ${pct(ss.wallMs - ss.activeMs, ss.wallMs)}) · agents ${fmtDur(ss.agentSpanMs)} span / ${fmtDur(ss.agentMs)} summed · max concurrency ${ss.maxConcurrency}`);
    L.push(`**Agents:** ${ss.agents} (nested ${ss.nested}${ss.unlinked ? ` · unlinked ${ss.unlinked}` : ''}${ss.withoutTranscript ? ` · no transcript ${ss.withoutTranscript}` : ''})${ss.compactions ? ` · compactions ${ss.compactions}` : ''}`);
    L.push(`**Tokens:** ${fmtTok(s.totals.tokens)} — in ${fmtTok(u.input)} · out ${fmtTok(u.output)} (thinking ${pct(u.thinking, u.output)}) · cache read ${fmtTok(u.cacheRead)} (${pct(u.cacheRead, inAll)} of input) · cache write ${fmtTok(u.cacheWrite5m + u.cacheWrite1h)} (1h ${fmtTok(u.cacheWrite1h)})${s.totals.noTranscriptContext ? ` · not counted: agents without a transcript (final context ${fmtTok(s.totals.noTranscriptContext)})` : ''}`);
    const models = Object.entries(s.totals.byModel).map(([k, v]) => `${shortModel(k)} ${pct(totalTokens(v), s.totals.tokens)}`).join(' · ');
    L.push(`**Cost (est.):** $${fmtUsd(s.totals.usd)} — main $${fmtUsd(s.main.usd)} · subagents $${fmtUsd(s.totals.usd - (s.main.usd ?? 0))} · models: ${models}${s.totals.unknownModels.length ? ` · no price: ${s.totals.unknownModels.join(', ')}` : ''}`);
    if (rp?.acCount) L.push(`**Per requirement:** ${fmtTok(Math.round(s.totals.tokens / rp.acCount))} tok · $${fmtUsd(s.totals.usd / rp.acCount)} per AC (${rp.acCount} AC, ${rp.reqCount} AC/NFR/C/U — from ${rp.idsFrom})`);
    L.push('');
    L.push('| # | Agent | ← | Model | Start | Dur | Tokens | In · Out · CR · CW | $ | Tools | Err | Rep | Chk ✗ | Report |');
    L.push('|---|-------|---|-------|-------|-----|--------|--------------------|---|-------|-----|-----|-------|--------|');
    L.push(`| 0 | main | — | ${shortModel(s.main.model)} | ${hhmm(ss.first)} | ${fmtDur(ss.wallMs)} | ${fmtTok(s.main.tokens)} | ${fmtTok(s.main.usage.input)} · ${fmtTok(s.main.usage.output)} · ${fmtTok(s.main.usage.cacheRead)} · ${fmtTok(s.main.usage.cacheWrite5m + s.main.usage.cacheWrite1h)} | ${fmtUsd(s.main.usd)} | ${s.main.toolCalls} | ${s.main.errors} | ${s.main.repeats} | ${chk(s.main)} | — |`);
    for (const [i, a] of s.agents.entries()) {
      const u2 = a.usage;
      const flags = a.final ? [...(a.final.status ? [a.final.status] : []), `${a.final.lines}L${a.final.lines > REPORT_CAP ? '!' : ''}`, ...Object.entries(a.final.mentions).map(([k, v]) => `${k}×${v}`)].join(' ') : '—';
      L.push(`| ${i + 1} | ${'↳'.repeat(Math.max(0, a.depth - 1))}${a.label}${a.background ? ' (bg)' : ''}${a.fixRound ? ' (fix)' : ''} | ${a.parent}${a.unlinked ? '?' : ''} | ${shortModel(a.model)} | ${hhmm(a.start)} | ${fmtDur(a.durationMs)} | ${a.tokens != null ? fmtTok(a.tokens) : a.finalContext != null ? `ctx ${fmtTok(a.finalContext)}` : '—'} | ${u2 ? `${fmtTok(u2.input)} · ${fmtTok(u2.output)} · ${fmtTok(u2.cacheRead)} · ${fmtTok(u2.cacheWrite5m + u2.cacheWrite1h)}` : '—'} | ${fmtUsd(a.usd)} | ${a.toolCalls ?? '—'} | ${a.errors}${a.hookBlocks ? ` (hook ${a.hookBlocks})` : ''} | ${a.repeats} | ${chk(a)} | ${flags} |`);
    }
    L.push('');
    const toolTotals = {};
    for (const t of [s.main.tools, ...s.agents.map((a) => a.tools)]) for (const [k, v] of Object.entries(t)) {
      const e = (toolTotals[k] ??= { calls: 0, errors: 0 });
      e.calls += v.calls;
      e.errors += v.errors;
    }
    L.push(`**Tools:** ${Object.entries(toolTotals).sort((a, b) => b[1].calls - a[1].calls).slice(0, 10).map(([k, v]) => `${k} ${v.calls}${v.errors ? ` (✗${v.errors})` : ''}`).join(' · ') || 'none'}`);
    L.push(`**Parallel waves:** ${s.waves.length ? s.waves.map((w) => `[${w.agents.join(' ∥ ')}] from ${w.parent}`).join(' · ') : 'none'} · fix-round waves ${s.fixRounds}`);
    L.push(`**Briefs:** ${s.briefs.count} · ~${fmtTok(s.briefs.tokens)} tok · repeated lines ${s.briefs.dupLines} (~${fmtTok(s.briefs.dupTokens)} tok)${s.briefs.groups.length ? ` — ${s.briefs.groups.slice(0, 3).map((g) => `${g.agents.join(' + ')}: ${g.lines} lines ~${fmtTok(g.tokens)}`).join('; ')}` : ''}`);
    L.push(`**Read by ≥2 agents:** ${s.sharedReads.length ? s.sharedReads.slice(0, 5).map((r) => `${r.what} (${r.agents.length} agents, ${r.count}×)`).join(' · ') : 'none'}${s.outsideReads ? ` · reads outside the repo ${s.outsideReads}` : ''}`);
    L.push(`**Same command in ≥2 agents:** ${s.sharedCommands.length ? s.sharedCommands.slice(0, 4).map((c) => `\`${c.what}\` (${c.agents.length} agents, ${c.count}×)`).join(' · ') : 'none'}`);
    if (s.concurrentWrites.length) L.push(`**Parallel writes to one file:** ${s.concurrentWrites.map((w) => `${w.agents.join(' ∥ ')}: ${w.paths.slice(0, 3).join(', ')}`).join(' · ')}`);
    const clean = s.agents.filter((a) => a.transcript && !a.errors && !a.repeats && !a.failedChecks && a.final?.status !== 'BLOCKED' &&!(a.final && a.final.lines > REPORT_CAP));
    L.push(`**Went cleanly:** ${clean.length ? clean.map((a) => a.label).join(', ') : 'none'}`);
  }
  if (rp) {
    const r = rp.result;
    L.push('');
    L.push(`**/run-plan ${rp.nnn ?? '?'}:** groups ${rp.groups ?? '—'} (${rp.parallel ? 'parallel' : 'sequential'}) · packages ${rp.packages.join(', ') || '—'} · spec ${rp.ids.AC} AC · ${rp.ids.NFR} NFR · ${rp.ids.C} C · ${rp.ids.U} U${rp.planIds ? ` · plan §13 ${rp.planIds.AC} AC · ${rp.planIds.NFR} NFR · ${rp.planIds.C} C · ${rp.planIds.U} U` : ''} · check runs ${rp.checkRuns} (with NEW failures ${rp.runsWithNew}, NEW ${rp.newTotal}) · fix rounds ${rp.fixRounds}`);
    const num = (v) => v ?? '—'; // a count the summary does not give is "—", not NaN
    L.push(r ? `**Result:** ${r.status ?? '—'}${r.manualPending ? ' (manual pending)' : ''} — PASS ${num(r.pass)} · PARTIAL ${num(r.partial)} · MISSING ${num(r.missing)}${r.manual ? ` · MANUAL ${r.manual}` : ''} · open findings ${num(r.openFindings)} · rounds ${num(r.rounds)}/${num(r.roundsMax)}` : '**Result:** no summary.md yet');
  }
  L.push('');
  L.push('**Suggestion candidates:**');
  for (const x of suggestions.slice(0, 8)) L.push(`- ${x.id} [${x.kind}] ${x.text}`);
  if (!suggestions.length) L.push('- none from the rules — judge from the run itself');
  return L.join('\n');
}

/** Ledger row; {feature} and {actions} are filled in by the orchestrator. */
export function ledgerRow({ s, rp, sessionId, date }) {
  const u = s?.totals?.usage;
  const tokens = s ? `${fmtTok(s.totals.tokens)} (in ${fmtTok(u.input)} · out ${fmtTok(u.output)} · cr ${fmtTok(u.cacheRead)} · cw ${fmtTok(u.cacheWrite5m + u.cacheWrite1h)})` : '—';
  const agents = s ? `${s.session.agents}${s.session.nested ? ` (${s.session.nested} nested)` : ''}` : '—';
  const time = s ? `${fmtDur(s.session.wallMs)} / ${fmtDur(s.session.activeMs)}` : '—';
  const rounds = rp ? rp.fixRounds : s ? s.fixRounds : '—';
  return `| ${date} | {feature} | ${sessionId ? String(sessionId).slice(0, 8) : '—'} | ${agents} | ${tokens} | ${s ? `$${fmtUsd(s.totals.usd)}` : '—'} | ${time} | ${rounds} | {actions} |`;
}
