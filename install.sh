#!/bin/sh
# Install the FutureOS connector for magpie from GitHub in one command: add the
# plugin, set up magpie's provider inside FutureOS, and pin the setting magpie
# may write.
#
#   sh install.sh                set up FutureOS and pin it (quit FutureOS first)
#   sh install.sh --list         show what is set up now, change nothing
#   sh install.sh --dry-run      say what would change, write nothing
#   sh install.sh --no-models    keep FutureOS's model list as it is
#   sh install.sh --link         also put a `magpie` command on PATH (~/.local/bin/magpie)
#
# macOS and Linux use this script; Windows uses install.ps1.
#
# Why a script at all: magpie runs agent plugins in moejs, with no fs and no
# process.env, so a plugin can neither read FutureOS's files nor create a
# provider. And FutureOS spreads the job over three files — models.json (the
# provider), auth.json (its key) and settings.json (which model is the default) —
# while magpie writes exactly one. This script does the parts a plugin cannot:
# it creates the provider, stores the key, copies magpie's model catalogue over,
# and pins the settings path into the installed copy of slot.js.
#
# FutureOS's Agent is the only writer of models.json and auth.json, so quit
# FutureOS before running this; the script stops if it is still running.
#
# Everything is idempotent: files are written only when a value changes, and each
# write leaves a .bak-<timestamp> copy beside the original.
set -eu

SPEC=${SPEC:-github:YaoYinYing/futureos-connector}
RAW_BASE=${RAW_BASE:-https://raw.githubusercontent.com/YaoYinYing/futureos-connector/main}
NAME=futureos-connector
# magpie's CLI takes the agent id for model commands, the package name for plugin commands
AGENT=futureos
PIN_FLAGS=""
LINK=no
UNINSTALL=no
RESET=no
want_value=no
for arg in "$@"; do
  if [ "$want_value" = yes ]; then
    case $arg in --*) ;; *) PIN_FLAGS="$PIN_FLAGS $arg" ;; esac
    want_value=no
    continue
  fi
  case $arg in
    --list | --dry-run | --no-models | --force) PIN_FLAGS="$PIN_FLAGS $arg" ;;
    --uninstall) PIN_FLAGS="$PIN_FLAGS $arg"; UNINSTALL=yes ;;
    --reset) PIN_FLAGS="$PIN_FLAGS $arg"; RESET=yes ;;
    --gateway | --key | --provider | --dir) PIN_FLAGS="$PIN_FLAGS $arg"; want_value=yes ;;
    --link) LINK=yes ;;
    -h | --help)
      # the usage block at the top of this file, up to its first blank comment line
      awk 'NR>1 && /^#/ {sub(/# ?/, ""); print; next} NR>1 {exit}' "$0"
      exit 0
      ;;
    *) echo "install.sh: unknown option $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
die() {
  printf 'install.sh: %s\n' "$*" >&2
  exit 1
}

# magpie installed from a .dmg is an app, and its command line lives inside the
# bundle: `magpie` is often not on PATH at all. Look where it can be.
resolve_magpie() {
  if [ -n "${MAGPIE:-}" ]; then
    [ -x "$MAGPIE" ] || die "MAGPIE=$MAGPIE is not executable"
    printf '%s' "$MAGPIE"
    return
  fi
  for cmd in magpie magpie-cli; do
    if command -v "$cmd" >/dev/null 2>&1; then
      command -v "$cmd"
      return
    fi
  done
  for app in "$HOME/Applications/magpie.app" /Applications/magpie.app \
    /Applications/Magpie.app "$HOME/Applications/Magpie.app" \
    /Applications/Utilities/magpie.app /opt/homebrew/bin/magpie /usr/local/bin/magpie \
    "$HOME/.local/bin/magpie" "$HOME/.local/bin/magpie-cli"; do
    if [ -x "$app/Contents/MacOS/magpie" ]; then
      printf '%s' "$app/Contents/MacOS/magpie"
      return
    fi
    if [ -f "$app" ] && [ -x "$app" ]; then
      printf '%s' "$app"
      return
    fi
  done
  return 1
}

command -v node >/dev/null 2>&1 || die "node is not on PATH — install Node.js 18 or newer, then run this again"

if ! MAGPIE=$(resolve_magpie); then
  if [ "$UNINSTALL" = yes ] || [ "$RESET" = yes ]; then
    MAGPIE=""   # restoring FutureOS does not need magpie; only the plugin removal does
  else
    die "no magpie found. Looked on PATH, then in /Applications/magpie.app and
  ~/Applications/magpie.app. If it lives elsewhere:
      MAGPIE=/path/to/magpie.app/Contents/MacOS/magpie sh install.sh"
  fi
fi
CFG=${MAGPIE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/magpie}
[ -n "$MAGPIE" ] && say "→ magpie: $MAGPIE"

# Stop before touching magpie if FutureOS is mid-flight: its Agent owns
# models.json, and a provider written underneath it is lost at its next save.
case " $PIN_FLAGS " in *" --force "*|*" --reset "*) ;; *)
  if node -e '
const { existsSync } = require("node:fs");
const { connect } = require("node:net");
const { join } = require("node:path");
const sock = join(process.env.FUTURE_HOME || join(process.env.HOME || "", ".future"), "run", "agent.sock");
if (process.platform === "win32" || !existsSync(sock)) process.exit(3);
const c = connect(sock);
c.setTimeout(700);
c.once("connect", () => { c.destroy(); process.exit(0); });
c.once("timeout", () => { c.destroy(); process.exit(3); });
c.once("error", () => { c.destroy(); process.exit(3); });
' 2>/dev/null; then
    die "FutureOS is running, and its Agent is the only writer of models.json / auth.json.
  Quit FutureOS (closing its window quits the embedded Agent), then run this again.
  A provider written underneath a running Agent is lost at its next save."
  fi
  ;;
esac

if [ "$LINK" = yes ]; then
  # A symlink, not a copy: the app keeps updating its own binary.
  BIN_DIR=${MAGPIE_BIN_DIR:-$HOME/.local/bin}
  mkdir -p "$BIN_DIR"
  ln -sf "$MAGPIE" "$BIN_DIR/magpie"
  say "→ linked $BIN_DIR/magpie → $MAGPIE"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say "  note: $BIN_DIR is not on PATH in this shell; add it to use plain 'magpie'" ;;
  esac
fi

# The script that does the work lives in the plugin. Piped through `sh` there is no
# script directory to look in, and an installed copy can predate this installer, so
# find one in this order:
#   1. beside this file, when it really is a file (a clone, or a saved installer)
#   2. the newest published copy, so `curl … | sh -s -- --uninstall` works on a
#      machine where nothing is installed any more
#   3. the installed plugin, offline
find_tool() {
  if [ -f "$0" ]; then
    here=$(cd "$(dirname "$0")" 2>/dev/null && pwd) || here=
    if [ -n "$here" ] && [ -f "$here/tools/pin-slot.mjs" ]; then
      printf '%s' "$here/tools/pin-slot.mjs"
      return 0
    fi
  fi
  if command -v curl >/dev/null 2>&1; then
    tmp=$(mktemp -d 2>/dev/null || true)
    if [ -n "$tmp" ] && curl -fsSL "$RAW_BASE/tools/pin-slot.mjs" -o "$tmp/pin-slot.mjs" 2>/dev/null; then
      printf '%s' "$tmp/pin-slot.mjs"
      return 0
    fi
  fi
  if [ -f "$CFG/plugins/node_modules/$NAME/tools/pin-slot.mjs" ]; then
    printf '%s' "$CFG/plugins/node_modules/$NAME/tools/pin-slot.mjs"
    return 0
  fi
  return 1
}

if [ "$UNINSTALL" = yes ] || [ "$RESET" = yes ]; then
  TOOL=$(find_tool) || die "could not find $NAME's tools/pin-slot.mjs, and could not download it."
  say "→ using $TOOL"
  node "$TOOL" $PIN_FLAGS || die "uninstall failed (see above)"
  if [ "$UNINSTALL" = yes ] && [ -n "$MAGPIE" ]; then
    "$MAGPIE" plugin rm "$NAME" </dev/null >/dev/null 2>&1 || true
    say "→ plugin removed from magpie"
  fi
  exit 0
fi

say "→ installing $SPEC"
"$MAGPIE" plugin add "$SPEC" </dev/null || die "magpie plugin add failed"

# The installed copy, not the clone: magpie loads plugins from its own folder,
# so that is the slot.js magpie reads.
PLUGIN_DIR=$(node -e '
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const [root, wanted] = process.argv.slice(1);
const hits = [];
try {
  const nm = join(root, "plugins", "node_modules");
  for (const name of readdirSync(nm)) {
    try {
      const pkg = JSON.parse(readFileSync(join(nm, name, "package.json"), "utf8"));
      if (pkg.name === wanted) hits.push(join(nm, name));
    } catch {}
  }
} catch {}
process.stdout.write(hits[0] ?? "");
' "$CFG" "$NAME" 2>/dev/null) || true

[ -n "$PLUGIN_DIR" ] && [ -d "$PLUGIN_DIR" ] || die "could not find the installed $NAME under $CFG/plugins/node_modules"

say "→ plugin lives at $PLUGIN_DIR"
say "→ setting up magpie's provider inside FutureOS"
node "$PLUGIN_DIR/tools/pin-slot.mjs" $PIN_FLAGS || die "setup failed (see above)"

case " $PIN_FLAGS " in
  *" --list "* | *" --dry-run "*) exit 0 ;;
esac

# A plugin's agent module is compiled when magpie starts, so a new pin is only
# read after the plugin is loaded again.
"$MAGPIE" plugin off "$NAME" </dev/null >/dev/null 2>&1 || true
"$MAGPIE" plugin on "$NAME" </dev/null >/dev/null 2>&1 || true

say ""
say "Done. Start FutureOS, then in magpie → Agents → the FutureOS row, pick a model."
say "FutureOS reads defaultModel when a session starts: send the next message or open a new session."
say "To undo: quit FutureOS, then run this script again with --uninstall."
say "('$MAGPIE' $AGENT default only clears the model pointer: magpie's provider and its"
say " model list stay in models.json, and FutureOS keeps offering them.)"
