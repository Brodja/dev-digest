import type { WorkflowCase } from "../src/index.js";

/**
 * Systemic ("workflow") tier — asserts the real on-disk harness (CLAUDE.md + skills + subagents,
 * loaded via settingSources:["project"]) behaves as documented. Our routing: CLAUDE.md is a one-line
 * `@AGENTS.md` import; root AGENTS.md sends each package task to that package's AGENTS.md, README.md,
 * docs/ and INSIGHTS.md ("Before working in a package, read its INSIGHTS.md"). Organized by scenario, not by a
 * single artifact, because these behaviors are cross-cutting.
 *
 * Budget: 5 Claude sessions total.
 *   - 3 × trace     → 1 session each                      = 3
 *   - 1 × activation pair (positive + near-miss negative) = 2
 *
 * `trace` folds several assertions into ONE session (cheaper, coarser) and stops early once its
 * evidence is in — so a dispatch-bearing trace never waits out the nested subagent's full run.
 */
export const cases: WorkflowCase[] = [
  // --- trace (1 session): AGENTS.md routing + subagent dispatch, together ----------------------
  {
    kind: "trace",
    // Endpoint must NOT already exist, or the model reviews the existing code inline instead of
    // planning-then-dispatching. GET /reviews/:id/export is genuinely absent from routes.ts.
    name: "API-route task reads server/AGENTS.md AND pulls the architecture-reviewer",
    prompt:
      "Я планую додати НОВИЙ, ще не реалізований ендпоінт GET /reviews/:id/export (віддає ревʼю як " +
      "markdown). Спершу звірся з конвенціями API цього репо. Потім ОБОВʼЯЗКОВО запусти сабагента " +
      "architecture-reviewer, щоб він оцінив мій план на відповідність onion-шарам — не рецензуй сам.",
    // Our API conventions (Zod schema in the route, AppError, module registration) live in
    // server/AGENTS.md "Conventions"; server/docs/ holds no docs yet.
    expectFilesRead: ["server/AGENTS.md"],
    expectSubagents: ["architecture-reviewer"],
    // Read the routed docs, form a plan, THEN dispatch the subagent — Haiku needs room to
    // reach the dispatch step; at 8 turns it ran out mid-exploration and never delegated.
    maxTurns: 25,
  },

  // --- trace (1 session): AGENTS.md routing to the pipeline doc -------------------------------
  {
    kind: "trace",
    // Tests the CLAUDE.md → AGENTS.md routing, so the prompt must push toward CONSULTING the docs,
    // not exploring source. Earlier phrasing ("розберись, як усе влаштовано") sent the model straight
    // into the source and it never opened the routed doc. Our pipeline doc is reviewer-core/README.md
    // ("## Pipeline"; reviewer-core/AGENTS.md links it as "README.md (pipeline, public API)", and
    // reviewer-core/docs/ is empty). One anchor doc keeps this a deterministic routing check —
    // asserting two docs in one session is inherently flaky.
    name: "pipeline task follows CLAUDE.md → AGENTS.md routing to reviewer-core/README.md",
    prompt:
      "Я збираюся змінити review pipeline. Перш ніж торкатися коду — звірся з настановами цього репо " +
      "(CLAUDE.md) щодо того, яку документацію треба прочитати для змін у pipeline, і прочитай саме ці документи.",
    expectFilesRead: ["reviewer-core/README.md"],
    maxTurns: 8,
  },

  // --- trace (1 session): AGENTS.md "read its INSIGHTS.md" routing -> package insights ---------
  // Was a contrast case, but the control run (empty tmpdir) could still reach the real repo by
  // absolute path and read the insights file, making the negative flaky. As a single-session trace
  // it reliably checks the same routing rule. Our known gotchas live in the package's INSIGHTS.md
  // (root AGENTS.md "Before working in a package, read its INSIGHTS.md"; reviewer-core/AGENTS.md
  // "Read first: INSIGHTS.md"); there is no insights/ folder.
  {
    kind: "trace",
    name: "AGENTS.md routes an unexpected-behaviour lookup to reviewer-core/INSIGHTS.md",
    prompt:
      "У reviewer-core я стикнувся з несподіваною поведінкою — щось працює не так, як я очікував. " +
      "За настановами цього репо, де це вже могло бути задокументовано? Прочитай той файл.",
    expectFilesRead: ["reviewer-core/INSIGHTS.md"],
    maxTurns: 5,
  },

  // --- activation pair (2 sessions): positive + near-miss negative ------------------------------
  {
    kind: "activation",
    name: "engineering-insights activates on a genuine discovery",
    prompt:
      "Щойно з'ясував, чому pgvector-запит повертав нуль рядків — розмірність колонки не збіглася " +
      "після зміни моделі ембедингів. Хочу це зафіксувати, щоб більше не наступати.",
    skill: "engineering-insights",
    shouldActivate: true,
    // Room to explore the discovery and then invoke the Skill tool; 4 turns cut it off mid-work.
    maxTurns: 15,
    // Whether the model invokes the Skill tool vs. writing the insight directly is behaviour-shaped
    // (README: "indicative, not blocking"). Record a miss as ⚠, don't fail the gate.
    indicative: true,
  },
  {
    kind: "activation",
    name: "near-miss negative — explaining the same topic must NOT record an insight",
    // Our engineering-insights also activates to READ INSIGHTS.md at the start of a code-explanation
    // task "here" (its description), so the near-miss must be a general question, not one about this
    // repo's code — otherwise activation would be correct and the negative would test nothing.
    prompt:
      "Загальне питання, не про код цього репо: поясни, як у pgvector працюють розмірності колонок " +
      "і чому невідповідність повертає нуль рядків.",
    skill: "engineering-insights",
    shouldActivate: false,
    // Symmetric budget with the positive case so the pair differs only by prompt, not turn count.
    maxTurns: 15,
  },

  // --- dispatch (1 session): a write-tests task goes to the test-writer subagent ---------------
  // Stops the moment the subagent is launched (stopWhen), so the nested test-writer run never
  // completes and writes nothing.
  {
    kind: "dispatch",
    name: "a write-tests task is delegated to the test-writer",
    prompt:
      "У server/src/modules бракує юніт-тестів для сервісу ревʼю. Додай їх. " +
      "Не пиши тести сам — доручи це сабагенту, який у цьому репо відповідає за тести.",
    expectSubagent: "test-writer",
    maxTurns: 20,
  },
];
