// The quote code is built in one place — the module that writes the number — so the code an
// issued quote carries is always one the app would write today.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A throwaway data directory: the database module reads it on first import.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-quote-number-'));
process.env.ADELCO_DATA_DIR = dataDir;

const { closeDb, generateQuoteCode, getDb } = await import('./db.ts');

beforeAll(() => {
  getDb();
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('generateQuoteCode', () => {
  it('builds a five-character code from the unambiguous alphabet', () => {
    const code = generateQuoteCode(getDb());
    expect(code).toHaveLength(5);
    expect(code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{5}$/);
  });

  it('never holds the characters that read alike', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateQuoteCode(getDb());
      expect(code).not.toMatch(/[01IO]/);
    }
  });

  it('never repeats a code already issued', () => {
    const db = getDb();
    const first = generateQuoteCode(db);
    db.prepare(
      'INSERT INTO issued_quotes (quote_number, quote_date, customer_name, total_cents, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(first, '2026-01-01', 'A Customer', 0, '2026-01-01T00:00:00.000Z');

    // A second code must differ from the one just written.
    const second = generateQuoteCode(db);
    expect(second).not.toBe(first);
  });

  it('produces distinct codes across many draws', () => {
    const db = getDb();
    const codes = new Set<string>();
    for (let i = 0; i < 200; i++) {
      codes.add(generateQuoteCode(db));
    }
    // 200 draws from 33.5M combinations: a collision is vanishingly unlikely.
    expect(codes.size).toBe(200);
  });
});
