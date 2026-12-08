import { describe, expect, it } from 'vitest';
import { validatePasswordStrength } from './password.ts';

describe('validatePasswordStrength', () => {
  it('accepts a password that clears every rule, and hands it back unchanged', () => {
    expect(validatePasswordStrength('Fascia-Aluminum-2026')).toEqual({
      ok: true,
      password: 'Fascia-Aluminum-2026',
    });
  });

  it('refuses anything that is not a string', () => {
    expect(validatePasswordStrength(undefined)).toEqual({
      ok: false,
      error: 'Password is required.',
    });
  });

  it('refuses fewer than eight characters, in the sentence the screens show', () => {
    expect(validatePasswordStrength('seven77')).toEqual({
      ok: false,
      error: 'Password must be at least 8 characters long.',
    });
  });

  it('refuses more than one hundred and twenty-eight', () => {
    expect(validatePasswordStrength('a'.repeat(129))).toEqual({
      ok: false,
      error: 'Password must be 128 characters or fewer.',
    });
    expect(validatePasswordStrength('a'.repeat(128)).ok).toBe(true);
  });

  it('refuses whitespace dressed as a password', () => {
    expect(validatePasswordStrength('          ')).toEqual({
      ok: false,
      error: 'Password cannot be whitespace only.',
    });
  });

  it('refuses a common password, whatever its capitals', () => {
    expect(validatePasswordStrength('password')).toEqual({
      ok: false,
      error: 'This password is too common. Please choose a stronger, unique password.',
    });
    expect(validatePasswordStrength('PassWord').ok).toBe(false);
  });
});
