// How the app answers "which way do I run?" — settled before anything is written, so a start with
// no build says so and exits instead of quietly becoming a development server over the project
// directory, where `data/` is a GET away from anyone on the network. The second half of the file
// asks the same question of the dev server itself: asking for it is allowed, handing out the
// catalog is not.

import path from 'path';
import { isFileLoadingAllowed, resolveConfig, type ResolvedConfig } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import { resolveRunMode, type RunModeDecision } from './runMode.ts';

/** A refusal that names, in the sentence the seller will read, every setting it is about. */
function expectRefused(decision: RunModeDecision, ...named: string[]): void {
  expect(decision.ok).toBe(false);
  for (const name of named) {
    expect(decision).toEqual({ ok: false, error: expect.stringContaining(name) });
  }
}

describe('resolveRunMode', () => {
  it('answers production when a build stands and nothing asks for development', () => {
    expect(resolveRunMode({ nodeEnv: undefined, devFlag: undefined, hasBuild: true })).toEqual({
      ok: true,
      mode: 'production',
    });
  });

  it('answers production for an environment that calls itself development', () => {
    // The whole point of the decision: the mode is chosen here, not by NODE_ENV.
    expect(resolveRunMode({ nodeEnv: 'development', devFlag: undefined, hasBuild: true })).toEqual({
      ok: true,
      mode: 'production',
    });
    expect(resolveRunMode({ nodeEnv: 'test', devFlag: undefined, hasBuild: true })).toEqual({
      ok: true,
      mode: 'production',
    });
  });

  it('answers development only when ADELCO_DEV=1 asks for it', () => {
    // A build beside it is the state right after `npm run build`: the developer asked for the dev
    // server, so it is still the dev server that runs, not the build that happens to be there.
    for (const hasBuild of [true, false]) {
      expect(resolveRunMode({ nodeEnv: undefined, devFlag: '1', hasBuild })).toEqual({
        ok: true,
        mode: 'development',
      });
    }
  });

  it('does not take anything but 1 as a yes', () => {
    for (const devFlag of ['0', 'true', 'yes', 'production', '']) {
      expect(resolveRunMode({ nodeEnv: undefined, devFlag, hasBuild: true })).toEqual({
        ok: true,
        mode: 'production',
      });
    }
  });

  it('refuses ADELCO_DEV=1 beside NODE_ENV=production, naming both', () => {
    expectRefused(
      resolveRunMode({ nodeEnv: 'production', devFlag: '1', hasBuild: true }),
      'ADELCO_DEV=1',
      'NODE_ENV=production'
    );
  });

  it('refuses a start with no build rather than falling back to development', () => {
    // Whoever starts the app, and whatever the environment says: a missing build is a refusal, not
    // a reason to open a dev server, and the sentence names the command that puts it right.
    for (const nodeEnv of [undefined, 'production', 'development']) {
      expectRefused(resolveRunMode({ nodeEnv, devFlag: undefined, hasBuild: false }), 'npm run build');
    }
  });
});

/**
 * Vite's own answer is what is asked here — the config this app actually runs with, discovered
 * from the project root exactly as `createViteServer` discovers it, and the same check its static
 * middleware makes before a file leaves the process. A pattern list asserted on its own would pass
 * while Vite quietly ignored it.
 */
describe('the development server', () => {
  const root = process.cwd();
  let config: ResolvedConfig;

  beforeAll(async () => {
    config = await resolveConfig({ root }, 'serve');
  });

  const served = (relative: string): boolean =>
    isFileLoadingAllowed(config, path.join(root, relative));

  it('never serves what the seller keeps in data/', () => {
    expect(served('data/adelco.db')).toBe(false);
    expect(served('data/adelco.db-wal')).toBe(false);
    expect(served('data/adelco.db-shm')).toBe(false);
    // An older copy left behind is the same door: the pattern covers the folder, not the names.
    expect(served('data/backup-ticket-reset-20261216-022959/adelco.db')).toBe(false);
    expect(served('data/images/product-photo.jpg')).toBe(false);
  });

  it('keeps the defaults the deny list replaces', () => {
    // Setting server.fs.deny at all replaces Vite's own list, so the defaults are spelled out in
    // vite.config.ts; an environment file is still not a file the dev server hands out.
    expect(served('.env')).toBe(false);
    expect(served('.npmrc')).toBe(false);
    expect(served('.git/config')).toBe(false);
    expect(served('server/dev-cert.pem')).toBe(false);
  });

  it('still serves the app it is developing', () => {
    expect(served('index.html')).toBe(true);
    expect(served('src/main.tsx')).toBe(true);
  });
});
