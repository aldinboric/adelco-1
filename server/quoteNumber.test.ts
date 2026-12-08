// The quote prefix is cleaned in one place — the module that builds the number — so the settings
// screen and a restored backup cannot disagree about how many characters a number carries.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A throwaway data directory: the database module reads it on first import.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adelco-quote-number-'));
process.env.ADELCO_DATA_DIR = dataDir;

const { cleanQuotePrefix, closeDb, getDb, getNextQuoteNumber, setSetting } = await import(
  './db.ts'
);

beforeAll(() => {
  getDb();
});

afterAll(() => {
  closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('cleanQuotePrefix', () => {
  it('keeps only the characters a Quote Number may hold, in upper case', () => {
    expect(cleanQuotePrefix('  ab-cd/ef gh ij  ')).toBe('AB-CDEFG');
  });

  it('keeps eight characters and no more, however long the stored value is', () => {
    expect(cleanQuotePrefix('ABCDEFGHIJKL')).toBe('ABCDEFGH');
  });

  it('answers nothing for a prefix that has nothing left', () => {
    expect(cleanQuotePrefix('   ')).toBe('');
    expect(cleanQuotePrefix('///')).toBe('');
  });
});

describe('getNextQuoteNumber', () => {
  it('builds the number from the eight characters a stored prefix yields', () => {
    // A prefix written before the length was capped: the number must still be one the app would
    // write today, not twelve characters of somebody else's prefix.
    setSetting('quote_prefix', 'ABCDEFGHIJKL');
    expect(getNextQuoteNumber(getDb(), '2026-05-01')).toBe('2026-ABCDEFGH-0001');
  });
});
