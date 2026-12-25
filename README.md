# pi-zed

Zed editor context extension for pi.

![pi-zed widget](docs/widget.png)

## Install

```bash
pi install npm:@ravshansbox/pi-zed
```

Add `-l` to install it in project settings.

## Usage

Pi loads the extension from `./index.ts`. It reads Zed's local SQLite state and:

- shows a compact dim widget above the editor, in the same colour as the pi statusline, with the current Zed active file, selected line range, and count of other open files
- injects open files, active file, selected line numbers, and selected text as hidden untrusted context when you send a prompt, only if they changed since the context pi still holds
- registers `zed_current_context`

Projects you have closed in Zed are not reported.

If the file changes after you select lines, the selection is left out until you select something else in Zed.

It requires the `sqlite3` CLI.

## Configuration

Set `PI_ZED_DB` to override the Zed database path. If unset, the extension tries:

- `$OPENCODE_ZED_DB`
- `~/Library/Application Support/Zed/db/0-stable/db.sqlite`
- `~/.local/share/zed/db/0-stable/db.sqlite`

## Development

```bash
pnpm install
pnpm run check
```

## Releases

A push to `main` that passes the release checks creates a release, even for docs or CI changes. Features and breaking changes keep their usual version bumps; other changes get a patch release. Rapid pushes can be combined into one release.
