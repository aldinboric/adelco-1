// The boot that settles what a killed process left behind.
//
// The window these tests stand in cannot be entered from inside a living process: the route's own
// catch puts back whatever it took, so no `throw` leaves the catalog half of one snapshot. So a
// process of its own makes the state — `killedRestore.ts` runs a real restore and has it end
// itself between the photo rename and the database rename — and this suite boots against the
// directory it died in. The boot is the code under test; everything below is read over HTTP, as
// the seller's screen reads it.

import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { killRestore, leftovers, storedPhotos } from './killedRestore.ts';
import { startTestApp } from './testServer.ts';

/** The kill the ticket names: the archive's photos live, the seller's database live. */
const killedDir = killRestore('database');

const { api, apiBuffer, dataDir, login } = await startTestApp({
  label: 'adelco-restore-settlement-',
  dataDir: killedDir,
  routers: async () => {
    const { createBackupRouter } = await import('./backupRoutes.ts');
    const { createCatalogRouter } = await import('./catalogRoutes.ts');
    return [createCatalogRouter(), createBackupRouter()];
  },
});

const { RESTORE_FILES, settleInterruptedRestore } = await import('../restoreSettle.ts');

interface ProductRow {
  id: number;
  name: string;
  image_path: string | null;
}

async function products(cookie: string): Promise<ProductRow[]> {
  const res = await api('/products', { cookie });
  expect(res.status).toBe(200);
  return res.body as ProductRow[];
}

describe('a boot that finds a restore interrupted mid-swap', () => {
  it("answers from the seller's catalog, not from half of each snapshot", async () => {
    const cookie = await login('admin', 'admin');

    // The Color and the Product the seller wrote after taking the archive: they exist only in the
    // catalog the kill interrupted, so finding them means the live rows were never replaced.
    const colors = await api('/colors', { cookie });
    expect(colors.status).toBe(200);
    expect((colors.body as Array<{ name: string }>).map((color) => color.name)).toContain(
      'Written After Backup'
    );
    const catalog = await products(cookie);
    expect(catalog.map((product) => product.name).sort()).toEqual(['Downpipes', 'Fascia']);

    // One snapshot, rows and photos alike: every photo a row names is a file this boot can serve.
    for (const product of catalog) {
      expect(product.image_path, `${product.name} has a photo`).toBeTruthy();
      const served = await apiBuffer(`/images/${product.image_path}`, cookie);
      expect(served.status, `the photo of ${product.name}`).toBe(200);
    }
    // The seller's own photo folder came back whole — the archive's copy of it was the half the
    // kill left live, and it is gone rather than kept beside the other.
    expect(storedPhotos(dataDir)).toHaveLength(2);
  });

  it('leaves nothing of the interrupted restore behind, and a second boot finds nothing', () => {
    expect(leftovers(dataDir)).toEqual([]);

    // A boot that has nothing to settle says so by doing nothing: no file moves, no leftovers, and
    // no second settlement of a catalog that has already been put back.
    const again = settleInterruptedRestore();
    expect(again.outcome).toBe('none');
    expect(again.missingPhotos).toEqual([]);
    expect(leftovers(dataDir)).toEqual([]);
  });

  it('clears what a restore that had landed left behind, and moves nothing live', async () => {
    const cookie = await login('admin', 'admin');
    const live = storedPhotos(dataDir);

    // What a restore that landed leaves if the process died while clearing away: both halves are
    // the archive's and the marker is already down, so the copies set aside are spent. They are put
    // there by hand because what they hold is the point — a settle removes them without restoring
    // them, which is the reading a settle with no marker has to make.
    fs.mkdirSync(RESTORE_FILES.setAsidePhotos);
    fs.writeFileSync(path.join(RESTORE_FILES.setAsidePhotos, 'spent.png'), 'a spent photo');
    fs.writeFileSync(RESTORE_FILES.setAsideDatabase, 'a spent database');
    fs.writeFileSync(RESTORE_FILES.stagedDatabase, 'a spent archive');

    const settlement = settleInterruptedRestore();

    expect(settlement.outcome).toBe('cleared');
    expect(settlement.missingPhotos).toEqual([]);
    expect(leftovers(dataDir)).toEqual([]);
    expect(storedPhotos(dataDir)).toEqual(live);
    for (const product of await products(cookie)) {
      const served = await apiBuffer(`/images/${product.image_path}`, cookie);
      expect(served.status, `the photo of ${product.name}`).toBe(200);
    }
  });

  it('reports a row whose photo the settled catalog cannot show', async () => {
    const cookie = await login('admin', 'admin');
    const catalog = await products(cookie);
    const product = catalog.find((row) => row.name === 'Downpipes')!;
    expect(product.image_path).toBeTruthy();
    const photo = path.join(dataDir, 'images', product.image_path!);
    const bytes = fs.readFileSync(photo);

    // A photo taken away behind the catalog's back — the state a kill can leave a row in — and a
    // settle that makes the catalog whole again. The boot has one snapshot to answer from, and
    // names the row it cannot show rather than leaving the screen to ask for the file and be told
    // 404 with nothing said about it.
    fs.rmSync(photo);
    fs.writeFileSync(RESTORE_FILES.stagedDatabase, 'a spent archive');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const settlement = settleInterruptedRestore();
      expect(settlement.outcome).toBe('cleared');
      expect(settlement.missingPhotos).toEqual([
        { table: 'metal_products', id: product.id, photo: product.image_path },
      ]);
      expect(String(warn.mock.calls[0]?.[0])).toContain(`metal_products #${product.id}`);
      expect(String(warn.mock.calls[0]?.[0])).toContain(product.image_path);
      const served = await apiBuffer(`/images/${product.image_path}`, cookie);
      expect(served.status).toBe(404);
    } finally {
      warn.mockRestore();
      fs.writeFileSync(photo, bytes);
    }
  });
});
