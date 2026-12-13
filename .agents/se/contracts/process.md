# Process contract

English | [中文](/.agents/se/contracts/process.zh.md)

`records` is the prerequisite and owns the record layer: what a decision is, how it is proposed, approved, cited and delivered. This contract owns the task layer: how a request becomes work, which class it belongs to, what evidence it owes and who accepts it. Where this page and a record disagree, the record is the authority; report the conflict.

## Task classes

Classify by the deliverable and the acceptance surface, never by the file suffix. `unclassified` stops the work and reports the missing class; it never borrows the nearest class. A new class is one new row here plus a decision change.

| Class | Deliverable | Acceptance surface |
|---|---|---|
| `feature` | New capability or behavior change | The stated criteria are proven by tests and evidence |
| `bug-fix` | Defect removed | A failing reproduction passes and the regression holds |
| `docs` | Correct documentation | The claim matches the implementation; the pair is recorded when the repository keeps bilingual pairs |
| `review` | Findings on an existing change | Every finding names its evidence and disposition |
| `investigation` | A report on a question | The question is answered or the gap is stated |
| `unclassified` | Nothing; the work stops | The missing class is reported |

## The brief

The lead writes the brief as a table before any work; it may be the header of the design document. It carries the goal and the symptom, the class and why, falsifiable acceptance criteria, the write scope, the decisions in play, non-goals, the evidence plan and the human touchpoints. It lives in the conversation or the task board, never in the repository tree.

## The flow

`intake → research → design (conditional) → implementation (conditional) → verification → independent review → delivery`. The process is a checklist, not a state machine: no stage field, no transition tool, no persisted state. A skipped step records why.

**Research** covers the repository and the web. Select external sources for inspiration and authority — GitHub projects by stars, academic work by venue and citations, methods and standards by adoption and reputation. The output is what each does better, where it breaks, what applies here, and what to borrow or reject, not a citation list; a mature solution is adopted or borrowed, or the rejection is recorded. The result feeds the brief or the design, and J3 judges the alternatives.

**Design** is conditional: for a non-trivial change, the lead writes a short plan — boundaries, data flow, tests derived from the constraints, failure modes — and applies [the design-discipline skill](/.agents/skills/design-discipline/SKILL.md). A decision change stops here for the record's proposal and human ruling.

**Implementation** is dispatched in disjoint write scopes with explicit dependencies; the lead keeps planning, integration, the final diff and acceptance. A subagent's report is evidence to verify, not a result to trust. `review` and `investigation` stop at their report.

## Verification and review

**Verification** is an evidence table: each changed surface, the command run and its result, and every gate's unchecked declaration transcribed. Run the gates in order — pairing when installed, document, link — and never merge them.

**Code is portable.** Check the changed tests, fixtures, examples and configuration for values that exist only on the author's machine — host names, user names, home paths, installed desktop, application or configuration names, and personal data. A fixture that only works on the author's machine is a blocking finding; [the general code style contract](/.agents/se/contracts/general-code-style.md) states the boundary and the decidable test.

**Code is English.** Check that changed code, comments, docstrings, log and internal messages, test names and parameter names are English; user-visible text is outside the rule, and localized test data that reproduces the bilingual contract is allowed. A non-English development-facing string is a blocking finding; [the general code style contract](/.agents/se/contracts/general-code-style.md) states the rule.

**Independent review** uses a reviewer with no shared context and [the review checklist](/.agents/se/contracts/review-checklist.md). Output blocking items only; green is neither approval nor agreement.

## Delivery and records

**Delivery** uses the record transition in [the records contract](/.agents/se/contracts/records.md) when a record exists, and [the pull-request template](/.agents/se/templates/pull-request.md.tmpl) always. Publication and merge keep their own authorization.

Read `records` before changing behavior and before design work; load only the decisions whose scope covers the work. If a change alters a constraint, the record comes before the code.

## Acceptance

The lead accepts when the brief's acceptance criteria hold, the evidence table is complete and the review has no blocking item. A green gate proves neither human approval nor reviewer agreement. Human approval is the ruling on a decision change; publication and merge are separate authorizations.
