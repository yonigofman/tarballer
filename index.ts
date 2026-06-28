import { text, isCancel, multiselect, spinner } from '@clack/prompts';
import { file } from 'bun';
import { parseArgs } from 'node:util';

type PackageJsonDeps = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

type DepType = keyof PackageJsonDeps;

type RegistryMeta = {
  'dist-tags': Record<string, string>;
  versions: Record<string, { dist: { tarball: string } }>;
};

const ALL_DEP_TYPES: DepType[] = ['dependencies', 'devDependencies', 'peerDependencies'];

const HELP = `
tarballer — download npm package tarballs without npm

USAGE
  tarballer [options]

OPTIONS
  -p, --package-json <path>   Path to package.json (default: package.json)
  -d, --dest <folder>         Output folder for tarballs (default: ./tarballs)
  --deps <types>              Comma-separated dep types to include
                              Choices: dependencies, devDependencies, peerDependencies
                              (default: all three)
  -h, --help                  Show this help

EXAMPLES
  tarballer
  tarballer -p ./app/package.json -d ./offline-cache
  tarballer --deps dependencies,devDependencies --dest /tmp/tarballs
`.trimStart();

function pickKeys<T extends object, K extends keyof T>(obj: T, keysToKeep: K[]): Pick<T, K> {
  return Object.fromEntries(
    Object.entries(obj).filter(([key]) => keysToKeep.includes(key as K))
  ) as Pick<T, K>;
}

function bail(_value: unknown): never {
  console.log('\nCancelled.');
  process.exit(0);
}

function versionParts(v: string): [number, number, number] {
  const p = v.split('.').map(Number);
  return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0];
}

function compareVersions(a: string, b: string): number {
  const [aM, am, ap] = versionParts(a);
  const [bM, bm, bp] = versionParts(b);
  return aM - bM || am - bm || ap - bp;
}

function satisfies(version: string, range: string): boolean {
  if (version.includes('-')) return false;
  const [vM, vm, vp] = versionParts(version);

  if (range.startsWith('^')) {
    const [sM, sm, sp] = versionParts(range.slice(1));
    if (vM !== sM) return false;
    if (vm !== sm) return vm > sm;
    return vp >= sp;
  }
  if (range.startsWith('~')) {
    const [sM, sm, sp] = versionParts(range.slice(1));
    return vM === sM && vm === sm && vp >= sp;
  }
  if (range.startsWith('>=')) {
    const [sM, sm, sp] = versionParts(range.slice(2).trim());
    return vM > sM || (vM === sM && (vm > sm || (vm === sm && vp >= sp)));
  }
  const parts = range.split('.');
  const [sM, sm, sp] = versionParts(range);
  if (parts.length === 1) return vM === sM;
  if (parts.length === 2) return vM === sM && vm === sm;
  return vM === sM && vm === sm && vp === sp;
}

async function fetchMeta(name: string): Promise<RegistryMeta> {
  const res = await fetch(`https://registry.npmjs.org/${name}`, {
    headers: { Accept: 'application/vnd.npm.install-v1+json' },
  });
  if (!res.ok) throw new Error(`registry ${res.status}`);
  return res.json() as Promise<RegistryMeta>;
}

async function resolve(name: string, rawVersion: string): Promise<{ tarball: string; resolved: string }> {
  if (rawVersion.startsWith('workspace:')) throw new Error('workspace dep, skipped');

  const meta = await fetchMeta(name);

  const tag = rawVersion === '*' ? 'latest' : rawVersion;
  if (meta['dist-tags'][tag]) {
    const resolved = meta['dist-tags'][tag];
    return { tarball: meta.versions[resolved].dist.tarball, resolved };
  }

  const resolved = Object.keys(meta.versions)
    .filter((v) => satisfies(v, rawVersion))
    .sort((a, b) => compareVersions(a, b))
    .at(-1);

  if (!resolved) throw new Error(`no version satisfies "${rawVersion}"`);
  return { tarball: meta.versions[resolved].dist.tarball, resolved };
}

async function download(tarballUrl: string, destFolder: string): Promise<void> {
  const res = await fetch(tarballUrl);
  if (!res.ok) throw new Error(`download failed: ${res.status}`);
  const filename = tarballUrl.split('/').pop()!;
  await Bun.write(`${destFolder}/${filename}`, res);
}

async function run(opts: { packageJson: string; dest: string; depTypes: DepType[] }) {
  const content: PackageJsonDeps = await file(opts.packageJson).json();
  const filtered = pickKeys(content, opts.depTypes);

  const packages = Object.values(filtered).flatMap((record) =>
    Object.entries(record).map(([name, version]) => ({ name, version }))
  );

  if (packages.length === 0) {
    console.log('No packages found.');
    process.exit(0);
  }

  await Bun.$`mkdir -p ${opts.dest}`;

  const spin = spinner();
  spin.start(`Downloading ${packages.length} package(s)...`);

  const errors: string[] = [];
  let ok = 0;

  for (const { name, version } of packages) {
    try {
      const { tarball } = await resolve(name, version);
      await download(tarball, opts.dest);
      ok++;
    } catch (err) {
      errors.push(`${name}@${version}: ${(err as Error).message}`);
    }
  }

  spin.stop(`Done. ${ok}/${packages.length} downloaded → ${opts.dest}`);

  if (errors.length > 0) {
    console.error(`\nFailed:\n${errors.map((e) => `  ${e}`).join('\n')}`);
    process.exit(1);
  }
}

async function main() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      'package-json': { type: 'string', short: 'p' },
      dest: { type: 'string', short: 'd' },
      deps: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  });

  if (values.help) {
    process.stdout.write(HELP);
    process.exit(0);
  }

  // non-interactive: all flags provided
  if (values['package-json'] && values.dest && values.deps) {
    const depTypes = values.deps.split(',').map((s) => s.trim()) as DepType[];
    const invalid = depTypes.filter((d) => !ALL_DEP_TYPES.includes(d));
    if (invalid.length) {
      console.error(`Unknown dep type(s): ${invalid.join(', ')}\nChoices: ${ALL_DEP_TYPES.join(', ')}`);
      process.exit(1);
    }
    await run({ packageJson: values['package-json'], dest: values.dest, depTypes });
    return;
  }

  // interactive: prompt for anything not passed as flag
  const packageJsonPath = values['package-json'] ?? (await text({
    message: 'Path to package.json?',
    placeholder: 'package.json',
    defaultValue: 'package.json',
  }));
  if (isCancel(packageJsonPath)) bail(packageJsonPath);

  const destFolder = values.dest ?? (await text({
    message: 'Output folder for tarballs?',
    placeholder: './tarballs',
    defaultValue: './tarballs',
  }));
  if (isCancel(destFolder)) bail(destFolder);

  const depTypes = values.deps
    ? (values.deps.split(',').map((s) => s.trim()) as DepType[])
    : (await multiselect({
        message: 'Which dependency types?',
        options: ALL_DEP_TYPES.map((v) => ({ value: v, label: v })),
        initialValues: ALL_DEP_TYPES,
      }) as DepType[]);
  if (isCancel(depTypes)) bail(depTypes);

  await run({ packageJson: packageJsonPath as string, dest: destFolder as string, depTypes });
}

main();
