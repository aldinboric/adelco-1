import { useEffect, useRef } from 'react';

// The dialogs currently on screen, oldest first. A window opened over another one must be the
// only one Escape closes, so the key is answered by the last token alone.
const openDialogs: symbol[] = [];

/**
 * Closes a dialog when the user presses Escape, for as long as it is open. Every modal in the
 * app asks this one hook, so no window can answer the key while the next one ignores it.
 *
 * Only the topmost dialog responds: a confirmation raised over an editor closes by itself and
 * leaves the editor standing behind it. The listener is bound once per opening rather than per
 * render, so a window whose parent hands it a fresh `onClose` cannot climb over the one above.
 */
export function useEscapeToClose(isOpen: boolean, onClose: () => void): void {
  // The handler a render supplies is read at keypress time, so a stale closure is never the one
  // that closes the window.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const token = Symbol('dialog');
    openDialogs.push(token);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (openDialogs[openDialogs.length - 1] !== token) return;
      onCloseRef.current();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const index = openDialogs.indexOf(token);
      if (index >= 0) openDialogs.splice(index, 1);
    };
  }, [isOpen]);
}
