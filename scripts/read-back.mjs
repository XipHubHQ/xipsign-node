/**
 * The settings a release to npm reads; the links a package names, which a check reads in its
 * tarball; npm's sign-out, which every run of scripts/release.mjs but a check runs as it ends; and
 * the end of a publish, which release.mjs runs once npm publish has succeeded: it signs npm out,
 * then reads the version back from the registry signed out, as anyone can read a public package,
 * first its integrity, then the rest of the record npm keeps of it, which no one can edit once it
 * is published: where npm says the version came from, and its links. npm's registry gives a
 * version's integrity only once npm releases it.
 *
 * npm scans each new version before it releases it, which npm puts at "typically around five
 * minutes", and "up to 15 minutes or more, at peak times or depending on a package’s content and
 * size": https://github.blog/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/
 * So the read-back reads for as long as release.json's readBack window says, and says, the first
 * time the registry gives no integrity, that npm holds the version and what releases it. Signing
 * out first keeps no sign-in live for that long.
 */
import { readFileSync } from 'node:fs';

/**
 * Where npm's record of a version says it came from, which holds the path of the folder it was
 * published from.
 */
export const ORIGIN_FIELDS = ['_from', '_resolved'];

/** The links a package names, by the names npm view reads them by. */
export const LINK_FIELDS = ['repository.url', 'homepage', 'bugs.url'];

/** The fields of npm's record of a version that the end of a publish reads back. */
export const RECORD_FIELDS = [...ORIGIN_FIELDS, ...LINK_FIELDS];

/**
 * The read-back's window in a parsed release.json: `forMinutes`, how long it reads, and
 * `everySeconds`, how long it waits between two reads, each a positive number. Throws, naming the
 * value, where one isn't.
 */
export function windowOf(config) {
  const given = config?.readBack;
  for (const name of ['forMinutes', 'everySeconds']) {
    const value = given?.[name];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(
        `release.json's readBack.${name} is ${JSON.stringify(value) ?? 'missing'}, not a positive number.`,
      );
    }
  }
  return { forMinutes: given.forMinutes, everySeconds: given.everySeconds };
}

/**
 * The npm account that publishes the package, in a parsed release.json: `npm.account`. Throws,
 * naming the value, where it isn't an npm account's name.
 */
export function accountOf(config) {
  const account = config?.npm?.account;
  if (typeof account !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/.test(account)) {
    throw new Error(
      `release.json's npm.account is ${JSON.stringify(account) ?? 'missing'}, not an npm account's name.`,
    );
  }
  return account;
}

/**
 * The tests a check takes, in a parsed release.json: `tests.workflow`, the file name of the
 * workflow that runs the gate and the specs; `tests.branch`, the branch whose pushes it tests; and
 * `tests.readSeconds`, how long one read of GitHub's API may take. Throws, naming the value, where
 * one isn't.
 */
export function testsOf(config) {
  const given = config?.tests;
  const workflow = given?.workflow;
  if (typeof workflow !== 'string' || !/^[\w.-]+\.ya?ml$/.test(workflow)) {
    throw new Error(
      `release.json's tests.workflow is ${JSON.stringify(workflow) ?? 'missing'}, not a workflow file's name.`,
    );
  }
  const branch = given.branch;
  if (typeof branch !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(branch)) {
    throw new Error(
      `release.json's tests.branch is ${JSON.stringify(branch) ?? 'missing'}, not a branch's name.`,
    );
  }
  const readSeconds = given.readSeconds;
  if (typeof readSeconds !== 'number' || !Number.isFinite(readSeconds) || readSeconds <= 0) {
    throw new Error(
      `release.json's tests.readSeconds is ${JSON.stringify(readSeconds) ?? 'missing'}, not a positive number.`,
    );
  }
  return { workflow, branch, readSeconds };
}

/**
 * A release's settings, from the release.json at `file`: the npm account that publishes, the
 * read-back's window, and the tests a check takes. Throws where it can't be read, or a value isn't
 * one.
 */
export function readReleaseConfig(file) {
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`release.json can't be read as JSON: ${error.message}.`);
  }
  return { account: accountOf(config), window: windowOf(config), tests: testsOf(config) };
}

/**
 * npm's own registry, which every npm call names, in a parsed package.json: its
 * `publishConfig.registry`, an https address that ends in a slash. Throws, naming the value, where
 * it isn't one.
 */
export function registryOf(manifest) {
  const registry = manifest?.publishConfig?.registry;
  if (typeof registry !== 'string' || !/^https:\/\/[^\s/]+\/$/.test(registry)) {
    throw new Error(
      `package.json's publishConfig.registry is ${JSON.stringify(registry) ?? 'missing'}, not an https address that ends in a slash.`,
    );
  }
  return registry;
}

/**
 * The links a parsed package.json names, by LINK_FIELDS: its repository's address, its homepage
 * and its bugs' address. Throws, naming the field, where one is missing or empty.
 */
export function linksOf(manifest) {
  const links = {
    'repository.url': manifest?.repository?.url,
    homepage: manifest?.homepage,
    'bugs.url': manifest?.bugs?.url,
  };
  for (const field of LINK_FIELDS) {
    if (typeof links[field] !== 'string' || links[field] === '') {
      throw new Error(`The packed package.json names no ${field}.`);
    }
  }
  return links;
}

/**
 * The code of the error npm answered a command with, such as E404 or ENEEDAUTH, from the JSON npm
 * prints where a command run with --json fails; undefined where it printed none.
 */
export function errorCodeOf(answer) {
  try {
    return JSON.parse(answer.stdout ?? '')?.error?.code;
  } catch {
    return undefined;
  }
}

/**
 * Signs npm out of its own registry by npm logout, which revokes the sign-in's token at the
 * registry, then clears it from the machine. Answers `{ outcome: 'signed-out' }` where it did;
 * `{ outcome: 'none' }` where npm held no sign-in to clear, which npm answers with ENEEDAUTH; and
 * `{ outcome: 'failed', said }`, with what npm said, where npm logout failed otherwise, as it does
 * where the registry can't be reached, which leaves the sign-in where it was.
 */
export function signOut(npm) {
  const answer = npm(['logout', '--json']);
  if (answer.status === 0) return { outcome: 'signed-out' };
  if (errorCodeOf(answer) === 'ENEEDAUTH') return { outcome: 'none' };
  return { outcome: 'failed', said: (answer.stderr ?? '').trim() };
}

/**
 * Reads the integrity npm's registry gives `spec`, by npm view, online, every `everySeconds` for
 * `forMinutes`, until it gives one. The first time it gives none, it says that npm holds the
 * version, what releases it, and how long the read-back reads. Answers `{ found: 'pinned' }` where
 * the integrity is `pinned`, `{ found: 'other', integrity }` where it is another, and
 * `{ found: 'none' }` where the registry gave none within the window.
 */
export async function readBack({ spec, pinned, window, npm, wait, say }) {
  const reads = Math.floor((window.forMinutes * 60) / window.everySeconds) + 1;
  for (let read = 1; read <= reads; read += 1) {
    const answer = npm(['view', spec, 'dist.integrity', '--prefer-online']);
    const integrity = answer.status === 0 ? answer.stdout.trim() : '';
    if (integrity === pinned) return { found: 'pinned' };
    if (integrity !== '') return { found: 'other', integrity };
    if (read === 1) {
      say(
        `npm holds ${spec} until its scan of the new version passes, then releases it itself: npm puts the scan at about five minutes, and at times 15 or more. Reading its integrity every ${window.everySeconds} seconds, for about ${window.forMinutes} minutes.`,
      );
    }
    if (read < reads) await wait(window.everySeconds * 1000);
  }
  return { found: 'none' };
}

/**
 * npm's record of `spec`: each of RECORD_FIELDS as npm view gives it, online, and '' where the
 * record holds none. Answers undefined where npm view fails.
 */
export function recordOf({ spec, npm }) {
  const record = {};
  for (const field of RECORD_FIELDS) {
    const answer = npm(['view', spec, field, '--prefer-online']);
    if (answer.status !== 0) return undefined;
    record[field] = (answer.stdout ?? '').trim();
  }
  return record;
}

/**
 * What a publish does once npm publish has succeeded: signs npm out, so that no sign-in stays live
 * while it reads, then reads the integrity back, then the rest of npm's record of the version.
 * Answers `{ ok: true, lines }`, the lines to print, where npm gives the pinned integrity and a
 * record that holds no `home`, the folder of the person who published, where it says the version
 * came from, and names the links the pin does; and `{ ok: false, why }` where the publish refuses:
 * where npm logout fails, before any read, having said what npm said, and release.mjs's own
 * sign-out as it ends then says whether npm is signed out; where npm gives another integrity, or
 * none within the window; where npm view can't read the record; where the record holds `home`;
 * and where a link isn't the pin's. Where npm held no sign-in to clear, it is signed out, and the
 * reads go on.
 */
export async function signOutThenReadBack({
  spec,
  pin,
  window,
  registry,
  account,
  home,
  npm,
  wait,
  say,
}) {
  const signedOut = signOut(npm);
  if (signedOut.outcome === 'failed') {
    if (signedOut.said !== '') say(signedOut.said);
    return {
      ok: false,
      why: `npm published ${spec}, and npm logout failed, so nothing was read back: once npm is signed out, read it with npm view ${spec} dist.integrity --registry ${registry}, which needs no sign-in.`,
    };
  }
  const read = await readBack({ spec, pinned: pin.integrity, window, npm, wait, say });
  if (read.found === 'other') {
    return {
      ok: false,
      why: `${spec} is on npm, and npm reads its integrity as ${read.integrity}, not the pinned ${pin.integrity}. npm is signed out: sign in with npm login --registry ${registry} for anything you then do on npm.`,
    };
  }
  if (read.found === 'none') {
    return {
      ok: false,
      why: `npm published ${spec} and holds it still: its registry gave no integrity for it in about ${window.forMinutes} minutes. npm may be holding it for review after its scan, or have blocked it, which it may tell ${account} of, with a way to appeal. npm is signed out: read it later with npm view ${spec} dist.integrity --registry ${registry}, which needs no sign-in.`,
    };
  }
  const record = recordOf({ spec, npm });
  if (record === undefined) {
    return {
      ok: false,
      why: `npm published ${spec} with the pinned integrity, and npm view couldn't read the rest of its record. npm is signed out: read it with npm view ${spec} ${RECORD_FIELDS.join(' ')} --registry ${registry}, which needs no sign-in.`,
    };
  }
  const origin = ORIGIN_FIELDS.find((field) => record[field].includes(home));
  if (home !== '' && origin !== undefined) {
    return {
      ok: false,
      why: `npm published ${spec} with the pinned integrity, and its record's ${origin} is ${record[origin]}, which holds ${home}. A published record can't be edited. npm is signed out.`,
    };
  }
  const changed = LINK_FIELDS.find((field) => record[field] !== pin.links?.[field]);
  if (changed !== undefined) {
    return {
      ok: false,
      why: `npm published ${spec} with the pinned integrity, and its record's ${changed} is ${record[changed] || 'empty'}, where the tarball's is ${pin.links?.[changed]}. A published record can't be edited. npm is signed out.`,
    };
  }
  return {
    ok: true,
    lines: [
      `Published ${spec} from ${pin.commit}. npm reads its integrity back as pinned:`,
      `  ${pin.integrity}`,
      'and its record as:',
      ...RECORD_FIELDS.map((field) => `  ${field} ${record[field] || '(none)'}`),
      `npm is signed out of ${registry}.`,
    ],
  };
}
