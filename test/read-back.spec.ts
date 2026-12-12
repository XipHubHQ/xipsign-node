import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type NpmAnswer,
  type PublishEnd,
  type ReadBackWindow,
  RECORD_FIELDS,
  accountOf,
  errorCodeOf,
  linksOf,
  readBack,
  readReleaseConfig,
  registryOf,
  signOut,
  signOutThenReadBack,
  testsOf,
  windowOf,
} from '../scripts/read-back.mjs';

/**
 * A release's settings, npm's sign-out, and the end of a publish (scripts/read-back.mjs), against
 * a stand-in for npm: the sign-out tells a sign-in cleared from none to clear and from a failure,
 * by npm's own error code; once npm publish has succeeded, the end signs npm out before its first
 * read; it reads the version's integrity until npm's registry gives one, for as long as its window
 * says, and says once, when the registry first gives none, that npm holds the version; then it
 * reads the rest of npm's record, which must hold no one's home folder and the links the tarball
 * named.
 */

/**
 * How npm logout answers: signed out, with no sign-in to clear, or failed, as where the registry
 * can't be reached.
 */
type Logout = 'signed-out' | 'none' | 'failed';

/** What npm prints on its errors where npm logout fails as an unreachable registry fails it. */
const UNREACHABLE = 'npm error code ECONNREFUSED';

/** npm logout's answer, as npm 11 gives it with --json. */
function logoutAnswer(logout: Logout): NpmAnswer {
  if (logout === 'signed-out') return { status: 0, stdout: '', stderr: '' };
  const code = logout === 'none' ? 'ENEEDAUTH' : 'ECONNREFUSED';
  const stderr = logout === 'none' ? 'npm error code ENEEDAUTH' : UNREACHABLE;
  return { status: 1, stdout: JSON.stringify({ error: { code, summary: 'stand-in' } }), stderr };
}

/** package.json, as the release reads it. */
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string;
  version: string;
  [field: string]: unknown;
};

const SPEC = `${manifest.name}@${manifest.version}`;
const REGISTRY = registryOf(manifest);
const LINKS = linksOf(manifest);
const PINNED = 'sha512-the-pinned-integrity';
const PIN = { commit: 'the-pinned-commit', integrity: PINNED, links: LINKS };
/** Five reads: at 0, 30, 60, 90 and 120 seconds. */
const WINDOW: ReadBackWindow = { forMinutes: 2, everySeconds: 30 };
/** The home folder of the one who published, a stand-in. */
const HOME = '/Users/example';
/** npm's record of the version, as a publish from a folder of its own in /tmp leaves it. */
const RECORD: Record<string, string> = {
  _from: 'file:the-tarball.tgz',
  _resolved: '/tmp/xipsign-npm-a1b2c3/the-tarball.tgz',
  ...LINKS,
};

/**
 * The read-back, against a stand-in for npm that gives each read the integrity `answers` holds in
 * turn, and none where it holds '' or has run out, as npm view does for a version it can't find.
 */
async function run(answers: string[]) {
  const reads: string[][] = [];
  const waits: number[] = [];
  const said: string[] = [];
  const npm = (args: string[]): NpmAnswer => {
    reads.push(args);
    const integrity = answers[reads.length - 1] ?? '';
    return integrity === '' ? { status: 1, stdout: '' } : { status: 0, stdout: `${integrity}\n` };
  };
  const result = await readBack({
    spec: SPEC,
    pinned: PINNED,
    window: WINDOW,
    npm,
    wait: async (ms) => {
      waits.push(ms);
    },
    say: (line) => {
      said.push(line);
    },
  });
  return { result, reads, waits, said };
}

describe('the read-back of a publish', () => {
  it('reads the integrity by npm view, online, and answers at once where it is the pin’s', async () => {
    const { result, reads, waits, said } = await run([PINNED]);

    expect(result).toEqual({ found: 'pinned' });
    expect(reads).toEqual([['view', SPEC, 'dist.integrity', '--prefer-online']]);
    expect(waits).toEqual([]);
    expect(said).toEqual([]);
  });

  it('says once that npm holds the version, and reads it every everySeconds until the pin’s comes', async () => {
    const { result, reads, waits, said } = await run(['', '', PINNED]);

    expect(result).toEqual({ found: 'pinned' });
    expect(reads).toHaveLength(3);
    expect(waits).toEqual([30_000, 30_000]);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(SPEC);
    expect(said[0]).toContain('30 seconds');
    expect(said[0]).toContain('2 minutes');
  });

  it('answers another integrity at once, and reads no more', async () => {
    const { result, reads, waits } = await run(['', 'sha512-another-integrity']);

    expect(result).toEqual({ found: 'other', integrity: 'sha512-another-integrity' });
    expect(reads).toHaveLength(2);
    expect(waits).toEqual([30_000]);
  });

  it('reads through its whole window, then answers that the registry gave none', async () => {
    const { result, reads, waits, said } = await run([]);

    expect(result).toEqual({ found: 'none' });
    expect(reads).toHaveLength(5);
    expect(waits).toEqual([30_000, 30_000, 30_000, 30_000]);
    expect(said).toHaveLength(1);
  });
});

/** How the stand-in for npm answers, by default as for a publish that went as it should. */
interface StandIn {
  /** How npm logout answers. */
  logout?: Logout;
  /** npm's record of the version, or null where npm view can't read it. */
  record?: Record<string, string> | null;
  /** The home folder of the one who published. */
  home?: string;
}

/**
 * The end of a publish, once npm publish has succeeded, against a stand-in for npm whose reads of
 * the integrity give what `answers` holds in turn, as `run`'s do, and which answers the rest as
 * `given` says.
 */
async function end(answers: string[], given: StandIn = {}) {
  const { logout = 'signed-out', record = RECORD, home = HOME } = given;
  const calls: string[][] = [];
  const waits: number[] = [];
  const said: string[] = [];
  let reads = 0;
  const npm = (args: string[]): NpmAnswer => {
    calls.push(args);
    if (args[0] === 'logout') return logoutAnswer(logout);
    const field = args[2]!;
    if (field !== 'dist.integrity') {
      if (record === null) return { status: 1, stdout: '' };
      return { status: 0, stdout: `${record[field] ?? ''}\n` };
    }
    const integrity = answers[reads] ?? '';
    reads += 1;
    return integrity === '' ? { status: 1, stdout: '' } : { status: 0, stdout: `${integrity}\n` };
  };
  const result = await signOutThenReadBack({
    spec: SPEC,
    pin: PIN,
    window: WINDOW,
    registry: REGISTRY,
    account: 'the-account',
    home,
    npm,
    wait: async (ms) => {
      waits.push(ms);
    },
    say: (line) => {
      said.push(line);
    },
  });
  return { result, calls, waits, said };
}

/** Why the end refused, or '' where it didn't. */
const whyOf = (result: PublishEnd) => (result.ok ? '' : result.why);

/** npm view's arguments for a field of the version's record. */
const view = (field: string) => ['view', SPEC, field, '--prefer-online'];

/** npm logout's arguments, which ask for its answer as JSON. */
const LOGOUT = ['logout', '--json'];

describe('npm’s sign-out', () => {
  /** The sign-out, against a stand-in for npm whose logout answers as `logout` says. */
  function signingOut(logout: Logout) {
    const calls: string[][] = [];
    const result = signOut((args) => {
      calls.push(args);
      return logoutAnswer(logout);
    });
    return { result, calls };
  }

  it('signs out by npm logout, asking for its answer as JSON, and says it did', () => {
    const { result, calls } = signingOut('signed-out');

    expect(calls).toEqual([LOGOUT]);
    expect(result).toEqual({ outcome: 'signed-out' });
  });

  it('says there was no sign-in to clear where npm answers ENEEDAUTH', () => {
    expect(signingOut('none').result).toEqual({ outcome: 'none' });
  });

  it('says it failed, with what npm said, where npm logout fails otherwise', () => {
    expect(signingOut('failed').result).toEqual({ outcome: 'failed', said: UNREACHABLE });
    // npm gone, or an answer with no JSON, is a failure too.
    expect(signOut(() => ({ status: null, stdout: null, stderr: null }))).toEqual({
      outcome: 'failed',
      said: '',
    });
    expect(signOut(() => ({ status: 1, stdout: 'not JSON' }))).toEqual({
      outcome: 'failed',
      said: '',
    });
  });

  it('reads npm’s error code from its JSON alone, and none from anything else', () => {
    const answer = (stdout: string | null): NpmAnswer => ({ status: 1, stdout });

    expect(errorCodeOf(answer(JSON.stringify({ error: { code: 'E404' } })))).toBe('E404');
    expect(errorCodeOf(answer(''))).toBeUndefined();
    expect(errorCodeOf(answer(null))).toBeUndefined();
    expect(errorCodeOf(answer('null'))).toBeUndefined();
    expect(errorCodeOf(answer('npm error code E404'))).toBeUndefined();
  });
});

describe('the end of a publish', () => {
  it('signs npm out before its first read, then reads the integrity and the record, and says each and that npm is signed out', async () => {
    const { result, calls } = await end([PINNED]);

    expect(calls).toEqual([LOGOUT, view('dist.integrity'), ...RECORD_FIELDS.map(view)]);
    expect(result).toEqual({
      ok: true,
      lines: [
        `Published ${SPEC} from the-pinned-commit. npm reads its integrity back as pinned:`,
        `  ${PINNED}`,
        'and its record as:',
        ...RECORD_FIELDS.map((field) => `  ${field} ${RECORD[field]}`),
        `npm is signed out of ${REGISTRY}.`,
      ],
    });
  });

  it('reads nothing where npm logout fails, says what npm said, and names the read for later', async () => {
    const { result, calls, waits, said } = await end([PINNED], { logout: 'failed' });

    expect(calls).toEqual([LOGOUT]);
    expect(waits).toEqual([]);
    expect(said).toEqual([UNREACHABLE]);
    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('npm logout failed');
    expect(whyOf(result)).toContain(`npm view ${SPEC} dist.integrity --registry ${REGISTRY}`);
    // How to sign out is the line release.mjs's own sign-out gives as it ends.
    expect(whyOf(result)).not.toContain('npm logout --registry');
  });

  it('reads on where npm held no sign-in to clear, which leaves it signed out', async () => {
    const { result, calls } = await end([PINNED], { logout: 'none' });

    expect(calls).toEqual([LOGOUT, view('dist.integrity'), ...RECORD_FIELDS.map(view)]);
    expect(result.ok).toBe(true);
  });

  it('says npm is signed out where the integrity is another, and names npm login for what comes next', async () => {
    const { result, calls } = await end(['sha512-another-integrity']);

    expect(calls).toEqual([LOGOUT, view('dist.integrity')]);
    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('sha512-another-integrity');
    expect(whyOf(result)).toContain('npm is signed out');
    expect(whyOf(result)).toContain(`npm login --registry ${REGISTRY}`);
    expect(whyOf(result)).not.toContain('npm logout');
  });

  it('says npm is signed out where none comes in the window, and names the read for later, which needs no sign-in', async () => {
    const { result, calls, said } = await end([]);

    expect(calls[0]).toEqual(LOGOUT);
    expect(calls.slice(1)).toEqual(Array(5).fill(view('dist.integrity')));
    expect(said).toHaveLength(1);
    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('npm is signed out');
    expect(whyOf(result)).toContain(`npm view ${SPEC} dist.integrity --registry ${REGISTRY}`);
    expect(whyOf(result)).toContain('needs no sign-in');
    expect(whyOf(result)).not.toContain('npm logout');
  });

  it('names the read of the record for later where npm view can’t read it', async () => {
    const { result } = await end([PINNED], { record: null });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('npm is signed out');
    expect(whyOf(result)).toContain(
      `npm view ${SPEC} ${RECORD_FIELDS.join(' ')} --registry ${REGISTRY}`,
    );
  });

  it('refuses where the record says the version came from the home folder of the one who published', async () => {
    const resolved = `${HOME}/xipsign-node/the-tarball.tgz`;
    const record = { ...RECORD, _resolved: resolved };
    const { result } = await end([PINNED], { record });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain(`_resolved is ${resolved}`);
    expect(whyOf(result)).toContain('npm is signed out');
    // With no home folder to look for, there is none to find.
    expect((await end([PINNED], { record, home: '' })).result.ok).toBe(true);
  });

  it('refuses where a link in the record isn’t the one the tarball named', async () => {
    const record = { ...RECORD, homepage: 'https://example.com' };
    const { result } = await end([PINNED], { record });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('homepage is https://example.com');
    expect(whyOf(result)).toContain(`the tarball's is ${LINKS.homepage}`);
  });
});

describe('a release’s settings', () => {
  it('in release.json read whole, with a window that outlasts the 15 minutes npm gives its scan of a new version at peak times', () => {
    // npm puts its scan at "typically around five minutes", and "up to 15 minutes or more, at peak
    // times": https://github.blog/changelog/2026-07-28-npm-publish-time-malware-scanning-and-dual-use-metadata/
    const file = new URL('../scripts/release.json', import.meta.url);
    const { window } = readReleaseConfig(file);

    expect(window.forMinutes).toBeGreaterThanOrEqual(15);
    expect(window.everySeconds).toBeLessThan(window.forMinutes * 60);
  });

  it('refuses a window value that is missing, zero, negative or not a number, naming it', () => {
    expect(() => windowOf({})).toThrow('readBack.forMinutes is missing');
    expect(() => windowOf({ readBack: { forMinutes: 30 } })).toThrow(
      'readBack.everySeconds is missing',
    );
    expect(() => windowOf({ readBack: { forMinutes: 0, everySeconds: 15 } })).toThrow(
      'readBack.forMinutes is 0',
    );
    expect(() => windowOf({ readBack: { forMinutes: 30, everySeconds: -15 } })).toThrow(
      'readBack.everySeconds is -15',
    );
    expect(() => windowOf({ readBack: { forMinutes: '30', everySeconds: 15 } })).toThrow(
      'readBack.forMinutes is "30"',
    );
  });

  it('names in release.json the workflow that runs the gate and the specs on each push to its branch', () => {
    const { tests } = readReleaseConfig(new URL('../scripts/release.json', import.meta.url));
    const workflow = readFileSync(
      new URL(`../.github/workflows/${tests.workflow}`, import.meta.url),
      'utf8',
    );

    expect(workflow).toContain(`branches: [${tests.branch}]`);
    expect(workflow).toContain('sh scripts/gates.sh');
    expect(workflow).toContain('pnpm test');
    expect(tests.readSeconds).toBeGreaterThan(0);
  });

  it('refuses a tests value that is missing or isn’t one, naming it', () => {
    const tests = (change: object) => () =>
      testsOf({ tests: { workflow: 'test.yml', branch: 'main', readSeconds: 30, ...change } });

    expect(() => testsOf({})).toThrow('tests.workflow is missing');
    expect(tests({ workflow: 'test' })).toThrow('tests.workflow is "test"');
    expect(tests({ workflow: '../test.yml' })).toThrow('tests.workflow is "../test.yml"');
    expect(tests({ branch: undefined })).toThrow('tests.branch is missing');
    expect(tests({ branch: 'main branch' })).toThrow('tests.branch is "main branch"');
    expect(tests({ readSeconds: 0 })).toThrow('tests.readSeconds is 0');
    expect(tests({ readSeconds: '30' })).toThrow('tests.readSeconds is "30"');
    expect(tests({})()).toEqual({ workflow: 'test.yml', branch: 'main', readSeconds: 30 });
  });

  it('refuses an account that is missing or isn’t an npm account’s name, naming it', () => {
    expect(() => accountOf({})).toThrow('npm.account is missing');
    expect(() => accountOf({ npm: { account: 'Xip Hub' } })).toThrow('npm.account is "Xip Hub"');
    expect(() => accountOf({ npm: { account: 42 } })).toThrow('npm.account is 42');
    expect(accountOf({ npm: { account: 'example-org' } })).toBe('example-org');
  });

  it('names npm’s own registry in package.json, and refuses one that isn’t https or has no slash at its end', () => {
    const registry = (value: unknown) => () => registryOf({ publishConfig: { registry: value } });

    expect(REGISTRY).toBe('https://registry.npmjs.org/');
    expect(() => registryOf({})).toThrow('publishConfig.registry is missing');
    expect(registry('http://registry.npmjs.org/')).toThrow('is "http://registry.npmjs.org/"');
    expect(registry('https://registry.npmjs.org')).toThrow('is "https://registry.npmjs.org"');
  });

  it('names the public repository and the Contact page in package.json, and refuses a link that is missing or empty', () => {
    const changed = (change: object) => () => linksOf({ ...manifest, ...change });

    expect(LINKS['repository.url']).toContain('github.com/XipHubHQ/xipsign-node');
    expect(LINKS.homepage).toContain('github.com/XipHubHQ/xipsign-node');
    expect(LINKS['bugs.url']).toMatch(/\/contact$/);
    expect(changed({ repository: 'xipsign-node' })).toThrow('names no repository.url');
    expect(changed({ homepage: '' })).toThrow('names no homepage');
    expect(changed({ bugs: {} })).toThrow('names no bugs.url');
  });
});
