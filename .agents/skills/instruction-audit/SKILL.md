---
name: instruction-audit
description: Use after adding, modifying or removing a resident block, a skill or a contract, or when the user asks whether these instructions are redundant or over-built. Runs the deletion test and gives every rule a verdict — gate / template / trigger / skill / resident. Read-only — it changes nothing.
---

# instruction-audit: Instruction redundancy audit

English | [中文](/.agents/skills/instruction-audit/SKILL.zh.md)

**Instructions are a context tax.** A strong model already writes documents and tests, runs the gates and delivers; text that teaches those things buys nothing and invites box-ticking. The one question here: **delete this line — which concrete failure comes back?**

**Read-only. It changes nothing it audits.**

## Scope and inputs

Audit one authoritative copy per fact. A kit checkout develops the kit, so its `components/` sources are editable; every other repository is installed, and the context decides which copy is authoritative:

| Context | Authoritative instruction copies | Resident text |
|---|---|---|
| Kit checkout | `components/*/agents.md`, `components/*/skills/**`, `components/*/contracts/**`, `components/*/templates/**` | the marked `AGENTS.md` blocks rendered from those sources |
| Installed repository | `.agents/se/contracts/**`, `.agents/skills/**`, `.agents/se/templates/**`; the only copies present | the marked `AGENTS.md` blocks |

Never audit both copies of one fact: in the kit checkout the component source wins, and a rendered block that disagrees with it is drift, not a second rule; in an installed repository the installed copy is the source. A finding about the other copy is a finding about its authoritative copy. `AGENTS.md` text outside the marked blocks is single-copy resident text in both contexts; audit it where it sits.

Inputs beyond the copies: the decisions in play, the gates and tests that enforce a rule, and the model baseline — what the instructed model already does without being told.

Exclude code comments and decision records: they carry rationale, not standing instructions; read them to learn why a rule exists, not to audit their prose.

## The layer ladder

Start at the top of the ladder and use the first layer that can carry the rule. A lower layer is not a safer home, only a more expensive one.

| Layer | Carries | Cost |
|---|---|---|
| `gate` | A check a machine can run on tracked content | Paid only when the gate runs |
| `template` | The required shape of an artifact | Read only while writing that artifact |
| `trigger` | A pointer that fires an existing capability at a known event | One line, loaded with its host |
| `skill` | A repository-specific process with steps and judgment, behind a discriminable event | Loaded on demand; paid per use |
| `resident` | A rule that must hold before any situational choice | Paid every session |

**Prose is the residue.** A rule a gate or a template can carry does not belong in a paragraph; only what cannot execute and must hold before the first choice stays resident.

## Procedure

1. **Inventory.** List every instruction item by layer, with its authoritative path and line count. One item is a sentence that asks for behavior, or a table row that does; headings and bare pointers are lines, not behavior items.
2. **Count duplicates.** For each fact, count the layers that state it. The same fact in two layers is a duplicate even when the wording differs; keep the highest layer and link from the rest.
3. **Run the deletion test on every item.** Ask what a strong model does differently when the line is gone, and whether the difference is a generic behavior it already has or a delta this repository needs. Name the concrete failure that returns; if none can be named, judge the item redundant. A resident sentence restating a rule that a gate already checks on every change is the typical case: the gate still catches the violation, so the sentence only duplicates it.
4. **Record and summarize.** One row per item holds behavior, generic or delta, failure if deleted, current layer, verdict, lines saved and confidence. Then give the minimal resident set, the minimal skill set, the deletable line count and the items that need an ablation before deletion.

## Verdicts

- **A gate exists or can be written** → the prose is redundant; leave a trigger or a pointer, not a restatement.
- **A template can carry the shape** → the step is redundant; the template is the instruction.
- **The model already does it, and the result need not be reproducible or authoritative** → delete it or reduce it to a one-line trigger.
- **Repository-specific, multi-step and judgment-heavy** → a skill, with the trigger in its description.
- **Must hold before any choice** → resident; any other resident line is a removal candidate.
- **The same fact appears in several places** → keep one layer and link the others.
- **No layer needs it** → `delete`; this is the default when the deletion test names no failure.

## Output

One table and one summary; no score and no approval. Name the context and the authoritative root in the header — `audit: kit checkout — components/` or `audit: installed repository — .agents/` — and give every finding its next action.

```markdown
audit: <context> — <scope>

| Item | Behavior | Generic/delta | Failure if deleted | Layer | Verdict | Lines saved | Confidence |
|---|---|---|---|---|---|---|---|
| <line or section> | <behavior changed> | delta | <specific failure / none> | resident | gate | 3 | high |

Minimal resident set: <items>
Minimal skill set: <items>
Deletable: <n> lines
Needs ablation: <items marked low confidence>
```

Low confidence does not authorize deletion: mark it `needs ablation` and treat the deletion as a hypothesis. When nothing is redundant, print one line: `audit: no redundant instruction`.

## Boundaries

- Read-only: changes no instruction, code, record, gate or installed copy.
- Not an approval gate: a verdict informs a human decision; it never authorizes the edit.
- A deletion with no named failure is still a hypothesis, not a finding; run an ablation before acting.
- Audit one authoritative copy per fact: `components/` in the kit checkout, `.agents/` and `AGENTS.md` in an installed repository; decision records and code comments are rationale, not audit items.
