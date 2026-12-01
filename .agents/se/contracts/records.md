# Records contract

English | [中文](/.agents/se/contracts/records.zh.md)

> The operative statement of the record layer: how a request is classified, how its history is preserved, when a record is warranted, what binds, how evidence is cited, how a change is delivered, and which gate runs when. It is self-contained; nothing it requires lies outside the installed `.agents/` tree.

Request classes, history, the record and evidence boundary, delivery and the gate order are stated here; the finer formats are in the sibling contracts. Where a summary and this page differ, this page is authoritative for the record layer.

## Request classes

Classify the request before changing anything; the class decides whether implementation may start.

- **Pure implementation.** The constraints hold and only the approach changes. Do it; start the commit sequence at `impl:`; no proposal folder is needed.
- **Decision change or new decision.** The change adds, relaxes or overturns a constraint. Write a proposal before writing any code, check it against the decisions in play, then stop and wait for a human ruling on any violation or uncertainty.
- **Unclear.** Trace what the change actually touches and which constraints it falls under, then classify it as one of the two above.

## Branch and event history

Create one branch from `main` before changing files, named `<type>/<slug>`: the type describes the request (`feat`, `fix`, `chore`, and so on) and the slug is a short lowercase hyphenated summary. Branch types describe requests; commit subjects describe events.

Record the starting integration commit as `Base-SHA: <sha>` in the first request commit body. That SHA is fixed: do not recompute the base from a moving `main`.

Use `tag: description` commit subjects, one complete event per commit:

| Subject | Event |
|---|---|
| `proposal:` | The initial proposal or a substantive proposal revision |
| `discuss:` | Reviewer or user feedback recorded in the repository |
| `reply:` | Author response and disposition, without a proposal edit in this commit |
| `reply & revise:` | Author response together with the proposal revision it caused |
| `decision:` | Human approval, rejection, postponement or reopening, recorded after it happens |
| `impl:` | Implementation, including its tests and documentation |
| `review:` | Implementation review findings and conclusions |
| `fix:` | Corrections following review or validation |

`reply & revise:` carries both the reply and the proposal change it caused; `reply:` carries only the response. The reply file is named `reply-<slug>` in both cases, with the discussion's slug.

Once a commit is shared with a reviewer or used as a review reference, it is append-only: correct it with a subsequent commit, never by amending, rebasing or squashing. Integration preserves the original proposal, discussion and implementation commits through a normal merge or a fast-forward; squash merging is excluded. In either merge direction, a conflict-resolution commit uses `fix:` and a clean merge uses `impl:`.

Read the sequence with `git log --reverse --oneline <base>..HEAD` and inspect one event with `git show <sha>`.

## Records, evidence, approval and lifecycle

Only the proposal pair binds: `proposal.md` and `proposal.zh.md` state the candidate or delivered constraints. `discuss-*` and `reply-*` files are non-binding evidence even inside `implemented/`; they record review and response and never acquire authority from where they sit.

Approval happens directly between the human decision maker and the proposal author, in conversation. No repository artifact, gate result or signature proves it; an agent never invents approval, and agreement among agents is advice, not authorization.

The lifecycle is the directory, not a field: `proposed/`, `implemented/`, `rejected/` and `archived/`. An approved but unfinished record stays proposed; a postponed one stays proposed. A rejected record carries a one-line reason in its status line and freezes its body; an archived record is frozen and is no longer the basis for current behavior.

Delivery moves the whole request folder — proposal pair, evidence triplets and chain file — to `implemented/<class>/` and rewrites the fixed `proposal.md` from the proposal sections to the implemented decision sections, folding acceptance criteria and risks into the consequences. The same change repairs inbound links, switcher lines and pairing records; Git history and verbatim quotations keep their original paths and words.

A `decision:` commit may mark the event after it happens; it is a marker, not proof of approval.

## Evidence citations

Each request folder that has evidence carries a `chain.yaml` recording the event coordinates: for every event, the commit and the decision-record path, stored as one English anchor with the Chinese path derived by adding `.zh.md`. The discussion and reply headers themselves carry only `Chain` and `Author`; the coordinates live in the chain file, not in the evidence headers.

The evidence body cites a concrete range as `Chain <ref> L<a>-L<b>`, where `<ref>` names the sibling file and the line range is read in the citing file's language. A full ID of the form `<request>/<thread>/<discuss|reply>/<ref>` resolves through the installed chain resolver at `.agents/se/scripts/decisions/chain.py`; it offers the read-only `refs`, `show` and `diff` subcommands and the `add`, `modify` and `delete` editing subcommands, and an editing command is a dry run unless `--write` is passed.

The chain is historical evidence addressing, validated by the document gate; it is not approval and it never proves that a discussion is resolved. A frozen folder's chain file is not rewritten: frozen evidence keeps its original addresses.

## Reading the decisions in play

Read the decisions before changing behavior: implemented records under `.agents/notes/implemented/` are the constraints in force, and open proposals under `.agents/notes/proposed/` are candidate constraints the change may need to satisfy or revise.

A decision path in a code comment is the decision for that code; read the record before changing the code.

When a task disagrees with a record, follow the decision and report the conflict instead of smoothing it over. If the record itself is wrong, that is a decision change with its own proposal and human ruling — not an implementation choice.

Do not substitute memory for the records, and do not treat a comment's restatement as the whole constraint; the record is the authority. Legacy flat records remain valid.

## When a decision record is warranted

Write a record only when the change alters what must always hold — a constraint added, relaxed or overturned. The full judgment is J1–J3 in [the review checklist](/.agents/se/contracts/review-checklist.md), which is the only full statement; the record's own format and the evidence format are specified by the format contract.

## The bypass marker

Skip the decision process for a change only when the user explicitly asks for that change. Record it in the commit message as `Decision process: bypassed (reason: …)`.

A bypass is not a violation, and it does not relax delivery: history stays append-only and the delivered artifact still passes the gates. The bypass rate is a signal worth watching.

## Delivery

A decision change is deliverable only after the human ruling and green gates; integration follows the user's authorization to publish or merge.

Deliver the constraint, not only the prose: the code, tests and documentation that make the constraint hold, the record moved and rewritten to the implemented sections, and the repaired links and pairing records in the same change.

Before deleting a request branch, preserve its original commits through a normal merge or fast-forward into `main`. Do not merge unfinished implementation just to retain evidence: keep the branch pushed to the remote until an authorized retention arrangement preserves the commits. A squashed snapshot is not a substitute for preserved history.

## Delivery validation

Delivery validation decides acceptance from tracked repository artifacts, the applicable contracts, and only the Git objects a contract explicitly requires: the `commit:path` blobs of evidence references and the explicit CI comparison base. The install manifest is installation state, never evidence; session logs, plugin or profile state, a tool invocation sequence and agent reasoning are forbidden as proof. Branch topology, commit subjects and human approval remain process obligations reviewed by people, not delivery gates.

Validators are deterministic functions of tracked content, the required Git objects and an explicit comparison base: no network, no wall clock, no randomness, no ambient environment. They may block integration or publication on format, bilingual pairing, links, evidence references, builds, types and tests. A green result cannot establish human approval, the correctness of a decision or reviewer agreement.

`decision-check` stays advisory. Checks a repository adds are committed and additive: they may add coverage but cannot disable a core validator, and every gate keeps its unchecked declaration. Artifact validation cannot prove that every process obligation was performed; this contract states that limit instead of promising machine proof.

## Gate order and the unchecked declaration

The gates run in order, each independent and each invoking no other:

1. the bilingual pairing gate, only when the bilingual component is installed;
2. the document gate;
3. the link gate.

Never merge the gates into one script that hides a failure, and never let one gate call another: running them separately keeps each failure attributable.

Locally the gates check the index against `HEAD` with `--staged`. CI requires an explicit comparison base and passes it with `--base <sha>`; an absent, zero or unresolvable base is an error, never a silently skipped check.

Every run ends by declaring what it did not check. Read that declaration and review those items: green checks prove neither human approval nor reviewer agreement.

The records component's installed AGENTS.md block carries the exact commands and paths of the installed validators; this contract names the gates instead of linking the commands.

## Authority and conflicts

In the kit's source repository the decision records outrank this contract; a disagreement between them is a defect fixed in the same change, and the records keep the rationale this contract summarizes. A consumer reads only the installed tree, so the records it must obey are its own.

In an installed consumer repository this contract is the operative authority: no decision history from the kit's source repository ships with it, and the consumer records its decisions in its own tree.

A change to a shipped rule updates the decision that states it and this contract in the same change; a contract change that alters a constraint needs its own proposal. Existing project instructions are retained rather than overwritten: expose a conflict instead of silently resolving it.

## The record contracts

- [The format contract](/.agents/se/contracts/note-format.md) specifies record paths, headers, sections, status transitions and evidence format.
- [The anchor contract](/.agents/se/contracts/anchor-convention.md) specifies anchors in code and references between records, code and documentation.
- [The review checklist](/.agents/se/contracts/review-checklist.md) carries the judgments no machine makes.
- Record templates are installed under `.agents/se/templates/`.

When the bilingual component is installed, the bilingual contract under `.agents/se/contracts/i18n/` specifies how both language sides of a document are maintained and checked, and the pairing gate in the chain above belongs to that component.
