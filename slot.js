// Where FutureOS keeps the settings magpie writes, and which provider in
// models.json belongs to magpie.
//
// Both are written here by tools/pin-slot.mjs (or by install.sh / install.ps1,
// which call it), because a magpie agent plugin cannot find them itself: it runs
// in moejs, with no fs and no process.env, and it may only write key paths that
// already exist in FutureOS's JSON.
//
// FutureOS splits its model configuration over files an agent plugin cannot
// reach on its own:
//
//   ~/.future/agent/settings.json   defaultModel ("provider/model"), plus the
//                                   other agent settings
//   ~/.future/agent/models.json     the providers, and each provider's models
//   ~/.future/agent/auth.json       the API key per provider id
//
// magpie writes exactly one file, so this plugin writes settings.json and the
// installer writes the other two once. Until SETTINGS is pinned, agent.js
// throws and magpie loads nothing.
//
//   node tools/pin-slot.mjs           set up the provider, sync magpie's model
//                                     catalogue, and pin settings.json
//   node tools/pin-slot.mjs --list    show what is set up now
//   node tools/pin-slot.mjs --dry-run say what it would change, write nothing

// FutureOS's settings.json, absolute: ~/.future/agent/settings.json on every
// platform (or $FUTURE_HOME/agent/settings.json), or whatever --dir says.
export const SETTINGS = "~/.future/agent/settings.json";

// The provider id in models.json that points at magpie's gateway. Its models
// are magpie's, so `defaultModel` reads "<PROVIDER>/<magpie model id>".
export const PROVIDER = "magpie";
