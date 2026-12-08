# Basecamp Chess

> **Disclaimer.** This is a personal, experimental hobby project. It is not an
> official Logos product. Not audited. It is provided as is, with no warranty of
> any kind and no affiliation with or endorsement by any of the projects it
> interoperates with. See [License](#license).

An unofficial chess app for the Basecamp desktop shell: play Stockfish, play a
second person across the table, or play someone on another machine.

It is a `ui_qml` module: a QML board rendered by Basecamp, with a
process-isolated C++ backend that drives the [Stockfish](https://stockfishchess.org/)
engine over UCI. The engine is also the referee: legal moves come from Stockfish's
`go perft 1`, board state and check detection from its `d` command, so the module
ships no hand-written move generator that could disagree with the rules.

## What it does

Three ways to play, switchable from the top-left mode tabs:

- **Engine**: vs Stockfish: difficulty 0 to 20 (adjustable mid-game from
  Settings), live clocks, evaluation bar and readout, engine commentary stream,
  full-strength hints, undo, typed SAN/UCI move input
- **Table**: two humans passing one machine: editable names, both clocks live,
  material tracker, resign and agree-a-draw, board turns after every move
- **Online**: two humans on different machines, World Chess Network style:
  share a game code, host and join, play in real time
  with chat; moves and messages travel peer to peer on a content topic
  (`/logos-chess/1/game-<code>/json`), no game server anywhere

Everywhere: click-to-move with legal-move markers, last-move / check / hint
highlights, SAN move list, promotion picker, and full game-end detection
(checkmate, stalemate, fifty-move rule, threefold repetition, insufficient
material, time forfeit). Stockfish referees all modes, and engine
auto-discovery has an in-app path override in Settings.

Online mode needs the `delivery_module` loaded in Basecamp (bundled
automatically in the dev runner). Note that game topics are unencrypted: use
a hard-to-guess code and keep the trash talk friendly.

## What is Basecamp?

Basecamp is a desktop shell that lets you discover, install, and run modules and
apps from a graphical interface instead of the command line. It is a separate,
independently maintained project ([docs](https://docs.logos.co/basecamp) ·
[source](https://github.com/logos-co/logos-basecamp)). This app is not part of
it. It simply installs into Basecamp and runs there.

**Get Basecamp:** download the latest release from
[logos-co/logos-basecamp/releases/latest](https://github.com/logos-co/logos-basecamp/releases/latest).
Releases are published as:

| File | Platform |
|---|---|
| `LogosBasecamp-Desktop-v<ver>-<sha>-aarch64.dmg` | macOS Apple Silicon |
| `LogosBasecamp-Desktop-v<ver>-<sha>-x86_64.AppImage` | Linux x86_64 |
| `LogosBasecamp-Desktop-v<ver>-<sha>-aarch64.AppImage` | Linux ARM64 |

On Linux, `chmod +x` the AppImage and run it. No installation needed. There is
currently no macOS Intel build, so Intel Macs need to build Basecamp from
source (it builds with Nix: `nix build '.#bin-appimage'`, see the
[Basecamp repo](https://github.com/logos-co/logos-basecamp)).

Further reading: [Basecamp docs](https://docs.logos.co/basecamp) ·
[Basecamp source](https://github.com/logos-co/logos-basecamp)

This app is developed against Basecamp 0.4.x (verified on 0.4.0 with
`delivery_module` 0.4.0). Online
mode also needs the `delivery_module`, which ships with Basecamp's default
module set. Check **Modules** if you are unsure. Online games and the lobby
use the logos.dev network, which needs no RLN membership to send. If another
app in the same Basecamp already started the delivery node on a different
network, Chess uses that node and says so in the game chat or lobby, because
players on logos.dev will not see those games. If another app is still
starting the node, Chess waits for it (up to 3 minutes) instead of starting it
a second time. If the node stops while you play or sit in the lobby, Chess
says so, starts it again and goes back to listening for your game and the
lobby.

## Install from the catalogue (recommended)

Chess is in a signed catalogue that Basecamp can install and update from. See
<https://roxanneen.github.io/basecamp-apps/>.

1. Open Basecamp and click **Applications** in the menu on the right, then **Manage Repositories**.
2. Paste this address into **Add a repository** and click **Add**:

   ```
   https://raw.githubusercontent.com/roxanneen/basecamp-apps/main/logos-repo.json
   ```

3. Go back to **Applications**, scroll down to **Basecamp apps by thehat**, and click **Chess**.

The package is signed by the publisher **thehat**. Its key fingerprint is **`6AB9 AD2D 6E8D FA6D`**. Newer versions of
Basecamp show this fingerprint and offer **Trust & install**: check that it matches before trusting.
Full key: `did:jwk:eyJjcnYiOiJFZDI1NTE5Iiwia3R5IjoiT0tQIiwieCI6InZTcmo2S2JLellTXzFYdnU4YWNOYzd4SEJreTNjeTEzZmxJNXdjU21JWEUifQ`

## Install by hand

### 1. Install Stockfish

The chess engine is not bundled. Get an official build:

```bash
# macOS
brew install stockfish

# Debian / Ubuntu
sudo apt install stockfish
```

Or download from the
[official releases](https://official-stockfish.github.io/docs/stockfish-wiki/Download-and-usage.html).

### 2. Install the module

Download the `.lgx` for your platform from the
[latest release](../../releases/latest):

| Asset | Platform | Variant inside |
|---|---|---|
| `chess_ui-darwin-arm64.lgx` | macOS Apple Silicon | `darwin-arm64` |
| `chess_ui-linux-x86_64.lgx` | Linux x86_64 (Debian, Ubuntu, …) | `linux-amd64` |
| `chess_ui-linux-aarch64.lgx` | Linux ARM64 | `linux-arm64` |

Then in Basecamp open **Modules**, click **Install LGX Package**, select the
file, and **Load** it. Chess appears with the pawn icon. This is the
recommended route on every platform. It puts the plugin where Basecamp
actually looks, with no path guessing.

CLI alternative: note that Basecamp resolves its data directory via Qt's
`AppDataLocation`, so the base differs per platform (and a non-portable dev
build appends `Dev`):

```bash
# macOS
BASECAMP_DIR="$HOME/Library/Application Support/Logos/LogosBasecamp"
# Linux
# BASECAMP_DIR="$HOME/.local/share/Logos/LogosBasecamp"

lgpm --modules-dir "$BASECAMP_DIR/modules" \
     --ui-plugins-dir "$BASECAMP_DIR/plugins" \
     --allow-unsigned \
     install --file chess_ui-linux-x86_64.lgx
```

Chess is a `ui_qml` module, so its plugin lands in `plugins/`, and
`--ui-plugins-dir` is required (keep `--modules-dir` too for packages that
also ship a core module). Release `.lgx` files are unsigned, so pass
`--allow-unsigned` to skip the warning.

If Basecamp was launched with `--user-dir` (or `LOGOS_USER_DIR`), use that
path as `BASECAMP_DIR` instead.

Release assets are portable builds (self-contained, bundled support libraries).
If your platform has no prebuilt asset yet, build from source below.

## Build from source

Requires Nix with flakes ([install](https://nixos.org/download/)). Stockfish is
pulled in automatically for Nix builds.

```bash
git clone https://github.com/IP3-Studio/Basecamp-chess-app
cd Basecamp-chess-app
nix build                      # compile the plugin
nix run .                      # play it in logos-standalone-app
nix build .#lgx-portable       # package a shareable .lgx for your platform

DEV_QML_PATH=$PWD/src/qml nix run .   # live-reload QML while hacking
nix build .#integration-test -L       # run the UI tests
```

## How the engine is located

First match wins:

1. Path saved from the in-app "Use engine path" field (QSettings `Logos/chess_ui`)
2. `LOGOS_CHESS_STOCKFISH` environment variable
3. `stockfish` on `PATH`
4. Path baked in at build time (the Nix store path, for Nix-built installs)
5. Common locations: `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`,
   `/usr/games`, `~/.nix-profile/bin`, `/run/current-system/sw/bin`

If nothing is found, the app shows install guidance and a path field.

## How it works

```
Basecamp (or logos-standalone-app)
  ├─ renders src/qml/Main.qml (the board)
  └─ spawns ui-host with chess_ui_plugin
        └─ ChessUiBackend ── UCI over stdin/stdout ──> stockfish
             position/d ......... board state, FEN, checkers
             go perft 1 ......... legal move list
             go movetime N ...... engine moves and hints
```

QML and backend talk over Qt Remote Objects; the contract lives in
[src/chess_ui.rep](src/chess_ui.rep). Engine replies are matched to a FIFO
queue of pending requests, with generation counters so a new game invalidates
in-flight replies. A backend crash cannot take Basecamp down.

## Layout

```
├── metadata.json                  # module manifest (type: ui_qml, universal)
├── flake.nix                      # builds via logos-module-builder
├── src/
│   ├── chess_ui.rep               # QtRO view contract
│   ├── chess_ui_backend.{h,cpp}   # UCI driver + game state (the only C++)
│   └── qml/Main.qml               # board UI
├── icons/chess.png                # generated by scripts/make_icon.py
└── tests/ui-tests.mjs             # integration tests
```

## Known limitations

- Move list uses UCI notation (e2e4), not SAN; no PGN export yet
- Threefold repetition is declared automatically at the third occurrence
  (no claim step), and only the simple insufficient-material cases
  (K vs K, K+B vs K, K+N vs K) are recognised

## Contributing

Contributions are welcome, issues and pull requests both. Build it with Nix
(see [Build from source](#build-from-source)); `DEV_QML_PATH=$PWD/src/qml nix run .`
live-reloads the QML while you work, and `nix build .#integration-test -L` runs
the tests.

Where things live: [src/chess_ui.rep](src/chess_ui.rep) is the contract between
the view and the backend, so a new feature usually means adding a SLOT or PROP
there first, implementing it in
[src/chess_ui_backend.cpp](src/chess_ui_backend.cpp), and binding it in
[src/qml/Main.qml](src/qml/Main.qml).

## License

Licensed under either of [Apache License 2.0](LICENSE-APACHE) or
[MIT license](LICENSE-MIT) at your option. Both disclaim all warranties and
liability; this software is provided as is.

Stockfish is a separate GPLv3 program. This module does not bundle or link it;
it runs your locally installed copy as a subprocess and talks UCI over
stdin/stdout.
