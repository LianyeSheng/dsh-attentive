# General code style contract

English | [中文](/.agents/se/contracts/general-code-style.zh.md)

A language's formatter, linter and type checker own its mechanical style; module boundaries and test derivation stay with [the design-discipline skill](/.agents/skills/design-discipline/SKILL.md). This contract states the rule those do not cover, the one that survives a language change: **committed code is written for a reader on another machine.**

## The machine boundary

A committed source file, test, fixture, example or configuration describes the project, not the author's machine. A value is machine-specific when a reader on another machine cannot tell where it came from.

- a host name, user name, home directory or absolute path into a local checkout;
- an installed desktop, window manager, application, shell, terminal or configuration name;
- a personal name, account handle, email address or other personal data;
- a local download, cache, log or temporary path.

Use a neutral placeholder with the same shape: `example.com`, `/path/to/project`, `alice` and `bob`, `方案 A` and `方案 B`. A fixture may name an operating system, a language, a protocol or a public package; it may not name *this* machine.

**Decidable test**: hand the file to a reader on another machine. If they cannot tell what the value means or where a fresh checkout would get it, the value is machine-specific.

## Code is English

Source files are development artifacts. Their code, comments, docstrings, log messages, internal error messages, test names and parameter names are English, even when the conversation that produced them was not; development-facing text does not mix languages.

User-visible text is outside this rule. A user-visible surface may be single-language and hardcode that language; when it offers more than one language, it goes through the project's i18n mechanism rather than a second hardcoded language. Test data that reproduces the localized document or grammar the code under test handles — a Chinese record, a Chinese pair, a localized UI string — is data, not development-facing prose, and is allowed.

A tool's report to its user is a user-visible surface; a single-language report may hardcode that language. The bilingual pairing gate's Chinese report is such a surface and keeps its Chinese labels.

A frozen archive is a historical reference, not maintained code; this rule does not require rewriting it.

**Decidable test**: apply this to maintained code, not a frozen archive. Remove the user-visible surfaces and the localized test data; every remaining human-readable string is English. A non-English comment, docstring, identifier, message, test name or parameter name is a violation.

## Fixtures

A fixture travels with the repository: it ships, is cloned and is reviewed like code.

- Keep it minimal and self-explanatory; a value the test does not exercise is noise.
- Use a generic placeholder with the same shape as the data the test checks, never a real local configuration or a name visible only on the author's desktop.
- A test that passes only on the author's machine is a souvenir, not a guard. Fix the fixture, not the machine.

## Tests

A test result depends on what the test sets up, not on the machine it runs on, unless the host is explicitly the subject.

- Control the clock, time zone, locale, randomness and network; inject them or freeze them at the boundary.
- Create temporary directories and clean them up; never read or write the author's home, a fixed absolute path or another checkout.
- Set the environment variables and configuration the code needs; do not inherit the host's values.
- When the host is the subject, name the requirement in the test and skip with a reason when it is unmet.

## Comments and examples

- A comment states the constraint, the reason or the trap; it does not restate the code, narrate a debugging session or carry a local path, host name or "works on my machine".
- Example output, logs and error messages contain the same neutral placeholders as fixtures.
- A comment that cites a decision follows [the anchor convention](/.agents/se/contracts/anchor-convention.md).

## Boundary

Formatting, line width, indentation, import order, naming case and type-level style are the toolchain's job; a rule that no tool enforces and that matters for review is stated here, and nothing else is a review topic. Module boundaries, dependency direction and test derivation stay with `design-discipline`.
