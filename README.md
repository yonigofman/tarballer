# tarballer

Download npm package tarballs directly from the registry — no `npm` required.

Reads your `package.json`, resolves version ranges, and saves `.tgz` files to a local folder. Useful for air-gapped environments or offline installs.

## Install

Grab the latest binary from [Releases](../../releases) and move it to your `$PATH`:

```sh
mv tarballer /usr/local/bin/tarballer
```

Or build from source (requires [Bun](https://bun.sh)):

```sh
bun build --compile --minify index.ts --outfile tarballer
mv tarballer /usr/local/bin/tarballer
```

## Usage

```sh
tarballer [options]
```

| Flag | Short | Description | Default |
|------|-------|-------------|---------|
| `--package-json <path>` | `-p` | Path to package.json | `package.json` |
| `--dest <folder>` | `-d` | Output folder for tarballs | `./tarballs` |
| `--deps <types>` | | Comma-separated dep types | all three |
| `--help` | `-h` | Show help | |

`--deps` choices: `dependencies`, `devDependencies`, `peerDependencies`

## Examples

Interactive (prompts for everything):
```sh
tarballer
```

Fully non-interactive (scriptable):
```sh
tarballer -p ./app/package.json -d ./offline-cache --deps dependencies,devDependencies
```

## Version ranges

Supports `^`, `~`, `>=`, bare major/minor/patch, `*`, `latest`, and dist-tags. Skips `workspace:*` deps.
