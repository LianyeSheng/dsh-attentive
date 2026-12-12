<!-- se-tools:begin component=git-practice -->
## Git practice

- **Hooks are the gate.** The installer writes the shared gate hooks to `.agents/se/hooks/` and points `core.hooksPath` there when the clone has no hooks path; if another hook system already owns that setting, the installer leaves it, and that system must call the installed gates. A fresh clone with no hooks path runs `git config core.hooksPath .agents/se/hooks` once. Never hand-write `.git/hooks` entries; do not bypass a hook with `--no-verify` unless the human asks, then say which checks were skipped.
- **Commit only the task.** Stage the paths the request needs; keep local state, run artifacts, generated helpers and probe output out of the commit; review the diff; keep one event per commit.
- **Never push without explicit human approval.** Fetch and inspect freely, push only the approved ref, no force-push to a shared branch, and no push to an upstream without a separate approval.
- **Agent commits carry an honest identity.** Take the author from the clone's `git config user.name` and `user.email`, make the automation account the committer and name it in a `Co-authored-by:` trailer; check `git show -s --format=fuller HEAD` and `git log -1 --format=%B` before pushing. Never present the automation as the author, and preserve other authors and trailers when replaying their commits.
- **GitHub operations use a scoped automation identity.** Run every `gh` command, network Git operation and commit through the repository's App-backed wrapper, never through the user's personal credentials or SSH identity; a missing wrapper or configuration is a blocker to report, not a reason to fall back.
- **Secrets stay out of Git.** Read the App id and key from the untracked environment file or the environment, keep the key outside the repository at mode `600`, and never print, stage or commit a token, a private key or an `.env` file.
<!-- se-tools:end component=git-practice -->

<!-- se-tools:begin component=kit -->
## Installed kit tree

**Edit sources, never installed copies.** Edit the kit's `components/` sources and regenerate; never edit a managed installed copy — the next installation overwrites it. Seeded files, such as the terminology table, belong to the adopting repository: the installer writes them only when absent and never overwrites or deletes them.

The install manifest at `.agents/se/install-manifest.json` is installation state — kit revision, selected components, install mode, digests — never decision evidence or an approval record.

The installer at `.agents/se/scripts/kit/manager.py` is a dry run without `--apply` and refuses an unmet prerequisite; removal is per component and all-or-nothing, and upgrades validate the removal dry run first.

Commands, payload and adoption steps are in [the adoption guide](/.agents/se/README.md).
<!-- se-tools:end component=kit -->

<!-- se-tools:begin component=records -->
## Decision records

**Read the decisions in play first.** Implemented decisions under `.agents/notes/implemented/` are the constraints in force and open proposals under `.agents/notes/proposed/` are candidate constraints; a decision path in a code comment is the decision for that code, and a decision outranks tests, types and comments.

**Distinguish records from evidence.** In a request folder only `proposal.md` / `proposal.zh.md` state constraints; `discuss-*` and `reply-*` are non-binding evidence, and human approval happens directly between the human decision maker and the proposal author; neither evidence nor a green gate establishes it.

**Preserve decision-change history.** Use one `<type>/<slug>` branch from `main`, record `Base-SHA` in the first request commit body, use the event subjects (`proposal`, `discuss`, `reply`, `reply & revise`, optional `decision`, `impl`, `review`, `fix`), and append corrections once shared.

**Run the gates in order and read the unchecked declaration.** With the bilingual-docs component installed the pairing gate runs first, then the document gate (`python3 .agents/se/scripts/decisions/verify.py --staged`), then the link gate (`python3 .agents/se/scripts/decisions/verify_links.py --staged`); every run ends by declaring what it did not check, and green checks prove neither human approval nor reviewer agreement.

The operative text is [the records contract](/.agents/se/contracts/records.md); record shape is [the note format](/.agents/se/contracts/note-format.md), references are [the anchor convention](/.agents/se/contracts/anchor-convention.md), and the judgments no machine makes are in [the review checklist](/.agents/se/contracts/review-checklist.md). The `decision-*` skills apply the contract on demand — `decision-intake`, `decision-check`, `decision-revise` (the only write path into the tree) and `decision-audit`; each skill's trigger and steps are in its `SKILL.md` under `.agents/skills/`.
<!-- se-tools:end component=records -->

<!-- se-tools:begin component=bilingual-docs -->
## Bilingual documents

When this repository keeps bilingual documents, every in-scope document is three sibling files: `foo.md` (English), `foo.zh.md` (Chinese) and `foo.i18n.yaml` (the consistency record).

**Update both sides in the same change and re-record the pair.** Apply one update as a minimal patch to the counterpart, never as a full re-translation; for understanding or reviewing a document, the English side is enough — do not read the Chinese counterpart alongside it.

Scope, exclusions and the record format are in [the bilingual contract](/.agents/se/contracts/i18n/README.md); translation rules are in [translation-rules.md](/.agents/se/contracts/i18n/translation-rules.md) and terms in [terminology.md](/.agents/se/contracts/i18n/terminology.md), which the installer seeds empty and never manages — fill it with this repository's own terms.

Re-record a pair with `python3 .agents/se/scripts/docs/verify_translation_pairing.py --write <pair>`; the pairing gate re-checks every pair.
<!-- se-tools:end component=bilingual-docs -->

<!-- se-tools:begin component=process -->
## Task-triggered process

**Classify first, or stop.** Read [the process contract](/.agents/se/contracts/process.md) and use the five classes plus `unclassified`; when none fits, stop and report the missing class. Write the brief in the conversation or the task board, never the repository tree, and write a decision record only when a constraint changes.

**Dispatch with disjoint scopes.** The lead keeps planning, integration, the final diff and acceptance; a subagent report is evidence to verify, and completion is verification, independent review and delivery.
<!-- se-tools:end component=process -->

<!-- repo-specific:release -->
## Release synchronization

**A merge is not delivery until npm has the package.** This repository's release sequence is fixed: open the pull request, merge it formally, then publish the merged version to npm in the same piece of work. Never publish from an unmerged branch or a working tree.

**Publish exactly what was merged.** Run `pnpm publish` from the merged `main` commit; `prepublishOnly` rebuilds `dist/`. The version in `package.json` must not already exist on the registry — bump it in the pull request when needed — and after publishing, verify that the registry reports that version (`npm view dsh-attentive@<version> version`) before calling the release done. If publishing fails, report the blocker; the merge alone is not delivery.

**Authorization stays separate.** Push, merge and publish each need their own explicit human approval; this rule fixes their order, it does not grant any of them.

<!-- repo-specific:platform-layout -->
## Platform layout

**Platform specializations live under `src/platform/<id>/`.** The directory name is the `process.platform` value (`linux`, `darwin`, `win32`), and its `index.ts` exports the backend factory. Pure command/script builders and platform-only assets stay in sibling files of the same directory (`args.ts`, `script.ts`, `sounds.ts`, `icons.ts`).

`src/` holds the contract (`src/platform/types.ts`), the shared helpers directly under `src/platform/` (`index.ts` dispatch, `run.ts`, `executable.ts`) and the platform-independent logic; it never branches on the operating system. A platform that must install or resolve something before a notification goes out implements an optional `DesktopBackend` hook (`installCues`, `prepareIcons`) instead of core growing a branch.

<!-- repo-specific:test-language -->
## Test language

Tests follow [the general code style contract](/.agents/se/contracts/general-code-style.md): code, test names, comments and fixtures are English, and fixtures use neutral placeholders rather than values from one machine. Chinese strings stay only as localized test data for the zh copy and locale-resolution tests.
