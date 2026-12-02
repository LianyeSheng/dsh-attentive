# Configuration reference

English | [中文](/docs/configuration.zh.md)

This document answers: which settings the plugin has, what their defaults are, which ones can be changed directly on the detail page, what volatile really means, and which keys to change for common goals. Every default is defined by `DEFAULTS` in `src/config.ts`; after writing, always check once against that object.

## 1. Resolution rules

- Every key is optional; unknown keys in the plugin row's `config` are ignored, a value of the wrong type falls back to the default, and activation never fails because of one line of configuration.
- Only three type checks are performed: boolean, finite non-negative number, string. The schema's `min/max/union` validation is **not** done; `presenceWindowMs: 20`, `volume: 2` and `language: 'fr'` all resolve, and each consumer interprets them in its own way.
- A `config` that is `null`, an array, or not an object is equivalent to all defaults.
- For the implementation and its failure modes, see the `config.ts` section of `docs/modules.md`.

## 2. All 39 settings

"volatile" = the field declares `.volatile()` in `Config` and is updated in place through a stable reference; "panel" = changeable among the four control groups on the detail page. The two are exactly the same set of 16 settings.

| Key | Default | Description | volatile | Panel |
| --- | --- | --- | --- | --- |
| `enabled` | `true` | Master switch; when off, nothing pops and nothing sounds. Takes effect at activation | no | no |
| `notifyOnCompleted` | `true` | Whether the automatic fallback for a normal completion notifies; queued messages are not limited by it | yes | yes |
| `notifyOnError` | `true` | Whether the automatic fallback for an error notifies | yes | yes |
| `notifyOnAttention` | `true` | Whether `blocked`/`max-tokens`, approvals and questions notify; when false, approvals and questions do not consume the queue either | yes | yes |
| `notifyOnAborted` | `false` | Whether a manual interrupt (`aborted`) notifies; the body for that outcome is empty | yes | yes |
| `leadOnly` | `true` | Only the lead may notify: member turns are skipped, the tool is removed from member toolbars, and the guard blocks it | no | no |
| `command` | `notify-send` | Linux only: the notification executable (a name or an absolute path; arguments are not accepted) | no | no |
| `appName` | `DeepSeek Harness` | Application name; Linux `-a`, macOS `subtitle`, ignored on Windows | no | no |
| `urgency` | `normal` | Linux only: `low`/`normal`/`critical`, passed to `notify-send -u` as-is | no | no |
| `timeoutMs` | `8000` | Milliseconds for Linux `-t`; on Windows it only applies to tray balloons; ignored on macOS | no | no |
| `titleCompleted` | `''` | Fixed completion title; empty = use the session title | no | no |
| `titleError` | `''` | Fixed error title; empty = use the session title | no | no |
| `titleAttention` | `''` | Fixed title for blocked/max-tokens/interrupt; approvals and questions do not use it | no | no |
| `icon` | `icons/ok.png` | Linux only: the completion icon; relative to the plugin package directory, or an absolute path/`~/`/theme name | no | no |
| `iconError` | `icons/error.png` | Linux only: the error icon; falls back to `icon` when it cannot be resolved | no | no |
| `iconAttention` | `icons/attention.png` | Linux only: the waiting/blocked icon; falls back to `icon` when it cannot be resolved | no | no |
| `sound` | `sounds/bounce.ogg` | Completion sound; empty or a missing file = silent | no | no |
| `soundAttention` | `sounds/spring.ogg` | Waiting/blocked/approval/question sound | no | no |
| `soundError` | `sounds/fail.ogg` | Error sound; empty or missing falls back to `soundAttention` | no | no |
| `soundEnabled` | `true` | Global cue switch; off silences every cue while the popup, the unread mark and the Feishu copy still go out | yes | yes |
| `volume` | `0.85` | 0–1; mapped to the player on Linux/macOS, ignored on Windows; the detail page shows 0–100% | yes | yes |
| `player` | `''` | Linux only: the player command; when empty, probes `paplay`/`pw-play`/`ffplay`/`mpv`/`aplay` | no | no |
| `respectDnd` | `true` | Under Do Not Disturb suppress the whole reminder: no popup, cue or Feishu copy; when false, Do Not Disturb is not probed at all | yes | yes |
| `dndNotifyBlocked` | `false` | Under Do Not Disturb, still send blocked turns and blocking approval/question requests | yes | yes |
| `dndNotifyError` | `false` | Under Do Not Disturb, still send failed turns | yes | yes |
| `dndCommand` | `''` | Linux only: replaces the Do Not Disturb probe **executable**; empty uses the built-in quickshell probe | no | no |
| `feishuSend` | `false` | When on, every notification already decided to be sent is also sent once through the Feishu connector; desktop and Feishu do not affect each other | yes | yes |
| `feishuTarget` | `''` | Feishu recipient: `oc_…` a group chat, `ou_…` a user; empty = send to the currently signed-in account itself | yes | yes |
| `tool` | `true` | Whether to register the `notify` tool; when off, the guidance disappears with it (see the prompt) | no | no |
| `guidance` | `true` | Whether to inject the resident invocation policy and the per-turn decision reminder; also requires `tool: true` | no | no |
| `watchPresence` | `true` | Whether to subscribe to and apply presence; when false, the heartbeat stream is not subscribed and notifications are never blocked by presence | no | no |
| `suppressWhileChildrenRun` | `true` | When a turn ends with children still running, the automatic fallback is muted; queued messages are still sent | yes | yes |
| `presenceWindowMs` | `1500` | Host heartbeat validity in milliseconds; the client reports once per second | yes | yes |
| `activityHoldMs` | `6000` | Browser activity hold window in milliseconds; the Host does not read it, the client reads it fresh on every tick | yes | yes |
| `debugPresence` | `false` | Page only: shows the live heartbeat verdict in the detail page's developer area; the Host does not read it | yes | yes |
| `labelMaxChars` | `40` | How many characters of the session title to keep at most (including the fallback to the first prompt) | no | no |
| `detailMaxChars` | `180` | Truncation length for automatic bodies, error messages, questions and approval reasons; the fixed blocked/max-tokens copy is itself very short and does not pass through it | no | no |
| `debugLog` | `''` | When non-empty, appends one JSON line per event; empty = write nothing | no | no |
| `language` | `auto` | Language of the text the plugin writes itself: `auto` follows DSH, `zh`/`en` force it | yes | yes |

## 3. volatile semantics

The 16 volatile fields are: `presenceWindowMs`, `activityHoldMs`, `debugPresence`, `notifyOnCompleted`, `notifyOnError`, `notifyOnAttention`, `notifyOnAborted`, `soundEnabled`, `respectDnd`, `dndNotifyBlocked`, `dndNotifyError`, `suppressWhileChildrenRun`, `volume`, `feishuSend`, `feishuTarget`, `language`.

- **Why only these 16 can be changed from the panel**: the browser boot syncs only top-level volatile fields, and the schema the panel can read covers only them; non-volatile values are plain values at load time, with no reference that could be updated in place. To let the panel change a field, first declare it `.volatile()` in `Config`, then add it to the panel controls (see `docs/development.md`).
- **Why a write takes effect immediately**: the settings service writes the new value into the profile's settings document and updates the plugin row's volatile reference; the Host re-resolves it through `options.current()` on every decision, and the client receives the pushed `SyncedConfigRef`. Neither a plugin reload nor a page refresh is needed.
- **Why a write sometimes seems to have no effect**: fields that are not volatile (`enabled`, `command`, `icon*`, `debugLog` and so on) are fixed at activation, so a configuration change needs a plugin reload; `enabled` is the master switch but is not in `Config`, so the panel has no such control at all. `watchPresence`, `leadOnly`, `tool` and `guidance` are also decided at activation.
- **Agent-facing text stays English**: the `notify` tool's transcript receipt is read by the model, not the user, so it is English-only and does not follow `language`; changing the language affects popups and panel copy only.
- **The schema governs panel writes only**: the `min(1000).max(60000)` on `presenceWindowMs`, the `min(3000).max(600000)` on `activityHoldMs` and the union on `language` are constraints on the settings form; a hand-written `config` bypasses them and is subject only to the finite non-negative number check in `resolveOptions`.

## 4. The connector channel (`feishuSend` / `feishuTarget`)

With `feishuSend: true`, every notification that **has already passed the presence and Do Not Disturb gates** is additionally handed to the Feishu channel: the desktop popup still fires and Feishu sends one more copy. The two channels do not wait for each other, and a Feishu failure only writes `connector-failed`/`connector-skipped` logs without affecting the desktop. When `feishuTarget` is empty, the notification goes to the signed-in account detected by `lark-cli auth status`; `oc_…` is a group chat, and `ou_…` or any other non-empty value is a user open id.

- The channel uses the `lark-cli` that `@deepseek-ai/dsh-feishu` installed and signed in; the account probe is cached for 30 seconds and only runs on the first send. A machine without the CLI or without a sign-in does not make the plugin error out; it only skips.
- The "Connectors" group in the detail-page panel only enables its switch when the current DSH has the `connectorAccounts` service, the Feishu connector is installed, and `phase === 'connected'`; writing `feishuSend: true` directly in `config` bypasses this UI gating, and the Host still tries to send and logs truthfully.

## 5. `presenceWindowMs` and `activityHoldMs`

| Item | schema range | Panel track | Read by |
| --- | --- | --- | --- |
| `presenceWindowMs` | 1000–60000 ms | 1–10 s, step 0.5 | the Host, on every `watching()` decision |
| `activityHoldMs` | 3000–600000 ms | 3–600 s, step 1 | the client, on every tick's `compute()` |

The schema cap for `presenceWindowMs` is 60 seconds, but the panel's default track only reaches 10 seconds. These are not two sources of truth but two different constraints on the same field:

- The panel's `uiFromStored` clamps only the minimum, not the maximum; the row's `max` uses `Math.max(track cap, current value)`, so when the configuration file says 30 seconds, the page shows 30 seconds and widens the track to 30 seconds.
- Starting from the default 1.5 seconds, however, dragging can reach 10 seconds at most; to set more than 10 seconds you must edit the plugin row's `config` (this changes a volatile field, so it takes effect after one reload), after which the panel shows it truthfully and allows dragging back down.
- Why the default is so narrow: a 1-second heartbeat plus a 1.5-second default window is the common interval, and a longer Host tolerance window is better written into the configuration as a one-off setting. When reading this document, do not take the schema cap for the range the panel can drag to.

`activityHoldMs` is "whether the page still wants to report at all", and `presenceWindowMs` is "whether the Host still wants to trust the last report". Once the former expires the client stops its ticks; once the latter expires the Host decides you are away; do not mix the two up.

## 6. Common combinations

**Only errors and things I have to handle**

```yaml
notifyOnCompleted: false
notifyOnError: true
notifyOnAttention: true
notifyOnAborted: false
```

Normal completions no longer pop on their own; the lead can still speak up through the `notify` tool (queued messages are not limited by `notifyOnCompleted`).

**Only call me when I have been away for more than a minute**

```yaml
activityHoldMs: 60000
```

Note that this changes `activityHoldMs`, not `presenceWindowMs`. The former keeps the page reporting for a minute after the last interaction; the latter only decides how long a silent heartbeat is tolerated by the Host, and raising it also makes "the page is already closed" take longer to count as away.

**Do not get interrupted by popups while only reading**

```yaml
activityHoldMs: 300000
```

Five minutes without touching the mouse still counts as watching. Conversely, `watchPresence: false` is not "do not pop" but "never judge at all, always pop", so do not get it backwards.

**Popups only, no sound**

```yaml
soundEnabled: false
```

`soundEnabled: false` silences every cue but leaves the popup, the unread mark and the Feishu copy in place; Do Not Disturb is still probed because it gates the whole reminder. `respectDnd: true` suppresses popup, cue and Feishu copy while the system reports DND, and `dndNotifyBlocked` / `dndNotifyError` opt blocked and failed turns (including blocking approval/question requests) back in. `volume: 0` still spawns the player, and only an empty path truly does not spawn one; when `soundError` is empty it falls back to `soundAttention`.

**Still receive them while away from the computer**: `feishuSend: true`, `feishuTarget: ''`; first confirm the Feishu connector is authorized, and an empty recipient sends to the signed-in account itself.

**Debugging presence**

```yaml
debugLog: /tmp/dsh-attentive.log
debugPresence: true
```

The former makes the Host write one JSON line per decision (for the event table see `docs/modules.md`), and the latter shows the live verdict in the detail page's developer area; the two can be used independently.

## 7. Quick reference: how a change takes effect

| Change | How it takes effect |
| --- | --- |
| The 16 settings in the panel | Immediately, with no plugin reload and no page refresh |
| Editing the plugin row's `config` directly | Takes effect after a plugin reload; if the change touches the 16 volatile fields and is written through the settings service, it takes effect in place |
| The remaining 23 settings | Take effect after a plugin reload; among them the asset-like ones such as `command`/`player`/`dndCommand`/`icon*`/`sound*` use the new value on the next delivery after the reload |
| `enabled: false` | After a reload nothing pops at all; re-enabling also needs a reload |

Next: `docs/development.md` covers the build, test, extension and release workflows.
