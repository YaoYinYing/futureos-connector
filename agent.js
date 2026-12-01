// magpie agent plugin: FutureOS as its own row on magpie's Agents page.
//
// What it does: tells magpie which FutureOS setting decides the model, and what
// to write there so FutureOS's requests reach magpie's gateway with a key that
// names it: `magpie-futureos`. That key is why magpie's usage page, request
// ledger and routing rules say "FutureOS" instead of the client string FutureOS
// sends. tools/pin-slot.mjs does the parts a plugin cannot: it creates the
// `magpie` provider in models.json, stores the key in auth.json, and copies
// magpie's model catalogue over so `defaultModel` can name any of them.
//
// magpie runs this module in moejs inside its own process: no Node, no fs, no
// process.env; it may import only files in this folder, and it may write only
// key paths that already exist in FutureOS's JSON.
import { SETTINGS, PROVIDER } from "./slot.js";
import { ICON } from "./icon-data.js";

if (!SETTINGS) {
  throw new Error(
    "FutureOS: not pinned yet — run install.ps1 (Windows) or install.sh (macOS, Linux), " +
      "or `node tools/pin-slot.mjs` in this plugin's folder once (FutureOS quit). " +
      "It writes FutureOS's settings.json path and the `magpie` provider into slot.js " +
      "and models.json. Nothing is written until then.",
  );
}

// FutureOS's default model is one string, `defaultModel`, spelled
// "<provider>/<model id>" — and magpie writes the bare model id it picked at the
// path named below. So the path magpie owns holds the bare id (which is what its
// own Agents row shows), and connect() writes the prefixed spelling next to it.
// Both live in settings.json; magpie keeps what each key held before and puts
// everything back when it disconnects.
const BARE = "magpieModel";
const base = PROVIDER;

// FutureOS gets one provider per magpie channel, so its model picker can tell the
// same model apart when it arrives through several upstream keys (the provider
// name is the second line there). A magpie model id carries the channel as its
// first segment: "west-lake-ts/Qwen" -> provider "magpie-west-lake-ts". This has
// to match tools/pin-slot.mjs, which creates the providers and their models.
function providerFor(id) {
  const cut = id.indexOf("/");
  if (cut <= 0) return base;
  const channel = id.slice(0, cut).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return channel ? `${base}-${channel}` : base;
}

export const agent = {
  id: "futureos",
  name: "FutureOS",
  config: SETTINGS,
  model: BARE,
  icon: ICON,
  // FutureOS's own User-Agent, for a call that skips the key magpie wrote
  ua: ["futureos"],
  // the folder FutureOS keeps its agent state in, worked out from the settings
  // path the pin tool wrote: magpie uses dir only to tell whether the app is
  // installed
  dir: dirOf(SETTINGS),
  notice:
    "FutureOS reads defaultModel when a session starts: send the next message, or open a new chat.",
};

// connect is called with the model magpie picked, or without one. What it
// returns is written into settings.json beside the bare id; magpie keeps what
// each key held before and puts everything back when it disconnects.
export function connect({ model }) {
  const id = (model && model.id) || "";
  if (!id) return {};
  return {
    // what FutureOS actually reads: the channel's provider, then magpie's own id
    defaultModel: `${providerFor(id)}/${id}`,
    // what magpie shows on the row, and reads back as the current model
    [BARE]: id,
  };
}

// dirOf is the folder a settings file sits in, in the spelling magpie expands
// (~ and $VAR); Windows paths are given as they are.
function dirOf(file) {
  const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\"));
  return cut > 0 ? file.slice(0, cut) : file;
}
