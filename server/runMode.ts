// Which way this process runs, and — when it cannot start — the sentence that says why.

export type RunMode = 'production' | 'development';

export interface RunModeInput {
  /** What `NODE_ENV` says. Read to refuse a contradiction, never to choose the mode. */
  nodeEnv: string | undefined;
  /** `ADELCO_DEV=1`: the one way to ask for the development server. */
  devFlag: string | undefined;
  /** Whether `dist/index.html` — the file every production answer comes from — is there. */
  hasBuild: boolean;
}

export type RunModeDecision = { ok: true; mode: RunMode } | { ok: false; error: string };

/**
 * Which way the app runs, and why.
 *
 * Production is the default and development is an explicit choice. The question used to be asked
 * of `NODE_ENV`, which meant `npm start` — no `NODE_ENV` at all — fell into the branch written for
 * development, where Vite serves the project directory itself: the database, its write-ahead log
 * and whatever an older backup left in `data/` all a `GET` away for anyone on the same network. A
 * start that cannot serve a build must therefore say so and stop, never quietly open a server over
 * the seller's own files.
 *
 * So the three facts are read once, and the mode is an answer rather than a variable:
 * `ADELCO_DEV=1` is the only way to ask for the development server; asking for it beside
 * `NODE_ENV=production` is a question with no answer and is refused by name, rather than resolved
 * in one direction or the other; and without a build there is nothing to serve in production, so
 * the start is refused before a port is opened. "A build" means the `dist/index.html` production
 * answers with, not merely a `dist/` folder: a build that failed after making the folder would
 * otherwise open a port over nothing and answer every page with a server-side error.
 */
export function resolveRunMode(input: RunModeInput): RunModeDecision {
  if (input.devFlag === '1') {
    if (input.nodeEnv === 'production') {
      return {
        ok: false,
        error: 'ADELCO_DEV=1 is refused while NODE_ENV=production. Unset one of the two.',
      };
    }
    return { ok: true, mode: 'development' };
  }
  if (!input.hasBuild) {
    return {
      ok: false,
      error:
        'No production build in dist/. Run "npm run build" first. ' +
        'For the development server run "npm run dev".',
    };
  }
  return { ok: true, mode: 'production' };
}
