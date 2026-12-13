/**
 * The types of test-run.mjs, for the specs that TypeScript checks; the script itself runs under
 * Node as JavaScript.
 */
import type { Tests } from './read-back.mjs';

/** The run a check takes: its id, and its address on GitHub. */
export interface TestRun {
  id: number;
  url: string;
}

/** What the read found: the run that passed at the commit, or why the check refuses. */
export type TestRunResult = { ok: true; run: TestRun } | { ok: false; why: string };

/** The repository a parsed package.json's repository.url names, as owner/name; throws where none. */
export function repositoryOf(manifest: unknown): string;

/**
 * Reads the runs of `tests.workflow` at `commit` from a push to `tests.branch` from GitHub's API,
 * and answers the newest where it passed, or why the check refuses.
 */
export function testRunAt(options: {
  repository: string;
  commit: string;
  tests: Tests;
  token: string;
  fetch: typeof globalThis.fetch;
}): Promise<TestRunResult>;
