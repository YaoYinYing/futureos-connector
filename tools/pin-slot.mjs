#!/usr/bin/env node
// Set up magpie's provider inside FutureOS, and pin the one setting magpie may
// write. Run by install.sh / install.ps1, or by hand once.
//
//   node tools/pin-slot.mjs              set up + sync magpie's model catalogue + pin
//   node tools/pin-slot.mjs --list       show what is set up now, change nothing
//   node tools/pin-slot.mjs --dry-run    say what it would change, write nothing
//   node tools/pin-slot.mjs --no-models  keep the provider's model list as it is
//   node tools/pin-slot.mjs --force      write even if FutureOS is running
//
// Why this exists: a magpie agent plugin runs in moejs, with no fs, no
// process.env and no way to run a command, so it can neither read FutureOS's
// files nor create a provider. FutureOS also splits the job over three files —
// models.json (the provider), auth.json (its key) and settings.json (which model
// is the default) — while magpie writes exactly one. This script does the two
// parts a plugin cannot and pins the third:
//
//   settings.json  the path magpie writes, and `defaultModel` must exist there
//                  before magpie first touches it: magpie restores what a key
//                  held before, and a key that was absent comes back as a value
//                  rather than being removed. Measured on magpie 0.1.5085.
//   models.json    one provider, `magpie`, whose models are magpie's own, so
//                  `defaultModel: "magpie/<id>"` resolves for any model the
//                  Agents row can pick.
//   auth.json      the API key for that provider id. It is the key, not the
//                  client string, that makes magpie's usage page say
//                  "FutureOS".
//
// Everything is idempotent: files are written only when a value really changes,
// and each write leaves a .bak-<timestamp> copy beside the original.

import { readFileSync, writeFileSync, existsSync, copyFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { homedir, platform } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SLOT_FILE = join(HERE, "..", "slot.js");

const AGENT_ID = "futureos";
const DEFAULT_GATEWAY = "http://127.0.0.1:3425/v1";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const value = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

if (flag("help") || flag("h")) {
  console.log(
    readFileSync(fileURLToPath(import.meta.url), "utf8")
      .split("\n")
      .slice(1, 15)
      .map((l) => l.replace(/^\/\/ ?/, ""))
      .join("\n"),
  );
  process.exit(0);
}

const LIST = flag("list");
const DRY = flag("dry-run");
const FORCE = flag("force");
const NO_MODELS = flag("no-models");
const PROVIDER = value("provider") || "magpie";
const GATEWAY = (value("gateway") || process.env.MAGPIE_GATEWAY || DEFAULT_GATEWAY).replace(/\/+$/, "");
const KEY = value("key") || process.env.MAGPIE_AGENT_KEY || `magpie-${AGENT_ID}`;

const say = (s = "") => console.log(s);
const warn = (s) => console.error(`pin-slot: ${s}`);
let failed = false;
const fail = (s) => {
  failed = true;
  console.error(`pin-slot: ${s}`);
};

// ---------------------------------------------------------------- where FutureOS is

function futureHome() {
  const explicit = value("dir");
  if (explicit) return explicit;
  if (process.env.FUTURE_HOME) return process.env.FUTURE_HOME;
  return join(homedir(), ".future");
}

const HOME_DIR = futureHome();
const AGENT_DIR = join(HOME_DIR, "agent");
const SETTINGS = value("config") || join(AGENT_DIR, "settings.json");
const MODELS = join(AGENT_DIR, "models.json");
const AUTH = join(AGENT_DIR, "auth.json");
const SOCKET = join(HOME_DIR, "run", "agent.sock");

// fold /Users/you and C:\Users\you to ~ so the pinned path survives a rename of
// the home folder, and stays readable in the repo
function fold(file) {
  const home = homedir();
  if (file === home) return "~";
  if (file.startsWith(home + "/") || file.startsWith(home + "\\")) return "~" + file.slice(home.length);
  return file;
}

// ---------------------------------------------------------------- small JSON helpers

function readJson(file, fallback) {
  if (!existsSync(file)) return { value: fallback, existed: false };
  const raw = readFileSync(file, "utf8");
  if (!raw.trim()) return { value: fallback, existed: true };
  try {
    return { value: JSON.parse(raw), existed: true, raw };
  } catch (err) {
    fail(`${file} is not valid JSON (${err.message}); leaving it alone`);
    process.exit(1);
  }
}

let stamp = null;
function backup(file) {
  stamp ??= new Date().toISOString().replace(/[:.]/g, "-");
  const copy = `${file}.bak-${stamp}`;
  copyFileSync(file, copy);
  return copy;
}

// write only when the serialised value differs; keep the 2-space style FutureOS
// itself writes, and everything this script does not understand
function writeJson(file, value, existedBefore, rawBefore) {
  const next = JSON.stringify(value, null, 2) + "\n";
  if (existedBefore && rawBefore === next) return { changed: false };
  if (existedBefore && rawBefore !== undefined && sameJson(rawBefore, next)) return { changed: false };
  if (DRY) return { changed: true, wouldWrite: true };
  const saved = existsSync(file) ? backup(file) : null;
  writeFileSync(file, next);
  return { changed: true, backup: saved };
}

function sameJson(a, b) {
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- is FutureOS running?

function agentAnswers(timeoutMs = 700) {
  if (platform() === "win32") return null; // named pipes, not a unix socket
  if (!existsSync(SOCKET)) return false;
  return new Promise((resolve) => {
    const sock = connect(SOCKET);
    const done = (answer) => {
      sock.destroy();
      resolve(answer);
    };
    sock.setTimeout(timeoutMs);
    sock.once("connect", () => done(true));
    sock.once("timeout", () => done(false));
    sock.once("error", () => done(false));
  });
}

// ---------------------------------------------------------------- magpie's catalogue

async function fetchCatalogue() {
  const url = `${GATEWAY}/models`;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: { Authorization: `Bearer ${KEY}` },
    });
    if (!res.ok) return { error: `${url} answered ${res.status}` };
    const body = await res.json();
    const list = Array.isArray(body?.data) ? body.data : null;
    if (!list) return { error: `${url} did not return a model list` };
    return { models: list.map(toProviderModel).filter(Boolean) };
  } catch (err) {
    return { error: `${url}: ${err.message}` };
  }
}

// magpie's /v1/models -> the model list of ONE provider.
//
// FutureOS keeps a provider's model list in models.json and reads it when its
// Agent starts (measured: a rewrite on disk while the Agent runs is ignored until
// it restarts), and it will not pass an undeclared id through to the gateway
// (measured: it falls back to the provider's first model and the call fails). So
// the catalogue has to be written down somewhere — that part is FutureOS's
// design, not a choice of this connector.
//
// What is a choice: the connector keeps exactly ONE provider, `magpie`, and never
// turns magpie's channels into providers of their own. Channels come and go, and
// baking them into another app's configuration as structural state means every
// change needs a migration. Instead each model's NAME carries its channel
// ("west-lake-ts: Qwen"), which is derived data, refreshed by re-running this
// script. The channel goes first because FutureOS truncates long names in its
// picker ("DeepSeek V4.1 Flash 1…") and a suffix would be the part cut off.
function channelOf(id) {
  const cut = id.indexOf("/");
  return cut > 0 ? id.slice(0, cut) : "";
}

// model names must be printable ASCII: "·" and Chinese are refused with
// "provider model name is invalid or too long" (measured on FutureOS 2.1.2)
function cleanName(m, id) {
  const raw = String(m?.display_name || m?.magpie_label || id);
  const ascii = raw.replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim();
  const name = ascii || id.slice(id.indexOf("/") + 1) || id;
  const channel = channelOf(id);
  const full = channel ? `${channel}: ${name}` : name;
  return full.length > 60 ? full.slice(0, 60).trim() : full;
}

// magpie's /v1/models -> one entry in FutureOS's provider. Prices are left out on
// purpose: magpie quotes them per token in a currency FutureOS asks for per 1M
// tokens, and guessing the currency would mislabel every request.
function toProviderModel(m) {
  const id = String(m?.id ?? "");
  if (!id) return null;
  const input = Array.isArray(m?.modalities?.input) ? m.modalities.input : ["text"];
  return {
    id,
    name: cleanName(m, id),
    modalities: input.includes("image") ? ["text", "image"] : ["text"],
    contextWindow: Number(m?.context_window || m?.context_length || 0) || 128000,
    maxTokens: Number(m?.max_output_tokens || 0) || 16384,
    reasoning: Boolean(m?.reasoning),
  };
}

// the connector's single provider, holding the whole catalogue
function buildProviders(models) {
  return new Map([
    [
      PROVIDER,
      {
        name: PROVIDER,
        api: "openai-completions",
        baseUrl: GATEWAY,
        models,
      },
    ],
  ]);
}

// ---------------------------------------------------------------- snapshot

// What FutureOS looked like before this connector touched it, so `--uninstall`
// can put it back exactly: FutureOS's provider list is not something magpie can
// restore on disconnect (magpie only restores keys in the one file a plugin
// names), and the provider this connector adds lives in models.json.
const SNAPSHOT = join(AGENT_DIR, ".magpie-connector-original.json");

function takeSnapshot() {
  if (existsSync(SNAPSHOT)) return null; // first install only: never overwrite the original
  const snap = { createdAt: new Date().toISOString(), futureHome: HOME_DIR, files: {} };
  for (const [name, file] of [["settings", SETTINGS], ["models", MODELS], ["auth", AUTH]]) {
    snap.files[name] = existsSync(file) ? { existed: true, raw: readFileSync(file, "utf8") } : { existed: false };
  }
  if (DRY) return snap;
  writeFileSync(SNAPSHOT, JSON.stringify(snap, null, 2) + "\n");
  return snap;
}


// after our keys are removed, if the document is what the snapshot held, write the
// snapshot's own text back so the file keeps its original formatting
function restoreIfSame(file, value, snapEntry, existed) {
  if (!existed || !snapEntry?.existed) return false;
  try {
    if (JSON.stringify(JSON.parse(snapEntry.raw)) !== JSON.stringify(value)) return false;
  } catch {
    return false;
  }
  if (!DRY) writeFileSync(file, snapEntry.raw);
  return true;
}

function isOurs(id, provider) {
  return (id === PROVIDER || id.startsWith(`${PROVIDER}-`)) && (!provider?.baseUrl || provider.baseUrl === GATEWAY);
}

// ---------------------------------------------------------------- --uninstall

if (flag("uninstall")) {
  const snap = existsSync(SNAPSHOT) ? JSON.parse(readFileSync(SNAPSHOT, "utf8")) : null;
  const running = await agentAnswers();
  if (running === true && !FORCE && !DRY) {
    fail(
      `FutureOS is running (it answers on ${SOCKET}).\n` +
        `  Quit FutureOS so nothing rewrites models.json underneath this, then run it again.`,
    );
    process.exit(1);
  }

  // models.json: drop this connector's providers; drop the file if it was not
  // there before and holds nothing else
  {
    const { value: models, existed, raw } = readJson(MODELS, {});
    const next = models && typeof models === "object" ? models : {};
    if (next.providers && typeof next.providers === "object") {
      const gone = Object.keys(next.providers).filter((id) => isOurs(id, next.providers[id]));
      for (const id of gone) delete next.providers[id];
      say(gone.length ? `→ models.json: removed ${gone.join(", ")}` : "→ models.json: nothing of this connector's");
    }
    const empty = !next.providers || Object.keys(next.providers).length === 0;
    const pristine = snap ? !snap.files.models.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(MODELS);
      say("→ models.json: removed (FutureOS had none before)");
    } else if (existed) {
      if (restoreIfSame(MODELS, next, snap?.files?.models, existed)) say("→ models.json: restored byte for byte");
      else writeJson(MODELS, next, existed, raw);
    }
  }

  // auth.json: our keys only
  {
    const { value: auth, existed } = readJson(AUTH, {});
    const next = auth && typeof auth === "object" ? auth : {};
    const gone = Object.keys(next).filter((id) => id === PROVIDER || id.startsWith(`${PROVIDER}-`));
    for (const id of gone) delete next[id];
    const empty = Object.keys(next).length === 0;
    const pristine = snap ? !snap.files.auth.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(AUTH);
      say("→ auth.json: removed (FutureOS had none before)");
    } else if (existed) {
      const { raw } = readJson(AUTH, {});
      if (restoreIfSame(AUTH, next, snap?.files?.auth, existed)) say("→ auth.json: restored byte for byte");
      else writeJson(AUTH, next, existed, raw);
      say(gone.length ? `→ auth.json: removed ${gone.join(", ")}` : "→ auth.json: nothing of this connector's");
    }
  }

  // settings.json: the model pointer, back to what it was (or gone)
  {
    const { value: settings, existed, raw } = readJson(SETTINGS, {});
    const next = settings && typeof settings === "object" ? settings : {};
    delete next.magpieModel;
    const current = typeof next.defaultModel === "string" ? next.defaultModel : "";
    const ours = current === "" || current.startsWith(`${PROVIDER}/`) || /^magpie-[a-z0-9_-]+\//.test(current);
    const before = snap?.files?.settings;
    if (ours) {
      if (before && before.existed) {
        const old = JSON.parse(before.raw);
        if (Object.prototype.hasOwnProperty.call(old, "defaultModel")) next.defaultModel = old.defaultModel;
        else delete next.defaultModel;
      } else {
        delete next.defaultModel;
      }
      say(`→ settings.json: defaultModel restored to ${JSON.stringify(next.defaultModel ?? null)}`);
    } else {
      say(`→ settings.json: left "${current}" alone (it is not this connector's)`);
    }
    const empty = Object.keys(next).length === 0;
    const pristine = snap ? !snap.files.settings.existed : empty;
    if (pristine && empty && existed) {
      if (!DRY) rmSync(SETTINGS);
      say("→ settings.json: removed (FutureOS had none before)");
    } else if (existed) {
      if (restoreIfSame(SETTINGS, next, snap?.files?.settings, existed)) say("→ settings.json: restored byte for byte");
      else writeJson(SETTINGS, next, existed, raw);
    }
  }

  // slot.js forgets the pin, so a reloaded plugin refuses to load instead of
  // writing into a provider that is gone
  if (!DRY && existsSync(SLOT_FILE)) {
    const slot = readFileSync(SLOT_FILE, "utf8")
      .replace(/^export const SETTINGS = .*$/m, "export const SETTINGS = null;")
      .replace(/^export const PROVIDER = .*$/m, 'export const PROVIDER = "magpie";');
    writeFileSync(SLOT_FILE, slot);
    say("→ slot.js: unpinned");
  }
  if (!DRY && existsSync(SNAPSHOT)) rmSync(SNAPSHOT);
  say("");
  say(DRY ? "Dry run: nothing was written." : "FutureOS is back to its own settings. Remove the plugin from magpie with: magpie plugin rm futureos-connector");
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------- --list

if (LIST) {
  const settings = readJson(SETTINGS, {}).value;
  const models = readJson(MODELS, {}).value;
  const auth = readJson(AUTH, {}).value;
  const providers = models?.providers && typeof models.providers === "object" ? models.providers : {};
  const ours = Object.entries(providers).filter(([id, p]) => (id === PROVIDER || id.startsWith(`${PROVIDER}-`)) && p?.baseUrl);
  say(`FutureOS home : ${HOME_DIR}${existsSync(AGENT_DIR) ? "" : "  (no agent folder — has FutureOS run yet?)"}`);
  say(`settings.json : ${SETTINGS}${existsSync(SETTINGS) ? "" : "  (missing)"}`);
  say(`defaultModel  : ${JSON.stringify(settings?.defaultModel ?? null)}`);
  say(`providers     : ${ours.length ? "" : "(none of this connector's yet)"}`);
  for (const [id, p] of ours) {
    const keyed = auth?.[id]?.key ? "key set" : "NO KEY";
    say(`  ${id.padEnd(28)} ${String(p.models?.length ?? 0).padStart(3)} models  ${p.name ?? ""}  (${keyed})`);
  }
  for (const [id, p] of ours) {
    if (!p.baseUrl.startsWith(GATEWAY)) say(`  note: ${id} points at ${p.baseUrl}, not ${GATEWAY}`);
  }
  const pinned = existsSync(SLOT_FILE) ? readFileSync(SLOT_FILE, "utf8") : "";
  const pinnedPath = /export const SETTINGS = (null|"[^"]*")/.exec(pinned)?.[1] ?? "?";
  say(`slot.js       : SETTINGS = ${pinnedPath}`);
  const up = await agentAnswers();
  say(`agent running : ${up === true ? "yes" : up === null ? "unknown (Windows)" : "no"}`);
  process.exit(0);
}

// ---------------------------------------------------------------- main

if (!existsSync(AGENT_DIR)) {
  fail(
    `no FutureOS agent folder at ${AGENT_DIR}.\n` +
      `  Install FutureOS and run it once, so it creates ~/.future/agent.\n` +
      `  A different location: --dir <path>  or  FUTURE_HOME=<path>`,
  );
  process.exit(1);
}

const running = await agentAnswers();
if (running === true && !FORCE && !DRY) {
  fail(
    `FutureOS is running (it answers on ${SOCKET}).\n` +
      `  Its Agent is the only writer of models.json and auth.json, so quit FutureOS and run this again;\n` +
      `  a provider written underneath a running Agent is lost the next time it saves.\n` +
      `  Or pass --force if you know it is only the CLI holding the socket.`,
  );
  process.exit(1);
}

// 0. remember what FutureOS looked like, so --uninstall can restore it
if (!DRY && takeSnapshot()) say(`→ snapshot: ${SNAPSHOT.split("/").pop()}`);

// 1. magpie's catalogue, as one provider's model list
let wanted = new Map();
let syncWarning = null;
{
  const { value: models } = readJson(MODELS, {});
  const existing = models?.providers && typeof models.providers === "object" ? models.providers : {};
  if (!NO_MODELS) {
    const got = await fetchCatalogue();
    if (got.models) {
      wanted = buildProviders(got.models);
      const chans = new Set(got.models.map((m) => channelOf(m.id)).filter(Boolean));
      say(`→ magpie catalogue: ${got.models.length} models from ${chans.size} channels (${GATEWAY}/models)`);
    } else {
      syncWarning = got.error;
    }
  }
  if (wanted.size === 0) {
    // no catalogue: keep whatever providers this connector already made
    for (const [id, p] of Object.entries(existing)) {
      if ((id === PROVIDER || id.startsWith(`${PROVIDER}-`)) && p?.baseUrl === GATEWAY) wanted.set(id, p);
    }
    if (syncWarning) {
      warn(
        `could not read magpie's model list (${syncWarning}).\n` +
          `  Keeping the ${wanted.size} provider(s) already there. Start magpie and run this again\n` +
          `  to sync the catalogue, or pass --no-models to skip it silently.`,
      );
    }
  }
}

// 2. settings.json — the file magpie writes. defaultModel has to exist there
//    first: magpie restores the previous value of every key it writes, and a key
//    that was absent before comes back as the value instead of disappearing.
//    A defaultModel left pointing at a provider that no longer exists is moved
//    to the provider that now holds that model.
{
  const { value: settings, existed, raw } = readJson(SETTINGS, {});
  const next = settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};
  const had = Object.prototype.hasOwnProperty.call(next, "defaultModel");
  if (!had) next.defaultModel = "";
  const current = typeof next.defaultModel === "string" ? next.defaultModel : "";
  const currentModels = readJson(MODELS, {}).value;
  const allProviders = new Map([
    ...Object.entries(currentModels?.providers ?? {}),
    ...[...wanted.entries()].filter(([id]) => !currentModels?.providers?.[id]),
  ]);
  const cut = current.indexOf("/");
  if (cut > 0) {
    const provider = current.slice(0, cut);
    if (!allProviders.has(provider)) {
      const holder = [...wanted.entries()].filter(([, p]) => p.models.some((m) => m.id === current.slice(cut + 1)));
      if (holder.length === 1) {
        next.defaultModel = `${holder[0][0]}/${current.slice(cut + 1)}`;
        say(`→ settings.json: defaultModel moved to ${next.defaultModel} (the connector keeps one provider now)`);
      } else if (syncWarning) {
        // nothing to compare against; leave the value alone
      } else {
        warn(`defaultModel is "${current}" but no provider holds that model any more; leaving it. Pick a model in magpie's Agents row.`);
      }
    }
  }
  const res = writeJson(SETTINGS, next, existed, raw);
  if (res.changed && !had) {
    say(`→ settings.json: added defaultModel (so magpie can put it back)${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`);
  } else if (res.changed) {
    say(`→ settings.json: updated${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`);
  } else {
    say("→ settings.json: up to date");
  }
}

// 3. models.json — one provider per channel. Providers this connector wrote
//    before (same gateway) that are no longer part of the catalogue are removed,
//    so a channel magpie dropped does not linger in FutureOS's picker.
{
  const { value: models, existed, raw } = readJson(MODELS, {});
  const next = models && typeof models === "object" ? models : {};
  if (!next.providers || typeof next.providers !== "object" || Array.isArray(next.providers)) next.providers = {};

  const removed = [];
  for (const [id, p] of Object.entries(next.providers)) {
    const ours = (id === PROVIDER || id.startsWith(`${PROVIDER}-`)) && p?.baseUrl === GATEWAY;
    if (ours && !wanted.has(id)) {
      delete next.providers[id];
      removed.push(id);
    }
  }

  let added = 0;
  let updated = 0;
  const taken = new Map();
  for (const [id, p] of Object.entries(next.providers)) {
    if (id !== PROVIDER && !id.startsWith(`${PROVIDER}-`)) taken.set(id, p?.baseUrl);
  }
  for (const [id, p] of wanted) {
    const existing = next.providers[id];
    if (existing && existing.baseUrl !== GATEWAY && !FORCE) {
      fail(
        `models.json already has a provider "${id}" pointing at ${existing.baseUrl}, not ${GATEWAY}.\n` +
          `  That is probably yours, not this connector's. Rename it, or pass --force to overwrite it.`,
      );
      process.exit(1);
    }
    next.providers[id] = {
      ...(existing && typeof existing === "object" ? existing : {}),
      name: p.name,
      api: existing?.api || p.api,
      baseUrl: GATEWAY,
      models: p.models,
    };
    if (existing) updated += 1;
    else added += 1;
  }

  const res = writeJson(MODELS, next, existed, raw);
  const bits = [];
  if (added) bits.push(`${added} added`);
  if (updated) bits.push(`${updated} refreshed`);
  if (removed.length) bits.push(`removed ${removed.join(", ")}`);
  say(
    `→ models.json: ${wanted.size} provider(s)${bits.length ? ` (${bits.join("; ")})` : " already up to date"}` +
      (res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""),
  );
}

// 4. the keys, which are what magpie credits the usage to. Every channel provider
//    gets the same key: it names the agent, not the channel.
{
  const { value: auth, existed, raw } = readJson(AUTH, {});
  const next = auth && typeof auth === "object" ? auth : {};
  const ids = wanted.size ? [...wanted.keys()] : [PROVIDER];
  let changed = 0;
  for (const id of ids) {
    const before = next[id];
    next[id] = { ...(before && typeof before === "object" ? before : {}), type: "api_key", key: KEY };
    if (!before || before.key !== KEY) changed += 1;
  }
  const res = writeJson(AUTH, next, existed, raw);
  say(
    `→ auth.json: key ${KEY} on ${ids.length} provider(s)` +
      (res.changed ? "" : " (already there)") +
      (res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""),
  );
}

// 5. pin: slot.js says where magpie may write
{
  const slot = existsSync(SLOT_FILE) ? readFileSync(SLOT_FILE, "utf8") : null;
  if (slot === null) {
    fail(`no slot.js next to tools/ (${SLOT_FILE})`);
    process.exit(1);
  }
  const pinned = fold(SETTINGS);
  const rendered = slot
    .replace(/^export const SETTINGS = .*$/m, `export const SETTINGS = ${JSON.stringify(pinned)};`)
    .replace(/^export const PROVIDER = .*$/m, `export const PROVIDER = ${JSON.stringify(PROVIDER)};`);
  if (rendered === slot) {
    say(`→ slot.js: already pinned to ${pinned}`);
  } else if (DRY) {
    say(`→ slot.js: would pin SETTINGS = ${JSON.stringify(pinned)}, PROVIDER = ${JSON.stringify(PROVIDER)}`);
  } else {
    writeFileSync(SLOT_FILE, rendered);
    say(`→ slot.js: pinned SETTINGS = ${JSON.stringify(pinned)}, PROVIDER = ${JSON.stringify(PROVIDER)}`);
  }
}

if (DRY) {
  say("");
  say("Dry run: nothing was written.");
  process.exit(failed ? 1 : 0);
}

say("");
if (failed) process.exit(1);
say("Done. In magpie → Agents → the FutureOS row, pick a model.");
say("FutureOS reads defaultModel when a session starts: send the next message or open a new session.");
say(`Undo: \`magpie ${AGENT_ID} default\` clears the model pointer, but FutureOS still lists and`);
say(`falls back to magpie's models — for a real restore quit FutureOS and run install.sh --uninstall.`);
say(`Re-sync after magpie gains models: node tools/pin-slot.mjs   (FutureOS quit)`);
