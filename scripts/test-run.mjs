/**
 * The run of the repository's test workflow at a commit, which a release's check takes as its gate
 * and its specs, so that neither runs twice on the same code. The workflow runs scripts/gates.sh
 * and the specs on each push to main, at the commit pushed, where a pull request's run tests the
 * merge of its head into its base; so the run a check takes is the newest at the commit from a push
 * to the branch release.json names. It is read from GitHub's API, in the repository that
 * package.json's repository.url names, with the token the check is given.
 */

/** GitHub's API, and the version of it these reads are written to. */
const GITHUB_API = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';

/**
 * The GitHub repository a parsed package.json's repository.url names, as `owner/name`. Throws,
 * naming the value, where it names none.
 */
export function repositoryOf(manifest) {
  const url = manifest?.repository?.url;
  const named =
    typeof url === 'string'
      ? /^(?:git\+)?https:\/\/github\.com\/([A-Za-z0-9-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url)
      : null;
  if (named === null) {
    throw new Error(
      `package.json's repository.url is ${JSON.stringify(url) ?? 'missing'}, not a GitHub repository's address.`,
    );
  }
  return `${named[1]}/${named[2]}`;
}

/**
 * Reads the runs of `tests.workflow` at `commit` from a push to `tests.branch`, from GitHub's API,
 * in `repository`, with `token`, by `fetch`, for at most `tests.readSeconds`. Answers
 * `{ ok: true, run }`, the run's id and its address, where the newest of them completed with
 * success; and `{ ok: false, why }` where there is none, where the newest hasn't completed or ended
 * otherwise, and where GitHub's API can't be read or answers otherwise than with its runs.
 */
export async function testRunAt({ repository, commit, tests, token, fetch }) {
  const runsAt = `${tests.workflow}'s runs at ${commit}`;
  const query = new URLSearchParams({ head_sha: commit, event: 'push', branch: tests.branch });
  const workflow = encodeURIComponent(tests.workflow);
  let answer;
  let body;
  try {
    answer = await fetch(
      `${GITHUB_API}/repos/${repository}/actions/workflows/${workflow}/runs?${query}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
        },
        signal: AbortSignal.timeout(tests.readSeconds * 1000),
      },
    );
    body = answer.status === 200 ? await answer.json() : undefined;
  } catch (error) {
    return { ok: false, why: `GitHub's API couldn't be read for ${runsAt}: ${error.message}` };
  }
  if (answer.status !== 200) {
    return { ok: false, why: `GitHub's API answered ${answer.status} for ${runsAt}` };
  }
  const runs = body?.workflow_runs;
  if (!Array.isArray(runs)) {
    return { ok: false, why: `GitHub's API answered ${runsAt} with no list of runs` };
  }
  const own = runs.filter(
    (run) =>
      run?.head_sha === commit &&
      run.event === 'push' &&
      run.head_branch === tests.branch &&
      Number.isInteger(run.id),
  );
  if (own.length === 0) {
    return {
      ok: false,
      why: `${tests.workflow} has no run at ${commit} from a push to ${tests.branch}: check a commit that ${tests.branch} holds, once its run has passed`,
    };
  }
  const newest = own.reduce((newer, run) => (run.id > newer.id ? run : newer));
  if (newest.status !== 'completed') {
    return {
      ok: false,
      why: `${tests.workflow}'s run at ${commit} is ${newest.status}: check again once it has passed, ${newest.html_url}`,
    };
  }
  if (newest.conclusion !== 'success') {
    return {
      ok: false,
      why: `${tests.workflow}'s run at ${commit} ended ${newest.conclusion}: ${newest.html_url}`,
    };
  }
  return { ok: true, run: { id: newest.id, url: newest.html_url } };
}
