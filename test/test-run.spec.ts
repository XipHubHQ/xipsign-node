import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readReleaseConfig } from '../scripts/read-back.mjs';
import { type TestRunResult, repositoryOf, testRunAt } from '../scripts/test-run.mjs';

/**
 * The run a release's check takes as its gate and its specs (scripts/test-run.mjs), against a
 * stand-in for GitHub's API: the newest run of release.json's workflow at the commit, from a push
 * to its branch, which must have completed with success.
 */

const manifest = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as unknown;
const REPOSITORY = repositoryOf(manifest);
const { tests: TESTS } = readReleaseConfig(new URL('../scripts/release.json', import.meta.url));
const COMMIT = 'a'.repeat(40);
const TOKEN = 'token-a';

/** A run of the workflow as GitHub's API lists it, passed at the commit unless `change` says. */
function runOf(id: number, change: Record<string, unknown> = {}) {
  return {
    id,
    head_sha: COMMIT,
    event: 'push',
    head_branch: TESTS.branch,
    status: 'completed',
    conclusion: 'success',
    html_url: `https://github.com/${REPOSITORY}/actions/runs/${id}`,
    ...change,
  };
}

/** The read, against a stand-in for GitHub's API that answers `body` with `status`. */
async function read(body: unknown, status = 200) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push(new Request(input, init));
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  const result = await testRunAt({
    repository: REPOSITORY,
    commit: COMMIT,
    tests: TESTS,
    token: TOKEN,
    fetch,
  });
  return { result, requests };
}

/** Why the read refused, or '' where it didn't. */
const whyOf = (result: TestRunResult) => (result.ok ? '' : result.why);

describe('the run a check takes', () => {
  it('reads the workflow’s runs at the commit from a push to its branch, with the token and the API’s version, and answers the newest, which passed', async () => {
    const { result, requests } = await read({ workflow_runs: [runOf(7), runOf(9), runOf(8)] });
    const url = new URL(requests[0]!.url);

    expect(requests).toHaveLength(1);
    expect(url.origin).toBe('https://api.github.com');
    expect(url.pathname).toBe(`/repos/${REPOSITORY}/actions/workflows/${TESTS.workflow}/runs`);
    expect(url.searchParams.get('head_sha')).toBe(COMMIT);
    expect(url.searchParams.get('event')).toBe('push');
    expect(url.searchParams.get('branch')).toBe(TESTS.branch);
    expect(requests[0]!.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(requests[0]!.headers.get('X-GitHub-Api-Version')).toBe('2022-11-28');
    expect(result).toEqual({ ok: true, run: { id: 9, url: runOf(9).html_url } });
  });

  it('takes no run of another commit, a pull request or another branch, and refuses where none is left', async () => {
    const { result } = await read({
      workflow_runs: [
        runOf(3, { head_sha: 'b'.repeat(40) }),
        runOf(4, { event: 'pull_request' }),
        runOf(5, { head_branch: 'lean/a-change' }),
      ],
    });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain(`${TESTS.workflow} has no run at ${COMMIT}`);
    expect(whyOf(result)).toContain(`from a push to ${TESTS.branch}`);
  });

  it('refuses where the newest hasn’t completed, though an older one passed, naming its address', async () => {
    const running = runOf(8, { status: 'in_progress', conclusion: null });
    const { result } = await read({ workflow_runs: [runOf(7), running] });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('is in_progress');
    expect(whyOf(result)).toContain(running.html_url);
  });

  it('refuses where the newest ended otherwise than with success, naming how and its address', async () => {
    const failed = runOf(8, { conclusion: 'failure' });
    const { result } = await read({ workflow_runs: [runOf(7), failed] });

    expect(result.ok).toBe(false);
    expect(whyOf(result)).toContain('ended failure');
    expect(whyOf(result)).toContain(failed.html_url);
  });

  it('refuses where GitHub’s API answers otherwise than with the runs, or can’t be read', async () => {
    expect(whyOf((await read({ message: 'Not Found' }, 404)).result)).toContain('answered 404');
    expect(whyOf((await read({})).result)).toContain('with no list of runs');

    const unreachable = await testRunAt({
      repository: REPOSITORY,
      commit: COMMIT,
      tests: TESTS,
      token: TOKEN,
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(whyOf(unreachable)).toContain("GitHub's API couldn't be read");
    expect(whyOf(unreachable)).toContain('fetch failed');
  });
});

describe('the repository a check reads', () => {
  it('is the one package.json’s repository.url names, and an address that isn’t a GitHub repository’s is refused', () => {
    const named = (url: unknown) => () => repositoryOf({ repository: { url } });

    expect(REPOSITORY).toBe('XipHubHQ/xipsign-node');
    expect(named('https://github.com/XipHubHQ/xipsign-node')()).toBe(REPOSITORY);
    expect(named('https://gitlab.com/XipHubHQ/xipsign-node.git')).toThrow('not a GitHub');
    expect(named('git+https://github.com/XipHubHQ')).toThrow('not a GitHub');
    expect(() => repositoryOf({})).toThrow('repository.url is missing');
  });
});
