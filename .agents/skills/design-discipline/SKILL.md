---
name: design-discipline
description: Use before implementation and during structure review to check whether module boundaries, dependency direction and code shape make the code easy to verify, maintain and revise. Use when the user asks "is this design reasonable", "should this be split", or is about to start implementing. After the design is done this skill only prepares the material for the brief's human touchpoints; no coding before those points are satisfied.
---

# design-discipline: Design check

English | [中文](/.agents/skills/design-discipline/SKILL.zh.md)

Reading records follows [the records contract](/.agents/se/contracts/records.md); only the `proposal` pair is a record. A classic design rule applies only when it improves decision traceability, verifiability, review efficiency or revision scope.

## Four questions

A unit (module / class / group of functions) is healthy when all four can be answered; ideally one unit maps to one independently verifiable constraint — do not split one coherent flow into seven files, because fused responsibilities are the problem, line count is not.

1. Can decision anchors land clearly on code regions?
2. Can the tests be written from the constraints instead of backfilled from the implementation?
3. Can the diff be split into intent-sized blocks that are easy to review?
4. When the constraint changes, is the affected scope controllable?

## Checks

1. **Boundaries map to constraints**: one unit carries a single kind of decision or contract; the tests need no implementation details; the change stands as its own diff.
2. **Dependencies point one way**: the graph is acyclic, and lower layers do not depend on upper layers.
3. **Abstract on the third occurrence**: first ask whether the copies change with the same decision; if so, do not abstract.
4. **Push side effects to the boundary**: keep IO, clocks and randomness out of the core so it can be verified.
5. **Do not swallow errors**: handle, propagate, or name the error and the reason to ignore it.
6. **Every construct has a source**: delete "might need it later" code with no matching requirement or decision.
7. **Names are searchable**: a name predicts the content, so searching it finds the implementation.
8. **Hand what tools can do to tools**: formatting, lint and type checking should not consume review time.
9. **Code is English**: code, comments, docstrings, test names and parameter names are English; user-visible text and localized test data are outside the rule.

## Where tests come from

**Tests derived from decisions are guards; tests mirrored from the implementation are only implementation selfies.** Read the record's `## Decision` and `## Scope` before writing tests and derive cases from the constraints. When a test goes red there are three lawful exits: change the implementation, use `decision-revise` to change the decision, or show the test is wrong. **"Making the test green" is drift manufacturing.**

**Fixtures are neutral.** A fixture ships and is read on other machines: use a generic placeholder with the same shape, never a host name, user name, home path, installed desktop/application/configuration name or personal data. A test that passes only on the author's machine is a souvenir, not a guard. [The general code style contract](/.agents/se/contracts/general-code-style.md) states the boundary; tests control the clock, time zone, locale, randomness and network at the boundary unless the host is the subject.

## Human review gate

Design material is conditional. When a decision changes, the proposal record is the design document: its path and version, related decisions, boundaries and dependency direction, data flow, tradeoffs and alternatives, assumptions, acceptance criteria and open questions are the review reference, and the human ruling is the stop. Otherwise the brief's design section, in the conversation or task board, or a `docs/` document linked from the brief is the design material, and the brief's human touchpoints are the review points.

Coding starts after the brief's human touchpoints are satisfied; a decision change stops for the proposal and human ruling. Design approval, when the brief requires it, covers one concrete version, and a change to the interface, data model, boundaries, flow or acceptance criteria needs re-review.

## Boundaries

- This skill owns design structure; `decision-check` owns which decisions a change touches. A check conclusion never replaces user approval. Report problems found while reviewing a diff; never widen the repair scope on your own.
