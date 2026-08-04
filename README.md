# cswap Usage (Multi-Account)

> 中文說明請見 **[README.zh-TW.md](README.zh-TW.md)**.

A VSCode status bar item showing Claude 5h / 7d usage for **every** account managed by [claude-swap](https://github.com/realiti4/claude-swap) — not only the one you happen to be logged into. Switch accounts from a panel, or let it switch for you.

Every other Claude usage extension on the Marketplace shows a single account. This one shows all of your `cswap` slots at once, which is what [CodexBar](https://github.com/steipete/CodexBar) does in the macOS menu bar — but inside the editor.

## Requirements

- [claude-swap](https://github.com/realiti4/claude-swap) installed and holding at least one account (`cswap --list` should work).
- VSCode 1.85 or newer.

## Install

Grab the `.vsix` from [Releases](https://github.com/PolarbearChiaFeng/vscode-cswap-usage/releases) and install it:

```bash
code --install-extension vscode-cswap-usage-0.12.0.vsix
```

Then reload the window. Not on the Marketplace — see [Why it is not published](#why-it-is-not-published).

## The status bar

One item, always visible:

```
Usage ▸work 61% | home 44% · auto off
Usage ▸work 61% | home 44% · auto on
Usage ▸work 61% | home 44% · auto blocked      ← turns red
```

- The leading `Usage` / `Remain` is the current direction, shown once for the whole line.
- `▸` marks the active account; it always sorts first. Accounts are separated by `|`.
- Each number is the **binding window** — the higher of the account's 5h and 7d utilisation. That is the window that will stop you first, and the one that decides whether to switch.
- The trailing `auto on` / `auto off` / `auto blocked` is the automatic-switching state. **Both on and off are spelled out**; showing the label only when enabled would make "off" an invisible state.
- Click it to open the panel.

Colours use only the two status bar colours VSCode provides: warning background at `warnThreshold` (default 75%), error background at `errorThreshold` (default 90%, matching `cswap auto`'s switch threshold) or whenever auto switching is blocked. No custom colours.

## The tooltip

Hover for the full picture, with bars:

```
work — active  you@company.example

█▊░░░░░░░░  5 hours   17%  resets in 4h 35m
██▎░░░░░░░  7 days    22%  resets in 2d 19h

Last updated 15:23 (4 min ago)

home  you@personal.example

░░░░░░░░░░  5 hours    0%
███▊░░░░░░  7 days    37%  resets in 1d 16h

Last updated 15:19 (8 min ago)
```

`Last updated` is the time cswap last actually fetched that account's usage from upstream (`usageFetchedAt`, converted to local time) — **not** the time this extension last ran the CLI. Those differ a lot, because the CLI serves from a local store inside cswap's freshness window. A `⚠` appears once the data is more than 10 minutes old.

Every non-active account also gets a `⇄ Switch to <alias>` shortcut button here.

## The panel

Click the status bar item, or run `cswap Usage: Open Panel`. It is a native QuickPick, so it appears top-centre and never fights with anything in the corner:

```
cswap accounts — showing Usage (percentage consumed)

  ▸ work            Usage 57%   (active)
      5h 57% (3h 44m)   ·   7d 27% (2d 18h)   ·   updated 2 min ago
    home            Usage 38%
      5h 16% (4h 34m)   ·   7d 38% (1d 15h)   ·   updated 1 min ago
  ────────────────
  ⟳ Turn auto switch ON   currently OFF — accounts only change when you ask
  ⇄ Show Remain           percentage left
  ↻ Refresh now           re-read cswap (auto every 60s)
```

- Pick a non-active account to switch to it. The active one is not selectable.
- Toggle auto switching, or flip between Usage and Remain, right here.
- **Every result is shown in the panel title.** There are no notification popups anywhere in this extension — several of them stacking in the corner is unreadable, which is exactly the problem this panel replaced.
- The panel stays open during a switch (`ignoreFocusOut`) and shows a busy indicator.

There are no bars in the panel: a QuickPick `detail` is a single line, and two 10-cell bars plus percentages and reset times overflow it — the bars end up costing the numbers. Bars live in the tooltip, where a code block gives both room and a monospace font.

## Switching accounts

From the panel, or from the tooltip shortcut button. Either way it runs `cswap switch <slot> --json` and reports the outcome in the panel title:

| cswap exit code | Panel title |
|---|---|
| `0` switched | `Switched to X — macOS applies within ~30s (reopen the Claude Code tab to apply now)` |
| `2` no action | `Already on X — nothing changed` |
| `3` no viable target | `Could not switch: no viable target — <reason>` |
| `1` or other | `Switch failed (exit N): <reason> — see the cswap Usage output` |

Every switch is written to the `cswap Usage` output channel with `from`, `to`, `reason` and exit code, so you can reconstruct what happened.

### Why switching is safe while Claude Code is running

Per cswap's own source (`claude_locks.py`, whose protocol notes were verified against the claude-code 2.1.218 bundle), swapping credentials is done **while holding Claude Code's own advisory locks** (`.oauth_refresh.lock` and the legacy `~/.claude.lock`). That closes the one real race: Claude Code's token refresh reads credentials, refreshes over the network and saves, all under both locks — a swap landing inside that window would be overwritten by the refreshed old-account token. Under the lock, Claude Code's own re-read sees the swapped, non-expired credential and aborts its refresh instead.

A running Claude Code does not block a switch either. cswap's `SessionError` only guards destructive operations (removing an account, overwriting a slot, `--purge`) against live `cswap run` session-mode instances.

## Auto switch

**Off by default.** Turn it on from the panel, or set `cswapUsage.autoSwitch`. The status bar always shows which state it is in.

While on, every poll also runs `cswap auto --once --json`, which switches away from the active account once it nears its limit.

### Four things to know before turning it on

1. **It changes accounts while you are working.** You may be doing work for one account and get moved to another; on macOS the change takes effect within ~30s, so you will not notice at the moment it happens. Every automatic switch goes to the output channel, and the next time you open the panel the title shows `Auto-switched to X`.
2. **It can move you off an account you picked by hand.** It only looks at which account has quota left; it does not know why you chose that one. cswap's `autoswitch.cooldownSeconds` (default 300) only absorbs part of this.
3. **When no account has quota left it cannot help.** The status bar then shows `auto blocked` and turns red, and the panel title says `Auto switch blocked: no account has quota left`. This is the only automatic state that changes colour on its own.
4. **Turning it off clears the blocked state** — the red background does not linger.

### Implementation constraints

- **`cswap auto --once`, never a resident loop.** The long-running `cswap auto` is a foreground poller; one per VSCode window would mean several engines competing. Per cswap's `autoswitch.py`, `--once` persists cooldown and quarantine in a shared file under a dedicated lock, "so cron-driven `cswap auto --once` ticks behave across processes" — which is exactly the coordination multiple windows need.
- **Thresholds, cooldown and strategy come from cswap** (`autoswitch.threshold`, `cooldownSeconds`, `hysteresisPct`, `strategy`, `unhealthyTicks`, `model`). This extension does not keep a second copy that can drift.
- **No automatic evaluation while a manual switch is in flight**, so two things never touch credentials at once.
- `autoswitch.includeApiKeyAccounts` excludes per-token-billed accounts by default, and this extension offers no shortcut to enable it.

## Settings

| Setting | Default | Notes |
|---|---|---|
| `cswapUsage.executablePath` | `~/.local/bin/cswap` | A VSCode subprocess does not always inherit `~/.local/bin` on its PATH, so this defaults to an absolute path |
| `cswapUsage.refreshIntervalSeconds` | `60` | Minimum 60; see below for why this does not affect API load |
| `cswapUsage.format` | `number` | `number` (binding window only) or `full` (both windows) |
| `cswapUsage.displayMode` | `used` | `used` (prefix `Usage`) or `remaining` (prefix `Remain`). Toggle it from the panel |
| `cswapUsage.autoSwitch` | `false` | Automatic switching. Toggle it from the panel |
| `cswapUsage.warnThreshold` | `75` | Percentage consumed that turns the status bar to the warning colour |
| `cswapUsage.errorThreshold` | `90` | Percentage consumed that turns the status bar to the error colour |
| `cswapUsage.statusBarPriority` | `100` | Status bar sort weight; higher sits further left |

Changing a setting repaints immediately — no reload, and no extra `cswap` call, because the repaint uses the data already fetched.

`displayMode` drives the numbers **and** the bars together, so they always point the same way; showing "47% used" next to a bar drawn as "53% left" would be actively misleading. The thresholds always keep their *consumed* meaning and never flip with it, so 75/90 do not silently become 25/10.

## Refresh rate, and why live numbers are impossible

The poll interval **does not change how many requests reach the Claude API.** Per cswap's `poll_policy.py`, `SERVE_TTL_S = 180` is a freshness floor shared by every collector: anything newer is served from the local store without a fetch, so "the maximum sustained rate on one token is 1/SERVE_TTL_S regardless of how many surfaces are open". Polling more often only surfaces the store's latest value sooner. Measured: three `cswap --list --json` calls in a row return an identical `usageFetchedAt` while `usageAgeSeconds` climbs.

The real ceiling is upstream. The same source records a measurement from 2026-07-11: `/api/oauth/usage` enforces a per-token budget of roughly **28–30 requests per rolling 60 minutes** for non-first-party clients, and it is *not* a refilling bucket — capacity returns only as old requests age out of the trailing hour, so a burst saturates the token for up to a full hour and pausing does not restore headroom early. cswap therefore targets at most one request per three minutes.

So "recompute my usage right now" cannot be built. Bypassing cswap to call the API directly would backfire: it spends the same token budget cswap and Claude Code share, and a 429 pushes cswap's backoff out to 1800s — leaving you with *older* numbers, not fresher ones.

The moment that genuinely needs speed is already covered: cswap has an urgent mode (`URGENT_INTERVAL_S = 60`) that kicks in when the active account is within 15% of the switch threshold *and* usage is actually moving. A 60-second poll here picks those updates up immediately.

## Why the tooltip sometimes takes a moment

Not the data. `item.tooltip` is a pre-built `MarkdownString`; hovering just paints something that already exists. This extension runs nothing, calls nothing and waits on nothing at hover time.

The delay is VSCode's own `workbench.hover.delay`, whose default is `1500` on macOS and `500` elsewhere. Lower it if you want hovers to appear at once:

```json
"workbench.hover.delay": 150
```

That is a global VSCode setting and affects every workbench hover, not just this one.

## Why the status bar shows numbers, not charts

Earlier versions drew bars in the status bar. They were removed, for reasons worth recording:

- **VSCode's own UX guidelines** list, under Don't: add custom colours, and add more than one status bar item. Under Do: use short text labels. So there is exactly one item and only the two official colours, and neither is configurable.
  <https://code.visualstudio.com/api/ux-guidelines/status-bar>
- **Status bar crowding is a known, unresolved problem** — extensions push items off the right edge. Width is treated as a hard constraint here, not a preference.
  <https://github.com/microsoft/vscode/issues/117861>
- **`░▒▓` are shade characters, not solid blocks**, and always show seams when tiled. The standard technique for a horizontal text bar is eighth blocks (U+258F `▏` … U+2588 `█`): repeat the full block, finish with one partial block. Ten cells then carry eighty levels.
  <https://mike42.me/blog/2018-06-make-better-cli-progress-bars-with-unicode-block-characters>
- **`▁▂▃▄▅▆▇█` have measured defects**: U+2581, U+2584 and U+2588 are narrower than their neighbours, and U+2584 and U+2588 drop below the baseline in many fonts. Both are font-dependent, and the status bar uses a proportional UI font — the worst place for them.
  <https://blog.jonudell.net/2021/08/05/the-tao-of-unicode-sparklines/>
- **Sparklines trade absolute precision for pattern**, and are not meant to be read on their own when making a decision. The status bar answers "which account has quota, should I switch?" — a decision. So it carries numbers, and the charts live in the tooltip where a code block guarantees a monospace font.
  <https://www.edwardtufte.com/notebook/sparkline-theory-and-practice-edward-tufte/>

Tooltip alignment does not rely on Markdown tables. Columns are padded by display width (full-width characters count as two), so labels of different lengths still line up.

## Compatibility

Only `schemaVersion: 1` is parsed. cswap's JSON contract is additive — new fields may appear and consumers should ignore unknown ones — so additions are safe. But if `schemaVersion` moves to 2, this extension stops parsing and says so, rather than reinterpreting fields whose meaning may have changed.

## What this extension does not do

- It never changes accounts on its own while auto switch is off. Verified: with it off, `cswap auto` is not executed at all.
- It never reads or touches the Keychain or credential files, and never calls Claude's API directly. Everything goes through the `cswap` CLI.

`cswap` reflects the state of the shared credential store, which is not guaranteed to equal the token a particular running Claude Code process holds in memory. The "active" marker therefore describes the credential layer.

## Why it is not published

The Marketplace is not the goal. Publishing carries an ongoing cost — other people's issues, upstream breakage becoming their problem — while the benefit to the only current user is zero. A public repository already lets anyone read it and install the VSIX, without a maintenance promise. If it turns out people actually use it, that decision can be revisited.

## Development

```bash
npm install
npm run compile
npx @vscode/vsce package        # produces the .vsix
```

The UI is English throughout; the code comments and `README.zh-TW.md` are in Traditional Chinese.

## License

MIT — see [LICENSE](LICENSE).
