// Where FutureOS keeps the provider magpie writes, and which provider that is.
//
// Both are written here by tools/pin-slot.mjs (or by install.sh / install.ps1,
// which call it), because a magpie agent plugin cannot find them itself: it runs
// in moejs, with no fs and no network.
//
// Why models.json and not settings.json: magpie connects and disconnects by
// writing keys and putting the previous values back, and a plugin may name only
// ONE file (its `config`). FutureOS needs two things to send a request through
// magpie — the provider (baseUrl, key, model list) in models.json and which model
// to use in settings.json. If the plugin owned settings.json, connecting worked
// but disconnecting left the provider and its whole model list behind, so
// FutureOS kept using magpie. Owning models.json puts everything magpie needs to
// undo in one file:
//
//   installed   baseUrl = http://127.0.0.1:9/v1, models = []   (inert: nothing
//               routes anywhere, and FutureOS shows no magpie model)
//   connected   baseUrl = magpie's gateway, models = the catalogue, magpie's
//               choice first (FutureOS uses the provider's first model when
//               defaultModel is empty, which is how step 3 works without a
//               settings write)
//   disconnect  magpie puts the installed values back, byte for byte
//
// Until SETTINGS is pinned, agent.js throws and magpie loads nothing.
//
//   node tools/pin-slot.mjs           set up the provider, sync the catalogue, pin
//   node tools/pin-slot.mjs --list    show what is set up now
//   node tools/pin-slot.mjs --uninstall  remove the provider and restore FutureOS

// FutureOS's models.json, absolute: ~/.future/agent/models.json on every platform
// (or $FUTURE_HOME/agent/models.json), or whatever --dir says.
export const SETTINGS = null;

// The provider id this connector owns in that file.
export const PROVIDER = "magpie";

// magpie's model catalogue, as written by tools/pin-slot.mjs: what connect()
// hands FutureOS so its own picker can offer every model magpie serves. Written
// into this file by the installer, because a plugin cannot fetch it (no network).
export const CATALOGUE = [];
