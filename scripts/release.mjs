#!/usr/bin/env node
/**
 * The SDK's release to npm's own registry, in two runs, so that the one a person types does nothing
 * slow.
 *
 *   scripts/release.mjs --check <commit>   takes test.yml's run at the commit as its gate and its
 *                                          specs, then builds the package as the commit holds it,
 *                                          in a clone of its own: installed from the lockfile,
 *                                          built and packed, with what it holds checked. It keeps
 *                                          the tarball, with the commit, the tarball's integrity
 *                                          and the links its package.json names pinned beside it.
 *   scripts/release.mjs [<code>]           publishes the kept tarball, run from a checkout of the
 *                                          pinned commit, with the six-digit code of npm's second
 *                                          factor from an authenticator.
 *
 * test.yml runs scripts/gates.sh and the specs on each push to main, at the commit pushed, so a
 * check runs neither again: it reads that run from GitHub's API with the token in GH_TOKEN, and
 * refuses unless the newest run at the commit passed (test-run.mjs). A check of a package.json
 * that says it is private packs it and checks what it holds, but keeps nothing, since npm refuses
 * to publish it, and says so.
 *
 * An authenticator's code lasts about 30 seconds, so a publish only checks: that this checkout is
 * the pinned commit, unchanged, so that the script running is the one the commit holds; that the
 * kept tarball has the pinned integrity; that npm is signed in as the account release.json names;
 * and that this version isn't on npm yet. npm keeps the path a version is published from in its
 * public record, which no one can edit, so the publish then copies the tarball to a new folder in
 * /tmp, which names nobody, and publishes that copy at once, as ./<file>. It then signs npm out,
 * and reads the version back from the registry signed out, as anyone can read it: its integrity,
 * then where npm says it came from, and its links. Without a code, npm asks for its second factor
 * itself, as a security key needs: run it in a terminal then. npm holds each new version until its
 * scan of it passes, so the read-back reads for as long as release.json's readBack window says, and
 * says so while it waits (read-back.mjs); signing out first keeps no sign-in live while it does.
 *
 * Every run but a check signs npm out as it ends, whatever ends it: a refusal, a failed publish, an
 * interrupt or an error, so that no sign-in outlives it, and another try signs in again. A check
 * and a publish each read release.json first, and refuse before anything where they can't.
 *
 * Every npm call names npm's own registry, package.json's publishConfig.registry, whatever registry
 * the machine names. The tarball and its pin are kept in the clone's git directory, in
 * xipsign-npm/, which no commit holds and every worktree of the clone shares. A check's steps write
 * to a log, which a failure names.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  errorCodeOf,
  linksOf,
  readReleaseConfig,
  registryOf,
  signOut,
  signOutThenReadBack,
} from './read-back.mjs';
import { repositoryOf, testRunAt } from './test-run.mjs';

/** Where a publish makes a folder of its own for the tarball's copy: a path that names nobody. */
const PUBLISH_FROM = '/tmp';
/**
 * What npm packs beside dist/: package.json, the README and the license, and the notices "files"
 * names.
 */
const BESIDE_DIST = ['LICENSE', 'README.md', 'THIRD-PARTY-NOTICES.md', 'package.json'];

/** Stops with why, on stderr, and exit 1. */
function refuse(why) {
  process.stderr.write(`release: ${why}\n`);
  process.exit(1);
}

/** git's answer in the folder given, trimmed, or a refusal naming the command. */
function git(folder, ...args) {
  const answer = spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8' });
  if (answer.status !== 0) refuse(`git ${args.join(' ')} failed: ${answer.stderr.trim()}`);
  return answer.stdout.trim();
}

const repo = git(dirname(fileURLToPath(import.meta.url)), 'rev-parse', '--show-toplevel');
const keep = join(
  git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'),
  'xipsign-npm',
);
const pinFile = join(keep, 'pin.json');

/** npm's own registry, which every npm call names: this checkout's publishConfig.registry. */
function registryOfCheckout() {
  try {
    return registryOf(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')));
  } catch (error) {
    return refuse(`${error.message} Nothing was run.`);
  }
}
const REGISTRY = registryOfCheckout();

/** release.json's settings, or a refusal that ends with `nothing`. */
function readRelease(nothing) {
  try {
    return readReleaseConfig(new URL('release.json', import.meta.url));
  } catch (error) {
    return refuse(`${error.message} ${nothing}`);
  }
}

/** A new folder in `parent`, removed when the script exits, an interrupt among the ways it does. */
function folderOfItsOwn(parent) {
  const folder = mkdtempSync(join(parent, 'xipsign-npm-'));
  process.on('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }));
  return folder;
}

/** The sha-512 integrity of a file, as npm gives a tarball's. */
function integrityOf(file) {
  return `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`;
}

/**
 * npm's answer on its own registry, from this checkout unless `options` names another folder, so
 * that no other folder's .npmrc reaches it.
 */
function npm(args, options = {}) {
  return spawnSync('npm', [...args, '--registry', REGISTRY], {
    cwd: repo,
    encoding: 'utf8',
    ...options,
  });
}

/** Whether the registry holds the version, by npm's own answer: E404 where it doesn't. */
function isOnNpm(spec) {
  const answer = npm(['view', spec, 'version', '--json', '--prefer-online']);
  if (answer.status === 0) return true;
  if (errorCodeOf(answer) === 'E404') return false;
  return refuse(`npm couldn't say whether ${spec} is on npm: ${answer.stderr.trim()}`);
}

/**
 * Signs npm out as the run ends, whatever ends it, and says so where it did, or where it couldn't;
 * where npm holds no sign-in to clear, as once a publish has signed out before its read-back, it
 * says nothing.
 */
function signOutOnExit() {
  process.on('exit', () => {
    const signedOut = signOut(npm);
    if (signedOut.outcome === 'signed-out') {
      process.stderr.write(`release: npm is signed out of ${REGISTRY}.\n`);
    } else if (signedOut.outcome === 'failed') {
      if (signedOut.said !== '') process.stderr.write(`${signedOut.said}\n`);
      process.stderr.write(
        `release: npm logout failed, so npm may still be signed in: sign out with npm logout --registry ${REGISTRY}.\n`,
      );
    }
  });
}

/**
 * Takes test.yml's run at the commit as its gate and its specs, then builds and packs the commit,
 * and keeps the tarball with its pin.
 */
async function check(ref) {
  const { tests } = readRelease('Nothing was kept.');
  const verify = ['-C', repo, 'rev-parse', '-q', '--verify', `${ref}^{commit}`];
  const resolved = spawnSync('git', verify, { encoding: 'utf8' });
  if (resolved.status !== 0) refuse(`${ref} names no commit; nothing was kept`);
  const commit = resolved.stdout.trim();
  const manifest = JSON.parse(git(repo, 'show', `${commit}:package.json`));
  const spec = `${manifest.name}@${manifest.version}`;
  if (isOnNpm(spec)) refuse(`${spec} is on npm already: its version moves first; nothing was kept`);

  const token = process.env.GH_TOKEN ?? '';
  if (token === '') {
    refuse(
      `GH_TOKEN isn't set, and a check reads ${tests.workflow}'s run at the commit from GitHub's API with it; nothing was kept`,
    );
  }
  let repository;
  try {
    repository = repositoryOf(manifest);
  } catch (error) {
    refuse(`${error.message} Nothing was kept.`);
  }
  const tested = await testRunAt({ repository, commit, tests, token, fetch });
  if (!tested.ok) refuse(`${tested.why}; nothing was kept`);
  console.log(`${tests.workflow}'s run ${tested.run.id} passed at ${commit}: ${tested.run.url}`);

  const work = folderOfItsOwn(tmpdir());
  const log = join(tmpdir(), 'xipsign-npm-check.log');
  const out = openSync(log, 'w');
  const tree = join(work, 'tree');
  // Runs one step with its output in the log, and names the step and the log where it fails.
  const step = (name, command, args, cwd = tree) => {
    writeSync(out, `== ${name}\n`);
    const ran = spawnSync(command, args, { cwd, stdio: ['ignore', out, out] });
    if (ran.status !== 0) refuse(`${name} failed; its output is in ${log}`);
  };

  // A clone of its own at the commit, so that the package is built from the commit's files alone.
  step('the clone', 'git', ['clone', '-q', '--no-checkout', repo, tree], work);
  step('the checkout', 'git', ['-C', tree, 'checkout', '-q', '--detach', commit], work);
  step('the install', 'pnpm', ['install', '--frozen-lockfile', '--prefer-offline']);
  step('the build', 'pnpm', ['run', 'build']);
  // The build made dist/, so the pack runs no script, and npm answers with its JSON alone.
  writeSync(out, '== the pack\n');
  const pack = ['pack', '--json', '--ignore-scripts', '--pack-destination', work];
  const packed = spawnSync('npm', [...pack, '--registry', REGISTRY], {
    cwd: tree,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', out],
  });
  if (packed.status !== 0) refuse(`the pack failed; its output is in ${log}`);
  const [answer] = JSON.parse(packed.stdout);
  if (`${answer.name}@${answer.version}` !== spec) {
    refuse(
      `npm packed ${answer.name}@${answer.version}, and package.json is ${spec}; nothing was kept`,
    );
  }
  const paths = answer.files.map((file) => file.path);
  const stray = paths.filter((path) => !path.startsWith('dist/') && !BESIDE_DIST.includes(path));
  const lacking = [...BESIDE_DIST, 'dist/index.js', 'dist/index.d.ts'].filter(
    (path) => !paths.includes(path),
  );
  if (stray.length > 0 || lacking.length > 0) {
    refuse(
      `the package holds ${stray.join(', ') || 'nothing more'} and lacks ${lacking.join(', ') || 'nothing'} of what it should; nothing was kept`,
    );
  }
  const packedFile = join(work, answer.filename);
  const integrity = integrityOf(packedFile);
  if (integrity !== answer.integrity) {
    refuse(
      `npm gives the tarball ${answer.integrity}, and it reads ${integrity}; nothing was kept`,
    );
  }
  // The links as the tarball's own package.json names them, which npm's record keeps for good.
  const packedManifest = spawnSync('tar', ['-xzOf', packedFile, 'package/package.json'], {
    encoding: 'utf8',
  });
  if (packedManifest.status !== 0) {
    refuse(`tar couldn't read the tarball's package.json: ${packedManifest.stderr.trim()}`);
  }
  let packedPackage;
  let links;
  try {
    packedPackage = JSON.parse(packedManifest.stdout);
    links = linksOf(packedPackage);
  } catch (error) {
    refuse(`${error.message} Nothing was kept.`);
  }

  // What the pack holds, said whether or not the tarball is kept.
  const found = [
    `  integrity ${integrity}`,
    ...Object.entries(links).map(([field, link]) => `  ${field} ${link}`),
    `  ${answer.entryCount} files, ${answer.size} bytes packed, ${answer.unpackedSize} unpacked:`,
    ...answer.files.map((file) => `    ${file.path}  ${file.size}`),
  ];
  // npm refuses to publish a private package, so its tarball is never kept for a publish to send.
  if (packedPackage.private === true) {
    console.log(`Packed ${spec} from ${commit}, and kept nothing:`);
    for (const line of found) console.log(line);
    console.log(
      `Its package.json says it is private, which npm refuses to publish: a change of its own drops "private", and that change's commit is the one to check.`,
    );
    return;
  }

  mkdirSync(keep, { recursive: true });
  copyFileSync(packedFile, join(keep, answer.filename));
  const pin = {
    commit,
    name: answer.name,
    version: answer.version,
    file: answer.filename,
    integrity,
    links,
  };
  writeFileSync(`${pinFile}.new`, `${JSON.stringify(pin, null, 2)}\n`);
  renameSync(`${pinFile}.new`, pinFile);

  console.log(`Kept ${spec}, packed from ${commit}, at ${join(keep, answer.filename)}:`);
  for (const line of found) console.log(line);
  console.log(`Publish it from a checkout of ${commit}: scripts/release.mjs <code>`);
}

/**
 * Publishes a copy of the kept tarball from a folder that names nobody, signs npm out, and reads
 * the version back signed out.
 */
async function publish(code) {
  const release = readRelease('Nothing was published.');
  if (!existsSync(pinFile)) {
    refuse('no check run has kept a tarball: run scripts/release.mjs --check <commit> first');
  }
  const pin = JSON.parse(readFileSync(pinFile, 'utf8'));
  const spec = `${pin.name}@${pin.version}`;
  const head = git(repo, 'rev-parse', 'HEAD');
  if (head !== pin.commit) {
    refuse(
      `this checkout is at ${head}, and the kept tarball is ${pin.commit}'s: run this from a checkout of ${pin.commit}. Nothing was published.`,
    );
  }
  if (git(repo, 'status', '--porcelain', '--untracked-files=no') !== '') {
    refuse(
      `this checkout has changes, so the script running is not ${pin.commit}'s. Nothing was published.`,
    );
  }
  const tarball = join(keep, pin.file);
  if (!existsSync(tarball) || integrityOf(tarball) !== pin.integrity) {
    refuse(
      `the kept tarball is not the one its check run pinned, ${pin.integrity}. Nothing was published.`,
    );
  }
  const signedIn = npm(['whoami']);
  if (signedIn.status !== 0) {
    refuse(
      `npm is signed out of ${REGISTRY}: sign in with npm login --registry ${REGISTRY}, then run this again. Nothing was published.`,
    );
  }
  const account = signedIn.stdout.trim();
  if (account !== release.account) {
    refuse(`npm is signed in as ${account}, not ${release.account}. Nothing was published.`);
  }
  if (isOnNpm(spec)) refuse(`${spec} is on npm already. Nothing was published.`);

  const from = folderOfItsOwn(PUBLISH_FROM);
  copyFileSync(tarball, join(from, pin.file));
  if (integrityOf(join(from, pin.file)) !== pin.integrity) {
    refuse(`the tarball's copy in ${from} is not the pinned one. Nothing was published.`);
  }
  const env = code === undefined ? process.env : { ...process.env, npm_config_otp: code };
  const publishing = ['publish', `./${pin.file}`, '--access', 'public', '--ignore-scripts'];
  const published = npm(publishing, { cwd: from, env, stdio: 'inherit' });
  if (published.status !== 0) {
    refuse(
      `npm publish failed, as npm says above: sign in with npm login --registry ${REGISTRY}, then run this again for another try.`,
    );
  }

  const end = await signOutThenReadBack({
    spec,
    pin,
    window: release.window,
    registry: REGISTRY,
    account: release.account,
    home: homedir(),
    npm,
    wait: sleep,
    say: (line) => console.log(line),
  });
  if (!end.ok) refuse(end.why);
  for (const line of end.lines) console.log(line);
}

// An interrupt ends a run as an exit does, so that what an exit undoes is undone then too: the
// folders a run makes, and npm's sign-in.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(130));

const [first, second, ...rest] = process.argv.slice(2);
if (first === '--check' && second !== undefined && rest.length === 0) {
  await check(second);
} else {
  signOutOnExit();
  if (first === undefined) await publish(undefined);
  else if (/^\d{6}$/.test(first) && second === undefined) await publish(first);
  else {
    refuse(
      'usage: scripts/release.mjs --check <commit>, or scripts/release.mjs [<six-digit code>]',
    );
  }
}
