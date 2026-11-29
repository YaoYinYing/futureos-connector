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

import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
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
    return { models: list.map(toProviderModel).filter((m) => m.id) };
  } catch (err) {
    return { error: `${url}: ${err.message}` };
  }
}

// magpie's /v1/models -> one entry in FutureOS's provider. Prices are left out
// on purpose: magpie quotes them per token in a currency FutureOS asks for per
// 1M tokens, and guessing the currency would mislabel every request.
function toProviderModel(m) {
  const input = Array.isArray(m?.modalities?.input) ? m.modalities.input : ["text"];
  return {
    id: String(m?.id ?? ""),
    name: String(m?.display_name || m?.magpie_label || m?.id || ""),
    modalities: input.includes("image") ? ["text", "image"] : ["text"],
    contextWindow: Number(m?.context_window || m?.context_length || 0) || 128000,
    maxTokens: Number(m?.max_output_tokens || 0) || 16384,
    reasoning: Boolean(m?.reasoning),
  };
}

// ---------------------------------------------------------------- --list

if (LIST) {
  const settings = readJson(SETTINGS, {}).value;
  const models = readJson(MODELS, {}).value;
  const auth = readJson(AUTH, {}).value;
  const provider = models?.providers?.[PROVIDER];
  say(`FutureOS home : ${HOME_DIR}${existsSync(AGENT_DIR) ? "" : "  (no agent folder — has FutureOS run yet?)"}`);
  say(`settings.json : ${SETTINGS}${existsSync(SETTINGS) ? "" : "  (missing)"}`);
  say(`defaultModel  : ${JSON.stringify(settings?.defaultModel ?? null)}`);
  say(`provider      : ${PROVIDER}${provider ? "" : "  (not configured)"}`);
  if (provider) {
    say(`  api         : ${provider.api ?? "?"}`);
    say(`  baseUrl     : ${provider.baseUrl ?? "?"}`);
    say(`  models      : ${Array.isArray(provider.models) ? provider.models.length : 0}`);
  }
  say(`auth.json key : ${auth?.[PROVIDER]?.key ? `set (${auth[PROVIDER].key})` : "not set"}`);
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

// 1. settings.json — the file magpie writes. defaultModel has to exist there
//    first: magpie restores the previous value of every key it writes, and a key
//    that was absent before comes back as the value instead of disappearing.
{
  const { value: settings, existed, raw } = readJson(SETTINGS, {});
  const next = settings && typeof settings === "object" && !Array.isArray(settings) ? settings : {};
  const had = Object.prototype.hasOwnProperty.call(next, "defaultModel");
  if (!had) next.defaultModel = "";
  const res = writeJson(SETTINGS, next, existed, raw);
  if (res.changed) {
    say(`${had ? "→" : "→"} settings.json: ${had ? "defaultModel already there" : "added defaultModel: \"\" (so magpie can put it back)"}${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`);
  } else {
    say("→ settings.json: defaultModel present, nothing to do");
  }
}

// 2. the provider in models.json, with magpie's catalogue as its model list
let providerModels = [];
{
  const { value: models, existed, raw } = readJson(MODELS, {});
  const next = models && typeof models === "object" ? models : {};
  if (!next.providers || typeof next.providers !== "object" || Array.isArray(next.providers)) next.providers = {};
  const existing = next.providers[PROVIDER];
  const keepModels = existing && Array.isArray(existing.models) ? existing.models : [];

  if (!NO_MODELS) {
    const got = await fetchCatalogue();
    if (got.models) {
      providerModels = got.models;
      say(`→ magpie catalogue: ${providerModels.length} models from ${GATEWAY}/models`);
    } else {
      providerModels = keepModels;
      warn(
        `could not read magpie's model list (${got.error}).\n` +
          `  Keeping ${keepModels.length} model(s) already there. Start magpie and run this again\n` +
          `  to sync the catalogue, or pass --no-models to skip it silently.`,
      );
    }
  } else {
    providerModels = keepModels;
  }

  if (existing && existing.baseUrl && existing.baseUrl !== GATEWAY && !FORCE) {
    fail(
      `models.json already has a provider "${PROVIDER}" pointing at ${existing.baseUrl}, not ${GATEWAY}.\n` +
        `  That is probably yours, not this connector's. Rename it, or pass --force to overwrite it.`,
    );
    process.exit(1);
  }

  next.providers[PROVIDER] = {
    ...(existing && typeof existing === "object" ? existing : {}),
    name: existing?.name || PROVIDER,
    // FutureOS's protocol names: openai-completions, openai-responses, anthropic
    api: existing?.api || "openai-completions",
    baseUrl: GATEWAY,
    models: providerModels,
  };
  const res = writeJson(MODELS, next, existed, raw);
  say(
    res.changed
      ? `→ models.json: provider "${PROVIDER}" with ${providerModels.length} models${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`
      : `→ models.json: provider "${PROVIDER}" already up to date`,
  );
}

// 3. the key, which is what magpie credits the usage to
{
  const { value: auth, existed, raw } = readJson(AUTH, {});
  const next = auth && typeof auth === "object" ? auth : {};
  next[PROVIDER] = { ...(next[PROVIDER] && typeof next[PROVIDER] === "object" ? next[PROVIDER] : {}), type: "api_key", key: KEY };
  const res = writeJson(AUTH, next, existed, raw);
  say(
    res.changed
      ? `→ auth.json: key for "${PROVIDER}" is ${KEY}${res.backup ? `  [backup ${res.backup.split("/").pop()}]` : ""}`
      : `→ auth.json: key for "${PROVIDER}" already ${KEY}`,
  );
}

// 4. pin: slot.js says where magpie may write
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
say(`Undo: pick FutureOS's previous model in that row, or \`magpie ${AGENT_ID} default\`.`);
say(`Re-sync after magpie gains models: node tools/pin-slot.mjs   (FutureOS quit)`);
