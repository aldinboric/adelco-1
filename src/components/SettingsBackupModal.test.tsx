/**
 * @vitest-environment jsdom
 *
 * The archive carries the users table, so only the administrator is offered download and restore.
 * A user granted the settings module gets the workstation settings and nothing that rewrites the
 * database the accounts live in.
 */

import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsBackupModal } from './SettingsBackupModal';

vi.mock('../utils/api', () => ({
  apiFetch: vi.fn(
    async () =>
      new Response(JSON.stringify({ component_nesting_allowed: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
  ),
  downloadProtectedFile: vi.fn(),
}));

afterEach(cleanup);

function renderModal(canManageBackups: boolean) {
  render(
    <SettingsBackupModal
      open
      canManageBackups={canManageBackups}
      onClose={() => {}}
      onRestored={async () => {}}
      onNotify={() => {}}
    />
  );
}

describe('SettingsBackupModal', () => {
  it('offers the archive to the administrator', () => {
    renderModal(true);

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Backup, Restore & Settings');
    expect(screen.getByRole('button', { name: /Save Backup/ })).toBeInTheDocument();
    expect(screen.getByText('Restore Backup (.zip)')).toBeInTheDocument();
  });

  it('leaves the archive out for a user who only holds the settings module', () => {
    renderModal(false);

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Workstation Settings');
    expect(screen.queryByRole('button', { name: /Save Backup/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Restore Backup (.zip)')).not.toBeInTheDocument();
    expect(screen.getByText('Component Nesting')).toBeInTheDocument();
  });

  it('uses the shared modal chrome without changing the accessible name', () => {
    renderModal(true);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Backup, Restore & Settings');
    expect(dialog.querySelector('.ui-modal-center')).not.toBeNull();
    expect(dialog.querySelector('.ui-modal-header')).not.toBeNull();
    expect(screen.getByText('Backup, Restore & Settings')).toHaveClass('ui-modal-title');
  });
});
