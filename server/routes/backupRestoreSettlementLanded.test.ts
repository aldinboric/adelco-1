// The window on the far side of the swap: both renames have landed — the archive's database and
// the archive's photos are live — and the process died before it could take the marker down. The
// marker is the whole question here. Without it the boot would be right to treat the copies set
// aside as spent; with it standing, the boot cannot know the seller was ever shown a finished
// restore, so the rule says the seller's own halves go back and the archive is staged again.
//
// This is the only window in which the live database is the archive's, so it is the only one that
// exercises the database half of the settle: the seller's copy taking the live name back.

import { describe, expect, it } from 'vitest';
import { killRestore, leftovers } from './killedRestore.ts';
import { startTestApp } from './testServer.ts';

const killedDir = killRestore('marker');

const { api, apiBuffer, dataDir, login } = await startTestApp({
  label: 'adelco-restore-settlement-landed-',
  dataDir: killedDir,
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter(), createBackupRouter()];
  },
});

describe('a boot that finds a restore landed with its marker still standing', () => {
  it("puts the seller's database and photos back under their own names", async () => {
    const cookie = await login('admin', 'admin');

    // The archive's rows would not name 'Downpipes' or 'Written After Backup': finding them means
    // the live database is the seller's copy again, taken back from beside a catalog that was the
    // archive's.
    const colors = await api('/colors', { cookie });
    expect(colors.status).toBe(200);
    expect((colors.body as Array<{ name: string }>).map((color) => color.name)).toContain(
      'Written After Backup'
    );
    const catalog = (await api('/products', { cookie })).body as Array<{
      name: string;
      image_path: string | null;
    }>;
    expect(catalog.map((product) => product.name).sort()).toEqual(['Downpipes', 'Fascia']);

    for (const product of catalog) {
      expect(product.image_path, `${product.name} has a photo`).toBeTruthy();
      const served = await apiBuffer(`/images/${product.image_path}`, cookie);
      expect(served.status, `the photo of ${product.name}`).toBe(200);
    }
    expect(leftovers(dataDir)).toEqual([]);
  });
});
