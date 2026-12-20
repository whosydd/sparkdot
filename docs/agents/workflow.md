# Issue-to-merge workflow: fanout, matt skills, and Jev

This repo uses matt skills for intake and review, `karpathy-guidelines` for implementation discipline, `fanout` for issue delivery, and the existing Jev integration for natural-language judgments. This document gives them one owner per stage.

Status: Gate A is implemented by the project-local `prepare-tickets` wrapper skill (`.pi/skills/prepare-tickets`). The ownership split and prompt overrides apply now; Gate B and the structured local review contract are still proposed and not yet wired into the fanout scripts.

## Ownership

| Stage | Owner | Notes |
| --- | --- | --- |
| Intake, triage, spec, tickets | matt skills (`triage`, `grilling` / `grill-with-docs`, `to-spec`, `to-tickets`, `domain-modeling`) | Interactive, maintainer in the loop. |
| Spec/PRD and ticket readiness gate | `prepare-tickets` wrapper skill (Jev Gate A) + repo labels | Wraps `to-spec` / `to-tickets`: drafts first, judges with Jev, publishes only after the gate passes. |
| Parallel issue delivery | `fanout` (`.pi/skills/fanout`) | The only orchestrator from issue to PR. One issue = one worktree + one Rex tab. |
| Implementation discipline | `karpathy-guidelines`, matt `implement` / `tdd` | Fanout's implement prompt overrides the parts that assume a live user. |
| Local review | matt `code-review` two axes launched directly by the controller | Standards and Spec run as two separate fresh headless `pi -p` processes; no review pane, progress printed in the control pane. |
| Review finding triage | Jev Gate B | Separates blocking findings, notes, and human decisions before relaying fixes. |
| GitHub gate | `verify` and `claude-review`, auto-merge, `PR closeout` | Final-state gate runs on the pushed commit. |
| Closeout | `pr-watch.sh` + `pr-closeout.sh` + GitHub `PR closeout` workflow | Existing flow in `docs/agents/ci.md` and `docs/agents/pr-closeout.md`. |
| Durable preferences | `memory` extension (Jev) | Existing extension; unrelated to workflow routing. |

`ask-matt` is a reference lookup for which matt skill fits; it is never an automatic step inside fanout.

## Flow

### 1. Intake

- Raw or external issues go through matt `triage`; new work uses `/skill:prepare-tickets <issue 编号 | 需求描述>`, which wraps `to-spec` → `to-tickets` without modifying the installed skills. Tickets get native blocking edges.
- **Small-task splitting:** specs and ticket batches are both decomposed into small tasks. The spec lists independently verifiable deliverables with clear boundaries and acceptance goals, plus an explicit `Out of Scope`. Each `to-tickets` ticket carries one PR-sized deliverable and states `What to build`, explicit `In scope` / `Out of scope` boundaries, concrete `Acceptance criteria`, and blocking edges. A ticket that bundles multiple independently verifiable outcomes must be split further before publishing; Gate A enforces this through `scope_is_bounded` / `acceptance_is_verifiable` on specs and `self_contained` / `verifiable` / `one_pr_sized` on tickets.
- `prepare-tickets` drafts the spec and each ticket batch in a temp state dir, runs Jev Gate A on the drafts, and only publishes to GitHub after the gate passes. Once the ticket batch is `all_ready`, the gate replaces the manual `to-tickets` split confirmation and the wrapper publishes without asking the user to confirm the split again; uncertain or human-decision cases still ask. Running the installed `to-spec` / `to-tickets` directly bypasses the gate; use them directly only when the gate is intentionally not wanted.
- Run Jev Gate A after a concrete artifact exists, not on every raw issue and not in fanout preflight:
  - after `to-spec` drafts the spec/PRD (or after `triage` drafts an agent brief when no formal spec exists), judge the spec itself;
  - after `to-tickets` drafts a ticket batch, judge each ticket once before publishing labels.
- Apply `ready-for-agent` only when the spec and ticket gates pass; otherwise revise, split further, or use `needs-info` / `ready-for-human`.
- A ticket is startable only when it has no open blocker, its scope is settled, and no product decision is missing. Because that was decided before publishing the ticket, fanout trusts the label and only re-checks deterministic blockers.

### 2. Fanout preflight

- Keep the existing preflight in `.pi/skills/fanout/SKILL.md`.
- Do not call Jev on every fanout. Preflight only checks deterministic facts: open blockers, existing worktree/branch, clean main repo, and conflicting queue labels. If an issue is edited after its verdict, rerun the authoring gate rather than calling Jev in fanout.
- Reference borrowed skills by absolute path in prompts, never by an ambiguous bare name; package discovery order must not change behavior.
- `.pi/fanout.json` is the source of truth for review models. `ticket-control.sh` defaults match it (`opencode-go/muse-ember-1.1`, thinking `max` on both axes).

### 3. Implementation pane

The implement prompt follows matt `implement` plus `karpathy-guidelines`, with these explicit overrides:

- **No self-review tail.** Matt `implement` ends by calling `code-review`; skip that because the fanout controller launches two headless axis processes directly after the first commit. Do not open PRs or close issues from the pane.
- **No blocking on the human.** Karpathy's "ask when uncertain" and matt `tdd`'s "confirm seams with the user" cannot run in an async pane. Treat the issue text, existing tests, and repo docs as the pre-agreed seams; record assumptions in the commit body or fix report; list unresolved product choices instead of waiting.
- **Test policy.** Prefer the narrowest executable check; if a regression test path is impractical, use the closest runnable verification instead of inventing brittle tests. Implement and fix panes run `npx tsc --noEmit` and targeted checks only; the full Playwright suite runs once in the controller after all reviews reach zero findings and before the PR is opened (using the isolated-port `playwright.local.config.ts`).
- **Scope.** Issue scope, repo docs, and `AGENTS.md` win over refactoring impulses. Fix a root cause when it is inside the issue; do not broaden into unrelated refactors.

### 4. Local review and fix loop

- Round 1 starts after the first commit; both axes use the unmodified matt `code-review` skill, with Standards and Spec in two separate fresh headless `pi -p` processes launched directly by the controller (no review pane), with periodic progress lines and per-axis headless logs under the ticket state dir. Each round is a new set of processes, max 3 rounds by default.
- Align the local report contract with `.github/claude-review-prompt.md`: every finding carries `[blocking]`, `[note]`, or `[decision]`; `FINDINGS:` counts blocking findings only; notes and decisions go in separate sections. Decisions include the product/design choice needed.
- Jev Gate B classifies untagged or borderline findings before the controller builds `fix-r<r>.md`.
- Controller behavior:
  - blocking findings → relay to the implementation pane, then re-review;
  - notes → keep in the report and surface to the user/PR, do not spend a fix round;
  - decision findings → terminal `unresolved` for the maintainer, do not auto-fix;
  - zero blocking and zero decisions → run the full Playwright suite once; pass → `clean` with notes attached, fail → `failed-final-test` with `${state_dir}/final-test.log` and no PR.
- Keep every raw review report and Jev decision file; Jev never rewrites reviewer text.

### 5. PR, GitHub gate, closeout

- On `status=clean` (including a passing `final-test.log`), the main session pushes, writes the PR body with matt `pr`, opens the PR with `Closes #<n>`, enables auto-merge, and starts `pr-watch.sh` in the existing control pane.
- `verify` and `claude-review` remain required. The final gate should use a different model from the local reviewers: `.pi/fanout.json` currently uses `muse-ember-1.1` at `max` on both local axes, and `CLAUDE_REVIEW_MODEL` is also `muse-ember-1.1`. Pick a different available model (for example `kimi-k3.1-pro` or `glm-5.4`) for `claude-review` and keep its prompt lean.
- PR failures return to the implementation pane through `render-pr-fix.sh`; only blocking failures are relayed. The implementation pane always sends a `[pr-fix]` completion notice to the main session, even when no commit is needed, so a flake/no-op outcome cannot stall the loop. Merge and local closeout follow `docs/agents/pr-closeout.md`.

## Prompt overrides and remaining overlaps

| Overlap | Why it bites | Resolution |
| --- | --- | --- |
| Matt `implement` tail calls `code-review`; fanout already launches review processes | Two review loops on the same diff burn tokens and can disagree. | Implement pane skips the `code-review` tail; fanout's two headless axis reviewers own deep review, GitHub `claude-review` owns the final-state gate. |
| Matt `tdd` says confirm test seams with the user; fanout is async | The implementer either stalls or silently guesses. | Issue text, existing tests, and repo docs are the pre-agreed seams. Record assumptions in the commit body or fix report; list product choices instead of waiting. |
| Karpathy "ask when uncertain" vs fanout's unattended panes | Same stall risk. | Inside fanout panes: never block; record assumptions and decisions. Interactive sessions may ask. |
| Karpathy "surgical changes" vs root-cause fixes | The implementer can either under-fix or wander outside the issue. | Issue scope and repo standards first; fix the root cause within the issue; no broad refactor unless the issue asks for it. |
| `ask-matt` router | It can compete with explicit workflow instructions. | Reference only; never auto-invoked inside fanout. |
| Fanout defaults drift | `ticket-control.sh` defaulted to Standards `muse-ember-1.1`/`high` and Spec `kimi-k3.1-pro`/`high`, while `SKILL.md` and `.pi/fanout.json` say both `muse-ember-1.1`/`max`. | Script defaults synced to the documented/config value. |
| GitHub final gate model matches local reviewers | The final gate repeats the same blind spots. | Point `CLAUDE_REVIEW_MODEL` at a different available model. |

Precedence when advice still conflicts:

1. Issue scope and acceptance criteria, repo docs (`AGENTS.md`, `GLOSSARY.md`, `DESIGN.md`, `docs/adr/`, `docs/agents/`), worktree rules, GitHub required checks.
2. Fanout controller and prompts.
3. Matt flow/review skills and `karpathy-guidelines`.
4. Any remaining reference material.

Record the chosen side and reason in the review or fix report.

## Jev gates

Jev supplies typed judgments; code applies thresholds and makes the decision. Every call is logged with state summary, answers, and the chosen action; raw model text is never modified. On Jev error or timeout, keep the current deterministic behavior.

### Gate A: spec/PRD and ticket readiness

Placement: run only when there is a concrete draft to judge, never on raw triage chatter and never in fanout preflight. Two call sites:

- **Spec/PRD review (`to-spec`, or the agent brief from `triage` when no formal spec exists):** one call over the draft spec plus the originating issue/request. Questions: `has_unresolved_product_decision`, `acceptance_is_verifiable`, `scope_is_bounded`, `covers_origin_request`, `adds_unrequested_scope`. Use the result to revise the spec, return to grilling/human, or approve it.
- **Ticket split review (`to-tickets`):** one batched request per candidate ticket batch (up to 20 tickets, total judgment text capped so one request fits Jev's context). The script receives the approved spec and the ticket drafts. Questions per ticket: `self_contained`, `verifiable`, `needs_product_decision`, `one_pr_sized`, `delivers_end_to_end_behavior`, `blocking_edges_correct`. Batch questions: `tickets_cover_spec`, `tickets_add_unrequested_work`. When every ticket is `ready` and the batch is `approve`, `prepare-tickets` treats the split as approved and publishes without asking the user to confirm the breakdown again.

The implementation lives in `.pi/skills/prepare-tickets/scripts/jev-gate.mjs`; it shares the thresholds and question wording for both gates and logs calls to `${state_dir}/jev.jsonl`.

Deterministic checks stay in code: duplicate keys, unknown `blocked_by` references, self-dependencies, dependency cycles, native blocking edge creation, and JSON validity are validated before the API call and are not Jev questions. Record the verdict (marker comment on the issue or a ticket-authoring artifact) with the issue `updatedAt` or content hash. Fanout trusts the resulting label; if an issue is edited after its verdict, rerun the authoring gate.

Spec/PRD decision table (start at 0.65 / 0.35):

| Condition | Decision | Action |
| --- | --- | --- |
| `has_unresolved_product_decision >= 0.65` | `needs_human` | do not publish the spec; list open product/design decisions for the maintainer |
| `adds_unrequested_scope >= 0.65` or `covers_origin_request < 0.50` | `reconcile_intent` | reconcile with the originating request, then rerun |
| `acceptance_is_verifiable < 0.45` or `scope_is_bounded < 0.45` | `revise_spec` | revise acceptance/exclusions, then rerun |
| all clear indicator >= 0.60 and blockers <= 0.35 | `approve` | publish per `to-spec`, apply `ready-for-agent`, record verdict |
| any other combination | `confirm_with_maintainer` | show probabilities and ask the maintainer before publishing |
| Jev unavailable / invalid response | `fallback` | report skipped gate and continue the existing `to-spec` flow |

Ticket split decision table (per ticket):

| Condition | Decision | Action |
| --- | --- | --- |
| `needs_product_decision >= 0.65` | `needs_human` | do not label `ready-for-agent`; ask or route to `ready-for-human` |
| `self_contained < 0.50` or `verifiable < 0.45` or `one_pr_sized < 0.40` or `delivers_end_to_end_behavior < 0.45` or `blocking_edges_correct < 0.45` | `revise_or_split` | strengthen the brief, split further, or fix blocking edges before publishing |
| all clear indicators >= 0.60 and `needs_product_decision <= 0.35` | `ready` | eligible for `ready-for-agent` once the whole batch passes |
| any other combination | `uncertain` | leave it unlabeled for maintainer review |
| Jev unavailable / invalid response | `fallback` | report skipped gate and continue the existing `to-tickets` flow, including its step-4 user confirmation |

Ticket batch decision table (`--spec-file` is required):

| Condition | Decision | Action |
| --- | --- | --- |
| `tickets_add_unrequested_work >= 0.65` | `revise_scope` | narrow or realign tickets to the spec, then rerun |
| `tickets_cover_spec < 0.50` | `revise_coverage` | add coverage for missing spec behavior, then rerun |
| `tickets_cover_spec >= 0.60` and `tickets_add_unrequested_work <= 0.35` | `approve` | batch covers the spec; publish only if every ticket is `ready` |
| any other combination | `confirm_with_maintainer` | show probabilities and ask the maintainer before publishing |
| Jev unavailable / invalid response | `fallback` | report skipped gate and continue the existing `to-tickets` flow, including its step-4 user confirmation |

`prepare-tickets` auto-revises `revise_or_split` / `revise_scope` / `revise_coverage` up to two times without asking the user; `needs_human` / `uncertain` / `confirm_with_maintainer` and a still-failing batch after auto-revisions stop for the maintainer.

### Gate B: review finding triage

Run after each local review round merges its two axis reports and before rendering `fix-r<r>.md`. Input is one finding plus the issue scope excerpt.

Questions (all `noul`):

- `required_fix` — fixing this is required to satisfy the issue or documented repo standards, not just a style preference.
- `needs_product_decision` — addressing it requires a product or design choice the issue does not settle.
- `has_concrete_evidence` — the finding cites a specific file, hunk, spec line, or command result.

Decision table (start at 0.65 / 0.30):

| Condition | Class | Controller action |
| --- | --- | --- |
| `needs_product_decision >= 0.65` | decision | do not auto-fix; terminal `unresolved` for human |
| `required_fix >= 0.65` | blocking | include in fix prompt; counts toward `FINDINGS` |
| `required_fix <= 0.30` and decision `<= 0.30` | note | keep in report; no fix round |
| uncertain band or concrete evidence weak | blocking | conservative default: keep fixing |
| Jev error | reviewer's tag, else blocking | preserve current behavior |

Rollout: first emit structured findings (`[blocking]` / `[note]` / `[decision]` and a blocking-only `FINDINGS:`) in both local review prompts. Run Gate B in advisory mode on several real reports, compare with reviewer judgment and human review, tune thresholds, then let it drive the fix relay and terminal status. Write decisions to `${state_dir}/jev.jsonl` and per-round `${state_dir}/review-r<r>.jev.json`.

### Not a Jev decision

- Skill or stage routing: use the precedence table, not a classifier.
- Whether code is correct or tests pass: run the real checks.
- Prose, PR bodies, or code generation: use the implementation/review model.
- Merge gating: GitHub required checks and rules.

## Adoption checklist

1. Gate A is implemented in `.pi/skills/prepare-tickets`: use `/skill:prepare-tickets <issue 编号 | 需求描述>` for spec/ticket authoring; keep fanout preflight Jev-free.
2. Keep `.pi/fanout.json` as the model source of truth and point `CLAUDE_REVIEW_MODEL` at a model different from the local reviewers.
3. Add the structured finding contract to `prompts/review-standards.md`, `prompts/review-spec.md`, and the controller parser.
4. Run Gate B in advisory mode on several real reports, tune thresholds, then enable Gate B gating.
