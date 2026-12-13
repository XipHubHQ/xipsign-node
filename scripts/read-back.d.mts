/**
 * The types of read-back.mjs, for the specs that TypeScript checks; the script itself runs under
 * Node as JavaScript.
 */

/** The read-back's window, as release.json gives it. */
export interface ReadBackWindow {
  /** How long the read-back reads, in minutes. */
  forMinutes: number;
  /** How long it waits between two reads, in seconds. */
  everySeconds: number;
}

/** The tests a check takes, as release.json gives them. */
export interface Tests {
  /** The file name of the workflow that runs the gate and the specs. */
  workflow: string;
  /** The branch whose pushes the workflow tests. */
  branch: string;
  /** How long one read of GitHub's API may take, in seconds. */
  readSeconds: number;
}

/** A release's settings, as release.json gives them. */
export interface ReleaseConfig {
  /** The npm account that publishes the package. */
  account: string;
  /** The read-back's window. */
  window: ReadBackWindow;
  /** The tests a check takes. */
  tests: Tests;
}

/** The links a package names, by the names npm view reads them by. */
export interface Links {
  'repository.url': string;
  homepage: string;
  'bugs.url': string;
}

/**
 * What npm answered a command: its exit status, and what it printed on its output and, where it is
 * kept, on its errors; null where it printed to the terminal.
 */
export interface NpmAnswer {
  status: number | null;
  stdout: string | null;
  stderr?: string | null;
}

/** npm, as release.mjs runs it, on npm's own registry. */
export type Npm = (args: string[]) => NpmAnswer;

/** What npm logout did: signed npm out, found no sign-in to clear, or failed, with what npm said. */
export type SignOutResult =
  { outcome: 'signed-out' } | { outcome: 'none' } | { outcome: 'failed'; said: string };

/** What the read-back found: the pinned integrity, another, or none within the window. */
export type ReadBackResult =
  { found: 'pinned' } | { found: 'other'; integrity: string } | { found: 'none' };

/**
 * The tarball a publish sends, as its check run pinned it: the commit packed, its integrity, and
 * the links its package.json names.
 */
export interface Pin {
  commit: string;
  integrity: string;
  links: Links;
}

/** How a publish ends once npm publish has succeeded: the lines it prints, or why it refuses. */
export type PublishEnd = { ok: true; lines: string[] } | { ok: false; why: string };

/** Where npm's record of a version says it came from. */
export const ORIGIN_FIELDS: readonly string[];

/** The links a package names, by the names npm view reads them by. */
export const LINK_FIELDS: ReadonlyArray<keyof Links>;

/** The fields of npm's record of a version that the end of a publish reads back. */
export const RECORD_FIELDS: readonly string[];

/** The window in a parsed release.json; throws, naming the value, where one isn't positive. */
export function windowOf(config: unknown): ReadBackWindow;

/** The account in a parsed release.json; throws, naming the value, where it isn't a name. */
export function accountOf(config: unknown): string;

/** The tests in a parsed release.json; throws, naming the value, where one isn't one. */
export function testsOf(config: unknown): Tests;

/** The release.json at `file`; throws where it can't be read, or a value isn't one. */
export function readReleaseConfig(file: string | URL): ReleaseConfig;

/** The registry in a parsed package.json; throws, naming the value, where it isn't one. */
export function registryOf(manifest: unknown): string;

/** The links in a parsed package.json; throws, naming the field, where one is missing or empty. */
export function linksOf(manifest: unknown): Links;

/** The code of the error npm answered with, from its --json output; undefined where none. */
export function errorCodeOf(answer: NpmAnswer): string | undefined;

/** Signs npm out of its own registry by npm logout, and says how that went. */
export function signOut(npm: Npm): SignOutResult;

/** Reads the integrity npm's registry gives `spec`, within `window`, until it gives one. */
export function readBack(options: {
  spec: string;
  pinned: string;
  window: ReadBackWindow;
  npm: Npm;
  wait: (ms: number) => Promise<unknown>;
  say: (line: string) => void;
}): Promise<ReadBackResult>;

/** npm's record of `spec`, each of RECORD_FIELDS by its name, or undefined where npm view fails. */
export function recordOf(options: { spec: string; npm: Npm }): Record<string, string> | undefined;

/**
 * Signs npm out of `registry`, then reads the integrity npm's registry gives `spec`, signed out,
 * within `window`, then the rest of its record, which must hold no `home` and the pin's links.
 */
export function signOutThenReadBack(options: {
  spec: string;
  pin: Pin;
  window: ReadBackWindow;
  registry: string;
  account: string;
  home: string;
  npm: Npm;
  wait: (ms: number) => Promise<unknown>;
  say: (line: string) => void;
}): Promise<PublishEnd>;
