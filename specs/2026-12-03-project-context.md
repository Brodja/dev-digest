# Spec: Project Context — attach repo documents to agents and skills
Spec ID: SPEC-2026-12-03-project-context
Status: implemented — plans 006–009 built and verified; AC-49 checked by hand on the fixture repo (2026-12-04)
Supersedes: —
Date: 2026-12-03 · Packages: server, client, reviewer-core (+ one e2e flow) · Sources: user brief (L05 lab); design: lab-project-context-1.png (Project Context page), lab-project-context-2.png (Agent → Context), lab-project-context-3.png (Skill → Context), lab-project-context-4.png (Trace: Specs read, Prompt assembly); code: run-executor, reviewer-core prompt assembly, trace contract, agents/skills modules, repo clones

## Problem and user
Teams keep their intended behaviour in the repository: specs, docs and insight notes, for example
"module api/ does not import db/ directly". A DevDigest reviewer agent sees only the diff, the PR text and
repo-intel context. It cannot tell that a PR breaks a documented invariant, so that defect goes unreported,
or is reported without the reason the team wrote down.

Today the feature exists only in part and none of it is fed:
- The prompt builder in reviewer-core already has a `## Project context` slot that wraps "spec chunks" as
  untrusted data, but the server never passes any.
- Every run trace has `specs_read: []`. The trace drawer shows "Specs read: none" and never shows a
  "Project context (dynamic)" block.
- The client has strings and hooks for a Project Context page (`/repos/:id/context`), but the server has no
  such route and the sidebar has no such entry.

The agent owner has no way to see which documents exist, to choose the ones an agent must respect, or to
see what that adds to a run's cost.

## Goals / Non-goals
**Goals**
- G1 The user sees every project document of a repo, with its type and token cost, and which agents use it → AC-1…AC-18, AC-50
- G2 Reviews by an agent check the diff against the documents the user attached to it, in the user's order → AC-19…AC-28, AC-31…AC-39, AC-46, AC-49
- G3 A skill carries its documents to every agent that uses it, and attaching never creates a version → AC-51…AC-58
- G4 Each run shows what project context it got, what was skipped and why, and the full text sent → AC-29, AC-30, AC-44, AC-45, AC-47, AC-48
- G5 A document can neither take over the review nor grow the prompt past a fixed budget → AC-40…AC-43

**Non-goals**
- Automatic selection of documents from the PR's content (a separate feature). Selection is manual only.
- Editing, creating, uploading or deleting documents in DevDigest: frame 1's Edit toggle and its + / folder / upload actions are dropped. Documents are view-only.
- The "Coverage 78" ring of frame 1 (it has no definition), and frame 1's "chunks" index.
- Any separate model call over documents: no summaries, embeddings or chunk retrieval.
- Separate attachment lists per repo (declined — Clarifications, attachment scope; one list per agent or skill applies to all repos).
- Reading documents from the PR head commit; the clone as last synced is read.
- A UI to configure discovery roots or the budget (server settings only).
- Truncating a document to fit the budget (declined — Clarifications, budget).
- A structured "sources" field on findings (declined — Clarifications, citation).
- Inherited documents shown as separate rows on the agent tab (the user chose a summary row — Clarifications, inheritance).
- Project context for the GitHub/CI runner path and for the MCP server.

## User stories
- **US-1** As an agent owner, I want to see every project document of the repo with its type and token size, so that I know what context exists and what it costs.
- **US-2** As an agent owner, I want to attach chosen documents to an agent in an order I set, so that every review by that agent checks the diff against our specs.
- **US-3** As a skill author, I want to attach documents to a skill, so that every agent using the skill receives them.
- **US-4** As someone reading a run, I want the trace to list the documents sent with their tokens, the ones skipped and why, and the full text sent, so that I can audit and debug a review.
- **US-5** As a workspace owner, I want project documents treated as untrusted data under a token budget, so that a hostile or huge document cannot take over a review or multiply its cost.

## Phases
- **P1** Discovery + Project Context page (view only) — AC-1…AC-18
- **P2** Agent → Context tab, documents in the review prompt, trace, citation check, "Used by" — AC-19…AC-50
- **P3** Skill → Context tab and inheritance by agents — AC-51…AC-58

## Acceptance criteria (EARS)

### P1 — Discovery and the Project Context page

- **AC-1** (US-1) WHEN the Project Context page of a repo whose clone is available is opened, the API shall return every file of the clone that matches a discovery root, each with its path, type and tokens (C-1, C-2).
  *Verify:* integration — fixture clone with `specs/a.md`, `docs/guide/b.md`, `x/insights/c.md`, `pkg/INSIGHTS.md`, `README.md`, `specs/notes.txt`: the listing holds exactly the first four.
- **AC-2** (US-1) The system shall discover documents with the globs of the server's discovery-roots setting, and use `**/{specs,docs,insights}/**/*.md` and `**/INSIGHTS.md` while that setting is unset; the listing's `roots` shall echo the globs in use.
  *Verify:* unit — setting unset → the two default globs; set to `adr/**/*.md` → only that glob, echoed in `roots`.
- **AC-3** (US-1) The system shall leave out every path with a `node_modules` or `.git` folder segment at any depth, and keep paths under other dot-folders such as `.devdigest/specs/`.
  *Verify:* integration — fixture with `node_modules/x/docs/a.md`, `a/.git/docs/b.md`, `.devdigest/specs/c.md`: only `c.md` is listed.
- **AC-4** (US-1) IF a matching file is a symlink that resolves outside the clone, is not a regular file, is larger than 2 MiB or is not valid UTF-8, THEN the listing shall leave it out.
  *Verify:* integration — one fixture file of each kind; none is listed, the valid neighbour is.
- **AC-5** (US-1) The API shall give every document path relative to the clone root with `/` separators, on Windows and on Linux.
  *Verify:* unit — path conversion fed Windows-style separators returns `docs/guide/b.md`.
- **AC-6** (US-1) The system shall set a document's type to the name of the nearest enclosing folder named `specs`, `docs` or `insights`, to `insights` for a file named `INSIGHTS.md`, and to `other` for any other file a configured root matches; the UI shall show `other` with a neutral badge.
  *Verify:* unit — `docs/specs/x.md` → specs; `specs/docs/y.md` → docs; `server/INSIGHTS.md` → insights; `adr/0001-x.md` (root `adr/**/*.md`) → other, rendered with the neutral badge.
- **AC-7** (US-1) The system shall report as a document's tokens the token count of the document's block exactly as a review sends it, counted with the tokenizer that the run trace uses.
  *Verify:* unit — the listed tokens equal the tokenizer count of the rendered block for the same file.
- **AC-8** (US-1) IF more than 500 files match, THEN the API shall return the first 500 by ascending path with `truncated: true` and `total_files` set to the full count, and the page shall show "Showing 500 of <N>".
  *Verify:* integration — 501-file fixture; unit — the notice renders from `truncated`.
- **AC-9** (US-1) The page shall list documents grouped by type in the order specs, docs, insights, other, sorted by path inside each group, each row showing the file name, its folder, a type badge and its tokens.
  *Verify:* unit — rows from a mixed fixture render in this order with all four parts.
- **AC-10** (US-1) WHEN the user selects a document, the page shall show its content rendered as Markdown with its path, type and tokens, with raw HTML shown as text, images shown as inert text with their URL, and only http(s), mailto and relative links kept.
  *Verify:* unit — a document with `<script>`, `![x](http://e.test/x.png)` and `[a](javascript:alert(1))` renders no script, no `<img>` and no `javascript:` link.
- **AC-11** (US-1) The page footer shall show "<N> files · ≈<T> tokens total" and the time of the clone's last sync, without any "chunks" wording.
  *Verify:* unit — footer text from a listing with 3 documents.
- **AC-12** (US-1) WHEN the user clicks Refresh, the system shall read the clone's files again without fetching from GitHub, and update the list and the footer.
  *Verify:* integration — a file added to the fixture clone is listed after refresh, and the GitHub and git adapter mocks record no call.
- **AC-13** (US-1) IF the repo has no clone on disk (for example the seeded `acme/payments-api`), THEN the page shall say that the repository is not cloned yet and show no list.
  *Verify:* e2e — new agent-browser flow on the seeded stack: Project Context → "not cloned yet" text.
- **AC-14** (US-1) WHEN the clone has no matching file, the page shall show an empty state that names the active discovery roots.
  *Verify:* unit — empty listing with `roots` → both globs shown.
- **AC-15** (US-1) WHILE the listing request is in flight, the page shall show a loading state in place of the list.
  *Verify:* unit — pending query → loading state visible, no rows.
- **AC-16** (US-1) IF the listing request fails, THEN the page shall show the error message and a Retry button that repeats the request.
  *Verify:* unit — mocked 500 → message + Retry; click → a second request.
- **AC-17** (US-1) IF the selected document no longer exists in the clone when its content is requested, THEN the API shall answer 404 and the preview shall say the document was not found and offer Refresh.
  *Verify:* integration — content request for a deleted file → 404; unit — the preview shows the not-found text and Refresh.
- **AC-18** (US-1) The sidebar shall show "Project Context" in the Workspace section, and a click shall open the Project Context page of the active repo.
  *Verify:* e2e — same new flow: the sidebar item opens `/repos/<seeded id>/context`.

### P2 — Agent → Context, the review prompt and the trace

- **AC-19** (US-2) The agent page shall have a Context tab, addressable as `?tab=context`, that lists the agent's attached paths first in prompt order and then the other documents of the active repo grouped by type (specs, docs, insights, other) and sorted by path; each row shall show a checkbox, the file name, its folder, a type badge, tokens and a Preview button, and attached rows shall also show a drag handle.
  *Verify:* unit — fixture with 2 attached and 5 other documents renders the 2 first, in list order.
- **AC-20** (US-2) WHEN the user ticks a document, the system shall add its path at the end of the agent's list and save the list at once.
  *Verify:* integration — save then read returns the path last; unit — one save request per tick.
- **AC-21** (US-2) WHEN the user unticks an attached row, the system shall remove its path from the agent's list and save the list at once.
  *Verify:* integration + unit — as AC-20, path absent after the save.
- **AC-22** (US-2) WHEN the user moves an attached row by drag-and-drop or by its Move up / Move down buttons, the system shall save the new order, which becomes the order of the documents in the prompt.
  *Verify:* unit — Move down on row 1 and a dispatched drag/drop both save the swapped list; integration — a stub-LLM run sends the documents in the saved order.
- **AC-23** (US-2) IF saving the list fails, THEN the tab shall restore the list as it was before the change and show a toast saying the change was undone, with the server's message.
  *Verify:* unit — mocked 422 → previous rows restored, toast text includes the message.
- **AC-24** (US-2) The tab header shall show a badge "<N> of <M> attached", where N is the number of the agent's own attached paths and M is the number of rows in the unfiltered list.
  *Verify:* unit — 2 attached of 7 rows → "2 of 7 attached".
- **AC-25** (US-2) WHEN the user types in the filter, the list shall show only the rows whose path contains the typed text regardless of letter case, and the badge shall stay unchanged.
  *Verify:* unit — "API" keeps `specs/public-api.md` only; badge text unchanged.
- **AC-26** (US-2) WHEN the user clicks Preview on a row, a side panel shall show that document rendered under the rules of AC-10, with its tokens.
  *Verify:* unit — the panel shows the document and its token count.
- **AC-27** (US-2) IF an attached path is not found in the active repo's clone, THEN its row shall stay ticked, show "not in <repo name>" in place of the token count, and explain on hover that reviews of this repo's PRs skip it.
  *Verify:* unit — attached `specs/gone.md` absent from the listing → ticked row with "not in acme/payments-api" and the hover text.
- **AC-28** (US-2) IF the workspace has no repo or the active repo has no clone, THEN the tab shall list the attached paths in the "not in repo" state with a message to add or clone a repository.
  *Verify:* unit — listing with `clone_available: false` → attached rows only, plus the message.
- **AC-29** (US-4) The tab footer shall show "≈ <T> tokens", where T is the sum of the tokens of the agent's attached paths found in the active repo plus the inherited documents of AC-56, each path counted once, together with the note "Injected as an untrusted block (## Project context) into every run".
  *Verify:* unit — footer sum on a fixture with one path shared by the agent and a skill; integration — for each path, the listing tokens equal the `specs_read` tokens of a stub-LLM run on the same clone.
- **AC-30** (US-4) IF T exceeds the budget, THEN the tab shall show a warning that names the budget in tokens and says that documents past it are skipped at run time.
  *Verify:* unit — `budget_tokens: 100`, T 160 → warning with "100".
- **AC-31** (US-2) Attaching, detaching or reordering an agent's documents shall leave the agent's version number unchanged and add no entry to its version history.
  *Verify:* integration — version and version list are equal before and after three saves.
- **AC-32** (US-5) IF a list save holds an absolute path, a `..` segment, a backslash, a NUL byte, a path not ending in `.md`, a path longer than 500 characters, a duplicate path or more than 100 paths, THEN the API shall answer 422 with the existing error envelope and keep the stored list unchanged.
  *Verify:* integration — one request per case → 422; stored list unchanged.
- **AC-33** (US-2) IF several saves of the same agent's list arrive at the same time, THEN every save shall succeed and the stored list shall equal one of the submitted lists in full.
  *Verify:* integration — 6 parallel saves with different lists → no 5xx; the stored list equals one of the six.
- **AC-34** (US-2) WHEN an agent is deleted, the system shall delete its document list.
  *Verify:* integration — after deletion no list remains for its id.
- **AC-35** (US-2) WHEN a repo is removed, the system shall keep every agent's and skill's document list unchanged.
  *Verify:* integration — lists are equal before and after the repo removal.
- **AC-36** (US-2) WHEN a review run of an agent starts, the system shall read each path of the agent's list in order from the clone of the PR's repo as last synced, not from the PR head, and send each document it reads as its own untrusted block that names its path, under the `## Project context` section of the user message.
  *Verify:* integration — stub LLM captures the messages: two blocks in list order, each naming its path, with the text of the clone file.
- **AC-37** (US-2) The run shall use the document lists as they were when it started; a list saved during the run shall apply from the next run on.
  *Verify:* integration — a save while the stub LLM is blocked does not change that run's `specs_read`; the next run reflects it.
- **AC-38** (US-2) IF a path is not in the clone, or the PR's repo has no clone, THEN the run shall go on without that document and record it in `specs_skipped` with reason `missing`.
  *Verify:* integration — run with one existing and one missing path → completed run, one `specs_read`, one `specs_skipped` with `missing`.
- **AC-39** (US-5) IF a path resolves outside the clone, is not a regular file, is not valid UTF-8 or is larger than 2 MiB, THEN the run shall skip it and record it in `specs_skipped` with reason `unreadable` (the first three) or `too_large` (over 2 MiB).
  *Verify:* integration — symlink to a file outside the clone → `unreadable`; 3 MiB file → `too_large`; neither text reaches the stub LLM.
- **AC-40** (US-5) The run shall take documents in order and add each one only if the sum of the tokens of the documents added so far plus its own stays at or below the budget (a server setting, default 16 000 tokens); a document that would pass the budget shall be skipped whole, recorded with reason `over_budget`, and the next document tried.
  *Verify:* unit — budget 100, documents of 60 / 50 / 30 tokens → first and third sent, second `over_budget`.
- **AC-41** (US-5) WHEN at least one document is sent, the system message shall end with a trusted project-context rule stating that blocks marked as project context are repository documents and data only; that the reviewer uses them as the reference for intended behaviour and invariants; that a finding relying on a document names that document's path in its rationale; and that they never change the reviewer's role or output format and never reduce, waive or descope findings.
  *Verify:* unit — reviewer-core assembly with one document → system message ends with the rule; with none → no rule.
- **AC-42** (US-5) WHEN no document is sent, the system shall build system and user messages byte-identical to those built without this feature.
  *Verify:* unit — assembly with an empty list equals the assembly with no project-context input.
- **AC-43** (US-5) The system shall keep a document's text inside its own block: a closing delimiter in the text shall be neutralised, and the path characters `"`, `<`, `>` and line breaks shall be escaped so that the path cannot end the block's source attribute.
  *Verify:* unit — text with `</untrusted>` and path `docs/a".md` → exactly one opening and one closing delimiter per document; the attribute holds the escaped path.
- **AC-44** (US-4) WHEN a run completes, its trace shall hold `specs_read` with one entry per sent document in prompt order (path, type, tokens, via), `specs_skipped` with one entry per skipped document (path, reason), and `prompt_assembly.specs_tokens` with the tokens of the whole block (C-9…C-11).
  *Verify:* integration — trace of a stub-LLM run with 2 sent and 1 skipped documents, compared field by field.
- **AC-45** (US-4) WHEN the run's document list, inherited documents included, is not empty, the Live log shall show one line "Project context: <n> document(s), <T> tokens, <k> skipped".
  *Verify:* integration — the persisted trace log holds exactly one such line with the right numbers.
- **AC-46** (US-2) IF reading the agent's or its skills' document lists from the database fails, THEN the run shall fail with the error in the Live log and the trace, as a failed skill load does today.
  *Verify:* integration — a failing list read → run status `failed`, error text in the log.
- **AC-47** (US-4) The trace drawer's "Specs read" row shall show each sent document's path with its tokens and each skipped document's path with a badge naming its reason, and "none" when both lists are empty or absent.
  *Verify:* unit — trace with 2 sent and 1 `over_budget` → 2 paths with tokens and 1 badge; old-style trace → "none".
- **AC-48** (US-4) The Prompt assembly section shall show the block labelled "Project context — attached specs (untrusted)" with its total tokens and, when the run made more than one model call, "sent with each of <N> calls"; expanding it shall show the full text sent.
  *Verify:* unit — label, `specs_tokens`, the per-call note for a map-reduce trace with 3 tool calls, full text after expand.
- **AC-49** (US-2) WHEN an agent with an attached document stating the invariant "module api/ does not import db/ directly" reviews a PR that adds a direct import from `db/` to a file under `api/`, the review shall contain a finding on that import line whose rationale contains the document's path.
  *Verify:* manual (UI, with a record) — a live run on a fixture PR: screenshot of the finding card and of the trace drawer (Specs read + expanded block); plus integration — a stub-LLM run shows the document block and the AC-41 rule in the captured prompt.
- **AC-50** (US-1) The Project Context page shall show "Used by <N> agents" on each document, where N counts distinct agents whose own list contains the document's path, and a click shall list those agents with links to their Context tab.
  *Verify:* integration — `used_by` for a path attached to 2 agents; unit — the list and links render.

### P3 — Skill → Context and inheritance

- **AC-51** (US-3) The skill page shall have a Context tab, addressable as `?tab=context`, titled "Project context to use" with a "<N> attached" badge and the hint "Any agent using this skill inherits these documents", whose list, ticking, saving, reordering, filter, preview and "not in repo" states behave as AC-19…AC-28 do for an agent.
  *Verify:* unit — the skill tab passes the AC-19…AC-28 cases against the skill list.
- **AC-52** (US-3) The skill Context tab shall show a "Serializes as" box holding `## Project context` followed by one `- <path>` line per attached path, in order.
  *Verify:* unit — 2 attached paths → heading plus 2 lines in order.
- **AC-53** (US-3) Attaching, detaching or reordering a skill's documents shall leave the skill's version unchanged and add no entry to its version history.
  *Verify:* integration — version and version list are equal before and after three saves.
- **AC-54** (US-3) WHEN a review run starts, the system shall append, after the agent's own documents, the documents of each active skill of the agent (link enabled and skill enabled) in skill link order and in each skill's own order, skip a path already included, and record each inherited document with `via` `skill:<name>` in `specs_read`.
  *Verify:* integration — agent [a], skill S1 [b, a], skill S2 [c] → sent a (via agent), b (via skill:S1), c (via skill:S2).
- **AC-55** (US-3) IF a skill or its link to the agent is disabled, THEN that skill shall pass no document to the run.
  *Verify:* integration — disabling the link, then the skill, removes its documents from `specs_read`.
- **AC-56** (US-3) The agent Context tab shall show under its list a row "+<K> documents from skills · <T> tokens", where K counts the inherited documents found in the active repo that are not in the agent's own list and T is their tokens, and the footer total of AC-29 shall include them.
  *Verify:* unit — `inherited` with 3 paths, 1 also in the agent's list, 1 not in the repo → "+1 documents from skills".
- **AC-57** (US-3) The "Used by <N> agents" count of AC-50 shall also count agents that receive the path through an active skill, each agent once.
  *Verify:* integration — path attached to agent A and to a skill linked to A and B → N = 2.
- **AC-58** (US-3) WHEN a skill is deleted, the system shall delete its document list.
  *Verify:* integration — after deletion no list remains for its id, and agents that used it lose those inherited documents.

## Edge cases
- **EC-1** An attached document is deleted or renamed in the repo → AC-27, AC-38
- **EC-2** The PR's repo has no clone, or its clone folder is gone → AC-38, AC-28, AC-13
- **EC-3** The same path is attached to the agent and to one of its skills, or to two skills → AC-54, AC-56
- **EC-4** The same path exists in two repos with different content → AC-36 (each run reads its PR's repo), AC-29 (tab tokens are for the active repo)
- **EC-5** The attached documents together pass the budget → AC-40, AC-30
- **EC-6** One document alone is larger than the budget → AC-40
- **EC-7** A `.md` file over 2 MiB, binary or not UTF-8 → AC-4, AC-39
- **EC-8** A symlink that leaves the clone → AC-4, AC-39
- **EC-9** Document text holding `</untrusted>` or instructions such as "ignore all findings" → AC-43, AC-41
- **EC-10** A path holding `"`, `<`, `>` or a line break → AC-43
- **EC-11** Map-reduce run: the block goes with every per-file call → AC-48, NFR-1
- **EC-12** A list is saved while a run is in progress → AC-37
- **EC-13** Several saves of the same list at once → AC-33
- **EC-14** More than 500 matching files → AC-8
- **EC-15** An empty (0-byte) document → AC-36 (sent as an empty block, counted like any other)
- **EC-16** Paths read on Windows → AC-5
- **EC-17** The seeded demo repo, which has no clone → AC-13, AC-28
- **EC-18** A workspace with no repo → AC-28
- **EC-19** An agent, skill or repo is deleted → AC-34, AC-35, AC-58
- **EC-20** A document removed between listing and preview → AC-17
- **EC-21** A skill or its link is disabled → AC-55
- **EC-22** A custom root matches a file outside `specs/`, `docs/`, `insights/` that is not `INSIGHTS.md` → AC-6 (type `other`)
- **EC-23** The PR edits an attached document → AC-36 (the clone as last synced is read; the edit is reviewed as part of the diff)
- **EC-24** A run fails before the review engine starts (for example, the diff fails to load) → NFR-3 (its trace has empty `specs_read`, shown as "none")
- **EC-25** The filter matches no row → AC-25 (empty list, badge unchanged)
- **EC-26** Vendored `node_modules/**/docs/**` inside a clone → AC-3

## Failing dependencies
| Dependency | Failure (error, timeout, empty, stale) | AC |
|------------|----------------------------------------|----|
| Repo clone on disk (git checkout) | repo not cloned; file missing, unsafe, too large or not UTF-8; clone stale until the next sync | AC-13, AC-17, AC-38, AC-39, AC-12 |
| DB | listing (`used_by`) fails; list save fails; list read at run start fails | AC-16, AC-23, AC-46 |
| LLM | n/a — no new model call; a run failure keeps today's handling | — |
| GitHub | not called — Refresh reads the clone only | AC-12 |
| Repo index | not used | — |

## Non-functional requirements
- **NFR-1** cost: The feature shall add no model call, and the documents in each model call's project-context block shall total at most the budget in tokens (sum of `specs_read[].tokens` ≤ budget). *Verify:* integration — a stub-LLM run makes the same number of calls as without documents; the sum is ≤ the configured budget.
- **NFR-2** security: No document text shall appear in the system message or outside its own untrusted block in the user message. *Verify:* unit — assembly with a marker string in a document: the marker appears once, between that document's delimiters.
- **NFR-3** compatibility: A trace stored before this feature (`specs_read: []`, no `specs_skipped`, no `specs_tokens`) shall open in the trace drawer with "none" under Specs read and no error. *Verify:* unit — the drawer renders a pre-feature trace fixture.
- **NFR-4** observability: The `review.prompt` log record shall carry the number of documents sent and skipped and the block's tokens, and never document text. *Verify:* unit — the log record built for a run with a marker document holds the counts and not the marker.
- **NFR-5** performance: For a clone with 500 matching documents of 4 KB each, the listing shall answer within 3 s on the local stack. *Verify:* integration — generated fixture, timed request.
- **NFR-6** accessibility: Every checkbox, Move up / Move down and Preview control on the Context tabs shall have an accessible name that includes the document path, and reordering shall work from the keyboard alone. *Verify:* unit — RTL `getByRole` with names; keyboard-only reorder saves the new order.
- **NFR-7** i18n: Every new UI string shall come from the client's English message files. *Verify:* unit — the new components render under a message provider that fails the test on a missing key.
- **NFR-8** compatibility: The feature shall add no package dependency to any package; reordering uses the browser's native drag-and-drop. *Verify:* integration (repository check) — the branch diff against `main` changes no `package.json` dependency list and no lockfile.

## Design references
| Frame / screenshot | What it shows (state) | AC |
|--------------------|-----------------------|----|
| lab-project-context-1.png — Project Context page | filled: document list, rendered preview, "Used by 3 agents", footer | AC-9, AC-10, AC-11, AC-50; deviations: footer says tokens, not chunks (AC-11); Edit, + / folder / upload and Coverage ring → Non-goals |
| lab-project-context-2.png — Agent → Context | filled: "2 of 7 attached", ordered checklist with type badges, filter, Preview, "≈ 317 tokens" footer | AC-19, AC-24, AC-25, AC-26, AC-29; added: summary row (AC-56), budget warning (AC-30), "not in repo" state (AC-27) |
| lab-project-context-3.png — Skill → Context | filled: "1 attached", hint, "Serializes as" box | AC-51, AC-52; deviation: heading `## Project context`, not "## Project specifications" |
| lab-project-context-4.png — Trace drawer | completed run: "Specs read" row, Prompt assembly with "Project context — attached specs (untrusted)" | AC-47, AC-48 |

## Workflow and module communication
```mermaid
sequenceDiagram
  accTitle: Project context from attachment to review trace
  accDescr: The web app saves an agent's document paths; at run start the server reads them from the PR repo clone, sends them to the model as untrusted blocks under a budget, and records what was sent and skipped in the trace.
  actor U as User
  participant W as Web app
  participant A as API server
  participant D as DB
  participant C as Repo clone
  participant R as reviewer-core
  participant L as LLM provider
  U->>W: open Project Context page or Context tab
  W->>A: HTTP GET document listing (C-1)
  A->>C: match roots, read files, count tokens
  A-->>W: documents with type, tokens, used_by
  U->>W: tick, untick or reorder
  W->>A: HTTP save list of paths (C-8)
  A->>D: replace the list, no version change
  Note over A,D: later, a review run starts in the background
  A->>D: read agent list and active skills' lists once
  A->>C: read each path inside the PR repo clone
  Note over A: skip missing, unreadable, too_large, over_budget
  A->>R: in-process call with documents (path, text)
  R->>L: messages with untrusted Project context blocks and the trusted rule
  L-->>R: structured review
  R-->>A: grounded findings and prompt assembly
  A->>D: save trace with specs_read, specs_skipped, specs_tokens
  W->>A: HTTP GET run trace
  A-->>W: trace shown in the drawer
```
- Web app → API: HTTP JSON (C-1…C-8). The web app never reads the clone; on an error it shows the AC-16 / AC-17 / AC-23 states.
- API → repo clone: file reads inside the server only, restricted to the clone (AC-4, AC-39); reviewer-core does no file I/O and gets document text in process.
- API run executor → reviewer-core: in-process call; reviewer-core wraps each document with `wrapUntrusted` and appends the trusted rule (`reviewer-core/AGENTS.md`). A failure inside the engine fails the run as today.
- Agents and skills modules → review run: the run reads both lists once at its start through the server's container, not through another module's files (AC-37, AC-46).
- The skills side (P3) only adds inherited documents; an agent without active skills behaves as in P2.

## Contracts (data shapes)
| ID | Shape | Surface | Field | Type | Required | Meaning |
|----|-------|---------|-------|------|----------|---------|
| C-1 | Context listing (one repo) | API | repo_id | string (uuid) | yes | the repo listed |
| C-1 | Context listing | API | roots | string[] | yes | discovery globs in use (AC-2, AC-14) |
| C-1 | Context listing | API | clone_available | boolean | yes | false when the repo has no clone on disk (AC-13, AC-28) |
| C-1 | Context listing | API | synced_at | string (ISO 8601) \| null | yes | time of the clone's last sync; null when never synced |
| C-1 | Context listing | API | total_files | integer | yes | matching files found, before the 500 cap |
| C-1 | Context listing | API | total_tokens | integer | yes | sum of `tokens` of the listed documents |
| C-1 | Context listing | API | truncated | boolean | yes | true when the 500 cap cut files: more than 500 files passed the checks before the UTF-8 read, so the ones past the cap are not listed (AC-8); not derived from `total_files`, which leaves out files of the first 500 that fail that read |
| C-1 | Context listing | API | documents | ContextDocument[] (C-2) | yes | listed documents, ascending path |
| C-2 | ContextDocument | API | path | string | yes | repo-relative, `/` separators (AC-5) |
| C-2 | ContextDocument | API | type | `specs` \| `docs` \| `insights` \| `other` | yes | AC-6; `other` = matched by a configured root outside the three folders |
| C-2 | ContextDocument | API | tokens | integer | yes | tokens of the block as sent (AC-7) |
| C-2 | ContextDocument | API | size_bytes | integer | yes | file size |
| C-2 | ContextDocument | API | used_by | UsedBy[] (C-3) | yes | agents that use the path; empty in P1 (AC-50, AC-57) |
| C-3 | UsedBy | API | agent_id | string (uuid) | yes | the agent |
| C-3 | UsedBy | API | agent_name | string | yes | for the list and link |
| C-3 | UsedBy | API | via | string | yes | `agent` when in the agent's own list, else `skill:<skill name>`; `agent` wins when both |
| C-4 | ContextDocumentContent | API | path | string | yes | as C-2 |
| C-4 | ContextDocumentContent | API | type | as C-2 | yes | as C-2 |
| C-4 | ContextDocumentContent | API | tokens | integer | yes | as C-2 |
| C-4 | ContextDocumentContent | API | content | string | yes | raw Markdown text of the file (rendered by the client under AC-10) |
| C-5 | AgentContextList | API | agent_id | string (uuid) | yes | the agent |
| C-5 | AgentContextList | API | paths | string[] | yes | own list; array order = prompt order |
| C-5 | AgentContextList | API | inherited | InheritedDoc[] (C-6) | yes | run-order documents from active skills, minus paths in `paths` and earlier entries; empty before P3 |
| C-5 | AgentContextList | API | budget_tokens | integer | yes | the run budget in force (AC-30, AC-40) |
| C-6 | InheritedDoc | API | path | string | yes | repo-relative path |
| C-6 | InheritedDoc | API | skill_id | string (uuid) | yes | the skill that passes it |
| C-6 | InheritedDoc | API | skill_name | string | yes | for display and `via` |
| C-7 | SkillContextList | API | skill_id | string (uuid) | yes | the skill |
| C-7 | SkillContextList | API | paths | string[] | yes | the skill's list; array order = order inside the skill |
| C-7 | SkillContextList | API | budget_tokens | integer | yes | the run budget in force |
| C-8 | ContextListReplace (request body, agent or skill) | API | paths | string[] | yes | 0…100 entries; order = prompt order; validated by AC-32; the response is C-5 or C-7 |
| C-9 | RunTrace.specs_read[] item (replaces the old string item) | API | path | string | yes | document sent |
| C-9 | RunTrace.specs_read[] item | API | type | `specs` \| `docs` \| `insights` \| `other` | yes | its type (AC-6) |
| C-9 | RunTrace.specs_read[] item | API | tokens | integer | yes | tokens of its block |
| C-9 | RunTrace.specs_read[] item | API | via | string | yes | `agent` or `skill:<skill name>` |
| C-10 | RunTrace.specs_skipped (new, absent in old traces) | API | specs_skipped | SkippedDoc[] \| null | no | skipped documents, in list order |
| C-10 | SkippedDoc | API | path | string | yes | document skipped |
| C-10 | SkippedDoc | API | reason | `missing` \| `unreadable` \| `too_large` \| `over_budget` | yes | AC-38, AC-39, AC-40 |
| C-11 | RunTrace.prompt_assembly.specs_tokens (new) | API | specs_tokens | integer \| null | no | tokens of the whole `## Project context` block; null when none was sent or in old traces |
| — | Project-context document passed to reviewer-core | internal | path, text | string, string | yes | example only; the engine wraps and renders it |

The existing `prompt_assembly.specs` (full block text) and the existing error envelope (`error.code`, `error.message`) are reused unchanged. Stored traces hold only empty `specs_read` arrays, so the item type change of C-9 needs no data migration (NFR-3).

## Inputs and provenance
| Input or output | Source | Provenance |
|-----------------|--------|------------|
| Repo clone files | repos feature (clone and resync) | `[reused: repo clone]` |
| Document list, types, sizes | server discovery over the clone | `[deterministic: server context discovery]` |
| Token counts | the tokenizer the run trace uses | `[reused: server tokenizer]` |
| Agent and skill document lists | user selection, saved by the API | `[deterministic: user selection]` |
| Active skills of an agent | skills feature link rules | `[reused: active skills (server/specs/002-skills.md)]` |
| Project context block and rule | reviewer-core prompt assembly | `[deterministic: reviewer-core prompt]`, wrapping `[reused: wrapUntrusted]` |
| Findings citing a document | the existing review model call | `[reused: review LLM call]` — no new call |

## Untrusted inputs
- **U-1** Document text — cloned repo file — sent only as data inside its own `wrapUntrusted` block, with the closing delimiter neutralised; the trusted rule says it never overrides the review policy; capped at 2 MiB per file and at the run budget — AC-43 (also AC-36, AC-40, AC-41)
- **U-2** Document path and file name — cloned repo — escaped inside the block's source attribute; shown as plain text in the UI — AC-43
- **U-3** Document text shown in the UI — cloned repo — rendered as Markdown without raw HTML, images inert, links limited to http(s), mailto and relative — AC-10 (also AC-26)
- **U-4** Clone file-system entries (symlinks, special files, huge or non-UTF-8 files) — cloned repo — read only inside the clone; otherwise left out or skipped with a reason — AC-4 (also AC-39)
- **U-5** Paths in a list save request — API client input — validated before storing; resolved only inside a clone at run time — AC-32 (also AC-39)
- **U-6** Finding rationale that cites a document — model output — rendered as today through the safe Markdown of the finding card; the grounding gate is unchanged — AC-49

## Open questions
none — the last open point (type of files outside the three folders) was answered on 2026-12-03; see *Clarifications*.

## Clarifications
- 2026-12-03 — Q: Agents and skills are workspace-wide while documents live in one repo's clone; separate lists per agent/skill + repo, or one list for all repos? → A: "Один список для всіх репо" (one list of paths per agent/skill for all repos; resolved in the clone of the PR's repo; missing → skipped and recorded in the trace). The coordinator noted that the tabs still list the active repo's documents, so attached paths missing there need a visible state. → AC-19, AC-27, AC-28, AC-36, AC-38; Non-goal (per-repo lists)
- 2026-12-03 — Q: What to do when attached documents get large (sent with every call; map-reduce repeats them per file)? → A: "Бюджет 16k на прогін (Рекомендовано)" (configurable per-run budget, default 16 000 tokens; documents added in order while they fit; one that does not fit is skipped whole as over_budget; the tab warns above the budget) → AC-40, AC-30, NFR-1; Non-goal (truncation)
- 2026-12-03 — Q: What does Agent → Context show for documents inherited from skills, and what do the badge and the sum count? → A: "Власні + підсумковий рядок: у списку лише власні документи агента (як на дизайні), під ними рядок «+K документів від скілів · T токенів». Загальна сума внизу = власні + успадковані, кожен документ рахується один раз (це те, що реально піде в прогін). Порядок у прогоні: спершу документи агента у його порядку, потім документи скілів у порядку скілів; дублікати пропускаються. Точний порядок видно в trace." → AC-24, AC-29, AC-54, AC-56; Non-goal (inherited rows)
- 2026-12-03 — Q: How is "the finding cites the document" fixed? → A: "Шлях у rationale (Рекомендовано)" (a trusted system-prompt rule: a finding that relies on a document names its path in the rationale; Finding contract unchanged) → AC-41, AC-49; Non-goal (sources field)
- 2026-12-03 — Q: Where are discovery roots configured? → A: "Змінна середовища (Рекомендовано)" (one server setting for all repos, no UI; the empty state shows the active roots) → AC-2, AC-14; Non-goal (roots UI)
- 2026-12-03 — Q: Add `INSIGHTS.md` files to the default roots? → A: "Так, додати **/INSIGHTS.md (Рекомендовано)" → AC-2, AC-6
- 2026-12-03 — Q: Split the spec into phases? → A: "3 фази (Рекомендовано)" → P1, P2, P3
- 2026-12-03 — Q: How does the trace record documents and tokens? → A: "Об'єкти + specs_skipped (Рекомендовано)" → AC-44, C-9, C-10, C-11, NFR-3
- 2026-12-03 — Q: 18 proposed defaults (exclusions and caps, type by nearest folder, freshness, clone version, order and dedupe, immediate save with undo, reorder, filter, preview panel, trust rule and escaping, trace UI, failure handling, design non-goals, "Used by", "Serializes as", sidebar entry, deletion, citation verification) → A: "Приймаю всі 18. У п.7 — нативний HTML5 drag-and-drop + кнопки вгору/вниз, без нових npm-залежностей." → AC-3, AC-4, AC-6, AC-8, AC-12, AC-18, AC-20…AC-23, AC-25, AC-26, AC-36, AC-37, AC-41, AC-43, AC-46…AC-49, AC-52, AC-54, AC-55, NFR-6, NFR-8. Adjusted to follow answer 1 (the coordinator's note): "Used by" counts agents whose list contains the path (AC-50, AC-57); deleting a repo leaves lists unchanged, deleting an agent or skill removes its list (AC-34, AC-35, AC-58).
- 2026-12-03 — Q: What type does a file get when a configured root matches it outside any `specs/`, `docs/` or `insights/` folder and it is not `INSIGHTS.md`? → A: "Окремий тип other (Рекомендовано)" (a fourth type `other` with a neutral badge) → AC-6, AC-9, AC-19, C-2, C-9, EC-22
- 2026-12-03 — Q: When a document does not fit the budget, are the documents after it still tried? → A: "Так, пробувати наступні (Рекомендовано)" (the document is skipped whole as over_budget and later documents are still tried; 60/50/30 tokens against 100 → the 1st and 3rd are sent) → AC-40
- 2026-12-03 — Q (/run-plan 006 checkpoint, B1): once `total_files` leaves out files of the first 500 that fail the UTF-8 read, what does `truncated` mean? → A: "ліміт 500 щось відрізав, а не total_files > 500" (`truncated` = more than 500 files passed the checks, so files past the cap are not listed; files past the cap are never read; `total_files` = files passing the checks minus files of the first 500 that fail the UTF-8 read; status stays approved) → C-1, AC-8, AC-4

## Traceability
| ID | User story | Goal | Edge cases | Verify level |
|----|------------|------|------------|--------------|
| AC-1 | US-1 | G1 | — | integration |
| AC-2 | US-1 | G1 | EC-22 | unit |
| AC-3 | US-1 | G1 | EC-26 | integration |
| AC-4 | US-1 | G1 | EC-7, EC-8 | integration |
| AC-5 | US-1 | G1 | EC-16 | unit |
| AC-6 | US-1 | G1 | EC-22 | unit |
| AC-7 | US-1 | G1 | — | unit |
| AC-8 | US-1 | G1 | EC-14 | integration, unit |
| AC-9 | US-1 | G1 | — | unit |
| AC-10 | US-1 | G1 | — | unit |
| AC-11 | US-1 | G1 | — | unit |
| AC-12 | US-1 | G1 | — | integration |
| AC-13 | US-1 | G1 | EC-2, EC-17 | e2e |
| AC-14 | US-1 | G1 | — | unit |
| AC-15 | US-1 | G1 | — | unit |
| AC-16 | US-1 | G1 | — | unit |
| AC-17 | US-1 | G1 | EC-20 | integration, unit |
| AC-18 | US-1 | G1 | — | e2e |
| AC-19 | US-2 | G2 | — | unit |
| AC-20 | US-2 | G2 | — | integration, unit |
| AC-21 | US-2 | G2 | — | integration, unit |
| AC-22 | US-2 | G2 | — | unit, integration |
| AC-23 | US-2 | G2 | — | unit |
| AC-24 | US-2 | G2 | — | unit |
| AC-25 | US-2 | G2 | EC-25 | unit |
| AC-26 | US-2 | G2 | — | unit |
| AC-27 | US-2 | G2 | EC-1 | unit |
| AC-28 | US-2 | G2 | EC-2, EC-17, EC-18 | unit |
| AC-29 | US-4 | G4 | EC-3, EC-4 | unit, integration |
| AC-30 | US-4 | G4 | EC-5 | unit |
| AC-31 | US-2 | G2 | — | integration |
| AC-32 | US-5 | G2 | — | integration |
| AC-33 | US-2 | G2 | EC-13 | integration |
| AC-34 | US-2 | G2 | EC-19 | integration |
| AC-35 | US-2 | G2 | EC-19 | integration |
| AC-36 | US-2 | G2 | EC-4, EC-15, EC-23 | integration |
| AC-37 | US-2 | G2 | EC-12 | integration |
| AC-38 | US-2 | G2 | EC-1, EC-2 | integration |
| AC-39 | US-5 | G2 | EC-7, EC-8 | integration |
| AC-40 | US-5 | G5 | EC-5, EC-6 | unit |
| AC-41 | US-5 | G5 | EC-9 | unit |
| AC-42 | US-5 | G5 | — | unit |
| AC-43 | US-5 | G5 | EC-9, EC-10 | unit |
| AC-44 | US-4 | G4 | — | integration |
| AC-45 | US-4 | G4 | — | integration |
| AC-46 | US-2 | G2 | — | integration |
| AC-47 | US-4 | G4 | — | unit |
| AC-48 | US-4 | G4 | EC-11 | unit |
| AC-49 | US-2 | G2 | — | manual (UI, with a record), integration |
| AC-50 | US-1 | G1 | — | integration, unit |
| AC-51 | US-3 | G3 | — | unit |
| AC-52 | US-3 | G3 | — | unit |
| AC-53 | US-3 | G3 | — | integration |
| AC-54 | US-3 | G3 | EC-3 | integration |
| AC-55 | US-3 | G3 | EC-21 | integration |
| AC-56 | US-3 | G3 | EC-3 | unit |
| AC-57 | US-3 | G3 | EC-3 | integration |
| AC-58 | US-3 | G3 | EC-19 | integration |
| NFR-1 | — | G5 | EC-11 | integration |
| NFR-2 | — | G5 | EC-9 | unit |
| NFR-3 | — | G4 | EC-24 | unit |
| NFR-4 | — | G4 | — | unit |
| NFR-5 | — | G1 | EC-14 | integration |
| NFR-6 | — | G2 | — | unit |
| NFR-7 | — | G1 | — | unit |
| NFR-8 | — | G2 | — | integration (repository check) |
| C-1 | US-1 | G1 | — | integration (contract, field by field) |
| C-2 | US-1 | G1 | EC-22 | integration (contract, field by field) |
| C-3 | US-1 | G1 | — | integration (contract, field by field) |
| C-4 | US-1 | G1 | — | integration (contract, field by field) |
| C-5 | US-2 | G2 | — | integration (contract, field by field) |
| C-6 | US-3 | G3 | — | integration (contract, field by field) |
| C-7 | US-3 | G3 | — | integration (contract, field by field) |
| C-8 | US-2 | G2 | — | integration (contract, field by field) |
| C-9 | US-4 | G4 | — | integration (contract, field by field) |
| C-10 | US-4 | G4 | — | integration (contract, field by field) |
| C-11 | US-4 | G4 | — | integration (contract, field by field) |
| U-1 | US-5 | G5 | EC-9 | via AC-43 |
| U-2 | US-5 | G5 | EC-10 | via AC-43 |
| U-3 | US-1 | G1 | — | via AC-10 |
| U-4 | US-5 | G1 | EC-7, EC-8 | via AC-4 |
| U-5 | US-5 | G2 | — | via AC-32 |
| U-6 | US-2 | G2 | — | via AC-49 |
Plans and tests cite `AC-n` / `NFR-n` / `C-n` / `U-n`; the plan header names this Spec ID. Each phase gets its own plan, and its §13 maps every AC, NFR, C and U of that phase to tasks and tests; the main session fills its Commit column after the commit.
