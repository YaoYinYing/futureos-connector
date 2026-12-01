# futureos-connector

English | [简体中文](README.zh-CN.md)

A [magpie](https://usemagpie.ai) **agent plugin**: FutureOS becomes its own row on
magpie's **Agents** page, with FutureOS's name, FutureOS's icon, and its usage
counted under its own name instead of under whatever its HTTP client calls itself.

## Why it is needed

magpie credits a request to an agent by the API key it carries. FutureOS keeps
its provider configuration in JSON files of its own, so this plugin writes a
provider that points at magpie's gateway with the key `magpie-futureos` — and
magpie records every request made with that key as `futureos`. Measured on the
machine this was built on: a run started by FutureOS landed in
`~/.config/magpie/usage.jsonl` as `"agent":"futureos"` with `"req":"group/levin-power"`.

The same key gives magpie's Agents page, model picker and usage page a row, a name
and an icon for it, so FutureOS is picked and measured like any other agent.

## Install

**Do not install this plugin from magpie's own plugin browser.** magpie's
*Plugins → add plugin* installs the package and stops there: the agent module
refuses to load until `slot.js` has been pinned, and magpie has no way to run the
pin. The result is a plugin listed as installed, an error in `magpie plugin`
("didn't load: not pinned yet") and no FutureOS row on the Agents page. The
scripts below do the missing step — and they also create the provider inside
FutureOS, which no plugin can do at all.

### Quit FutureOS first

FutureOS's Agent is the only writer of `models.json` and `auth.json`. A provider
written underneath a running Agent is lost the next time it saves, so the
installer stops if FutureOS answers on its socket. Closing FutureOS's window quits
its embedded Agent too.

### macOS and Linux

```sh
curl -fsSL https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.sh | sh
```

Needs Node.js 18+ (`node --version`). Run it in a terminal, not inside another
app's sandbox.

On Linux, magpie's command line is the `magpie-cli-linux-amd64` release asset:
put it on PATH as `magpie`/`magpie-cli`, drop it in `~/.local/bin`, or pass
`MAGPIE=/path/to/magpie-cli`.

### Windows

PowerShell:

```powershell
irm https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main/install.ps1 | iex
```

Because the one-liner runs with `iex`, flags are not available; clone once for
`-List`, `-DryRun`, `-NoModels`, `-Force`, `-Link`, `-Magpie` and `-Spec`:

```powershell
git clone https://github.com/YaoYinYing/futureos-connector.git
cd futureos-connector
powershell -ExecutionPolicy Bypass -File .\install.ps1 -List     # what is set up now
powershell -ExecutionPolicy Bypass -File .\install.ps1           # set up and pin
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Link     # + a `magpie` command
```

**`install.ps1` has never been run on a real Windows machine.** FutureOS does ship
a Windows build (its docs list macOS, Windows and Linux), and the script uses the
same steps and the same `%USERPROFILE%\.future\agent` paths, but treat it as
reviewed, not proven. The macOS/Linux script is the one with a real run behind it.

### What the installer writes

FutureOS spreads the job over three files and magpie writes exactly one, so the
installer does the other two.

| file | what goes in | who writes it afterwards |
| --- | --- | --- |
| `~/.future/agent/models.json` | **one provider**, `magpie`: `api: openai-completions`, `baseUrl: http://127.0.0.1:3425/v1`, and magpie's catalogue as its model list, each name prefixed with its channel | FutureOS's Agent — re-run the installer to re-sync |
| `~/.future/agent/auth.json` | `magpie: { type: "api_key", key: "magpie-futureos" }` | the installer |
| `~/.future/agent/settings.json` | `defaultModel`, and the pinned path into `slot.js` | magpie, when you pick a model |

Every write leaves a `*.bak-<timestamp>` copy beside the original, and nothing is
written when a value is already right. Files are merged, not replaced: the
providers, keys and settings you already had are left alone.

## How a model gets chosen

FutureOS names its default model as one string, `defaultModel`, spelled
`"<provider>/<model id>"`. magpie writes the bare model id it picked at the path
the plugin declares. Those two spellings are why this plugin writes two keys:

| key in `settings.json` | value | read by |
| --- | --- | --- |
| `defaultModel` | `magpie/group/levin-power` | FutureOS, when a session starts |
| `magpieModel` | `group/levin-power` | magpie's Agents row (what it shows and reads back) |

## One provider, and why the model list has to exist

The connector adds exactly **one** provider to FutureOS — `magpie`, pointing at the
gateway — and never turns magpie's channels into providers of their own. Channels
come and go; written into another app's configuration as structure, every change
would need a migration.

The model *list* is different, and it is FutureOS's constraint rather than a
choice here. Measured on FutureOS 2.1.2:

- FutureOS will not pass an undeclared model id through to the gateway. Point
  `defaultModel` at an id the provider does not list and the call falls back to the
  provider's first model and fails (`"req":"sentinel"`, `"served":null`).
- A provider's model list is read when the Agent starts. Rewriting `models.json`
  on disk while the Agent runs changes nothing until FutureOS restarts.

So a list has to be written, and it cannot be a live view. It is **derived data**,
not structure: one provider, magpie's ids verbatim, and the channel carried in each
model's *name*:

| id (what magpie routes) | name (what the picker shows) |
| --- | --- |
| `auto/Qwen` | `auto: Qwen` |
| `west-lake-ts/Qwen` | `west-lake-ts: Qwen` |
| `ollivander/Qwen` | `ollivander: Qwen` |
| `west-lake-local-tunnel/Qwen` | `west-lake-local-tunnel: Qwen` |

The channel goes **first** because FutureOS truncates long names in the picker
(`DeepSeek V4.1 Flash 1…`) — a suffix would be the part cut off. It also cannot be
a `·`: FutureOS refuses such a name outright (`failed to save …: provider model
name is invalid or too long`, and the same for Chinese).

Re-run the script to refresh the list when magpie's catalogue changes; nothing else
in FutureOS moves, and a model magpie drops disappears from the picker instead of
lingering as a dead provider.

`magpieModel` is not a FutureOS setting; FutureOS leaves unknown keys untouched,
and magpie removes it again when you disconnect. Everything magpie writes is
remembered key by key and put back on `magpie futureos default`.

## The flow

1. **Install, one command** — `install.sh` (below). It adds the plugin, writes
   magpie's provider into FutureOS and remembers what FutureOS looked like before.
2. **magpie → Agents → the FutureOS row → pick a model or a routing group.**
   magpie's own catalogue is what the row lists, so `group/…` and `auto/…` groups
   are there alongside single models.
3. **Start FutureOS and just use it.** The model you picked is `defaultModel`.
4. **Switch inside FutureOS** — its own model picker lists every magpie model,
   each name prefixed with the channel it arrives through (`west-lake-ts: Qwen`,
   `auto: DeepSeek V4.1 Flash 1017`). Picking one takes effect on the next
   message; no restart, and magpie's row follows along because both read the same
   key.
5. **Quit FutureOS, then put it back** — with FutureOS closed:

   ```sh
   sh install.sh --uninstall      # or: .\install.ps1 -Uninstall
   ```

   That removes the plugin, this connector's provider and key, and puts
   `settings.json`, `models.json` and `auth.json` back exactly as the installer
   found them — deleted, if FutureOS had none (a factory-default install).

   **`magpie futureos default` alone is not enough** — measured: it does restore
   `defaultModel` to `""` and the file stays restored even with FutureOS running,
   but a run afterwards still went through magpie (`"req":"group/levin-power"`),
   because the provider and its 57 models are still in `models.json` and FutureOS
   falls back to a magpie model. magpie's disconnect only puts back keys inside the
   one file a plugin names; the provider is in another file. Use `--uninstall`.

## If you must do it by hand

Only for debugging an install. Adding the plugin in magpie's UI is not enough
(see above), so the steps are exactly what the installer runs:

```sh
magpie plugin add github:YaoYinYing/futureos-connector
node ~/.config/magpie/plugins/node_modules/futureos-connector/tools/pin-slot.mjs
magpie plugin off futureos-connector
magpie plugin on  futureos-connector
```

Mind the two names magpie uses. The **package** name,
`futureos-connector`, is what `plugin add/off/on/list` take. The **agent** id,
`futureos`, is what model selection takes:

```sh
magpie futureos group/levin-power   # pick a model for this agent
magpie futureos                     # show it
magpie futureos default             # disconnect, restore FutureOS's setting
```

You can also do the provider part with FutureOS's own CLI, which is what the
desktop's Providers page does — useful to check the connector did the same thing:

```sh
future models provider set magpie --name magpie --api openai-completions \
  --base-url http://127.0.0.1:3425/v1 --key magpie-futureos
future models providers --json      # hasApiKey: true, and the model list
```

That needs FutureOS's Agent running, which is the one case where writing the
provider is its job rather than the installer's.

## Why `pin-slot` exists

magpie's agent plugins run in `moejs` inside magpie's own process — no Node, no
`fs`, no `process.env`, no way to run a command. They may write **only key paths
that already exist** in one JSON file. FutureOS's configuration is three files,
and only one of them (`settings.json`) holds something magpie should change at
runtime.

So `tools/pin-slot.mjs` does the rest, once:

| command | what it does |
| --- | --- |
| `node tools/pin-slot.mjs` | create/refresh the `magpie` provider, sync magpie's catalogue, store the key, pin `settings.json` |
| `--list` | print the paths, the provider, the key and how many models it has |
| `--dry-run` | say what it would change, write nothing |
| `--no-models` | leave the provider's model list alone |
| `--force` | write even if FutureOS is running, and overwrite a `magpie` provider that points somewhere else |
| `--gateway <url>` | magpie's gateway, default `http://127.0.0.1:3425/v1` |
| `--key <key>` | the agent key, default `magpie-futureos` |
| `--dir <path>` | FutureOS's home if it is not `~/.future` (or `FUTURE_HOME`) |

One detail it does not leave to chance: **`defaultModel` must exist in
`settings.json` before magpie first writes it.** magpie restores what each key held
before it wrote, and a key that was absent comes back as a value rather than being
removed — measured on magpie 0.1.5085, where disconnecting after magpie created
the key left `defaultModel` behind. So the installer adds `"defaultModel": ""`
when the key is missing; FutureOS reads that as "no default model", which is what
a config without the key meant anyway.

## Limitations

- **The model list is a snapshot.** magpie's catalogue is copied into FutureOS when
  you install, because FutureOS will not pass an undeclared id through and reads a
  provider's list only when its Agent starts. Models and channels magpie gains
  later are missing until you re-run the installer (quit FutureOS first). The
  Agents row can still pick them; FutureOS will not find them.
- **The channel lives in the model name.** It is the only per-model text FutureOS
  shows besides the id, and a `·` or Chinese is refused, so it reads
  `west-lake-ts: Qwen` rather than `Qwen · west-lake-ts`.
- **`magpieModel` is one stray key.** FutureOS ignores settings keys it does not
  know, and magpie removes the key on disconnect — but if FutureOS ever rewrote
  `settings.json` from a typed struct instead of merging, the key would disappear
  and magpie's row would stop showing the current model. `defaultModel` itself is
  a real FutureOS setting and would survive.
- **No prices.** magpie's `/v1/models` quotes prices per token in a currency
  FutureOS asks for per 1M tokens; guessing the currency would mislabel every
  request, so the connector copies name, context window, max output, image input
  and reasoning flags only.
- **The provider needs `openai-completions`.** FutureOS accepts only
  `openai-completions`, `openai-responses` and `anthropic`; `openai` is refused as
  "unsupported provider API type". The connector uses `openai-completions`, the
  protocol magpie's gateway serves for `/v1/chat/completions`.
- **FutureOS's own picker still offers everything else.** This plugin does not
  hide or remove other providers; it adds one and points the default model at it.
- **Disconnecting in magpie is not the same as uninstalling.** magpie's disconnect
  restores the keys it wrote — `defaultModel` among them — and that part holds even
  while FutureOS runs (no rewrite from its side was observed). What it cannot do is
  remove the provider from `models.json`, so FutureOS keeps listing magpie's models
  and falls back to one of them (`"req":"group/levin-power"` with `defaultModel`
  empty, measured). `install.sh --uninstall` removes everything and restores the
  files.
- **The picker is a snapshot of magpie's catalogue.** Switching inside FutureOS
  works instantly for the models that are listed; a model magpie adds later needs
  one re-run of the installer (FutureOS quit) to appear.
- **One agent, one provider id.** The connector owns the provider id `magpie`. If
  you already had a provider by that name pointing elsewhere, it refuses unless you
  pass `--force`.

## Verified

macOS 27.0.1 (arm64), FutureOS 2.1.2 (`com.futureos.desktop`, Developer ID: Future Gene
Technology (hangzhou) Co., Ltd), magpie 0.1.5085, Node 26.12.0:

- FutureOS had never been configured: no `models.json`, no `settings.json`, no
  `auth.json` — the fresh-install case.
- `node tools/pin-slot.mjs` created the `magpie` provider with all 64 models from
  magpie's `/v1/models`, stored the key in `auth.json`, and pinned
  `SETTINGS = "~/.future/agent/settings.json"`. FutureOS's Agent started on it and
  listed the provider with `hasApiKey: true`.
- `magpie plugin add` + `plugin on` → `magpie ls` shows the FutureOS row pointing
  at `~/.future/agent/settings.json`.
- `magpie futureos group/levin-power` → `settings.json` gained
  `"defaultModel": "magpie/group/levin-power"` and `"magpieModel": "group/levin-power"`;
  `magpie futureos` shows the model.
- With FutureOS's Agent running, `future run --no-wait "Reply with exactly: ok"`
  produced a usage row `"agent":"futureos"`, `"req":"group/levin-power"`,
  `"served":"deepseek-flash"` in `~/.config/magpie/usage.jsonl` — the whole chain,
  FutureOS → magpie's gateway → the model behind it.
- `magpie futureos default` put `settings.json` back **byte for byte** (`cmp`
  against a copy taken before connecting: identical); the stray `magpieModel` key
  is gone.
- Without the pin, the plugin refuses to load and `magpie ls` has no FutureOS row.

Then the five-step flow, end to end on a factory-default FutureOS (macOS 27.0.1,
FutureOS 2.1.2, magpie 0.1.5085), with `~/.future/agent` holding none of
`settings.json` / `models.json` / `auth.json`:

- `curl …/install.sh | sh` → plugin added, provider `magpie` created with 57
  models, snapshot taken recording that all three files were absent.
- `magpie futureos group/levin-power` → `defaultModel` = `magpie/group/levin-power`.
- A run used it: `"req":"group/levin-power"`, `"served":"deepseek-flash"`,
  `"agent":"futureos"`.
- **Switching with the Agent left running** (the same key FutureOS's picker
  writes): to `magpie/auto/Qwen` → next run `"served":"Qwen"`; to
  `magpie/west-lake-ts/Qwen` → next run `"req":"west-lake-ts/Qwen"`, no restart.
- `magpie futureos default` → `settings.json` back to `{"defaultModel": ""}`.
- `sh install.sh --uninstall` → all three files deleted (factory), plugin removed,
  `magpie ls` shows no FutureOS row. A sandbox run with a user's own provider
  present restored all three files **byte for byte** instead.

Naming the channels took three attempts, each decided by measurement (magpie
0.1.5085): a per-channel provider (`magpie-west-lake-ts`) worked end to end —
`defaultModel: "magpie-west-lake-ts/west-lake-ts/Qwen"`, a run produced
`"agent":"futureos"`, `"req":"west-lake-ts/Qwen"` — but wrote magpie's changing
structure into FutureOS. A single slot model that the plugin rewrites on connect is
impossible: a `models.json` rewrite is ignored until the Agent restarts, so every
model switch would need a FutureOS restart. What ships is one provider with the
channel in each model's name: 57 ids, 0 duplicate names, and a run on
`magpie/group/levin-power` produced `"req":"group/levin-power"` with
`"agent":"futureos"`.

Two things the build hit that later bit someone, both fixed here: a local
`magpie plugin add ./dir` needs `main` in `package.json`, and a long `data:` URI in
`icon-data.js` has to be one line — moejs rejects a string literal broken across
lines.

## Icon

`icon-data.js` holds FutureOS's application icon (128 px PNG) as a `data:` URI,
taken from `FutureOS.app/Contents/Resources/icon.icns`; `icon.png` is the same
picture for this README and the repository card. magpie decodes it once into
`~/.config/magpie/icons/<hash>.png` and uses it on the agent row, in its model
picker and on the usage page.

The icon is FutureOS's application icon and belongs to FutureOS; it is here only to
label FutureOS's own row, as other magpie agents do. Swap it for your own picture
if you publish a fork.

## License

MIT — see [LICENSE](LICENSE).
