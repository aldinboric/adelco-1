// The other window a killed restore leaves: `images/` gone, the seller's folder set aside, the
// archive's staged — the instant between the restore's two photo renames, when there is no photo
// folder under the live name at all. The danger here is a boot that simply creates an empty one,
// which answers every row with a 404 and loses the seller's photos beside a live copy of them.

import { describe, expect, it } from 'vitest';
import { killRestore, leftovers, storedPhotos } from './killedRestore.ts';
import { startTestApp } from './testServer.ts';

const killedDir = killRestore('photos');

const { api, apiBuffer, dataDir, login } = await startTestApp({
  label: 'adelco-restore-settlement-photos-',
  dataDir: killedDir,
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter(), createBackupRouter()];
  },
});

describe('a boot that finds the photo folder set aside', () => {
  it("puts the seller's photos back under their own name", async () => {
    const cookie = await login('admin', 'admin');
    const catalog = (await api('/products', { cookie })).body as Array<{
      name: string;
      id: number;
      image_path: string | null;
    }>;
    expect(catalog.map((product) => product.name).sort()).toEqual(['Downpipes', 'Fascia']);

    for (const product of catalog) {
      expect(product.image_path, `${product.name} has a photo`).toBeTruthy();
      const served = await apiBuffer(`/images/${product.image_path}`, cookie);
      expect(served.status, `the photo of ${product.name}`).toBe(200);
    }
    expect(storedPhotos(dataDir)).toHaveLength(2);
    // The staged folder — the archive's own photos, a copy the seller still holds in the zip — is
    // not kept beside the seller's as a second, unreachable image store.
    expect(leftovers(dataDir)).toEqual([]);
  });
});
