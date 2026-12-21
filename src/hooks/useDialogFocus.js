import { useEffect, useRef } from 'react';

const dialogStack = [];
let bodyOverflowBeforeDialogs = '';

const focusableSelector = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export default function useDialogFocus(open, onClose, dialogRef) {
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    const previousFocus = document.activeElement;
    const stackEntry = { dialog };
    if (!dialogStack.length) bodyOverflowBeforeDialogs = document.body.style.overflow;
    dialogStack.push(stackEntry);
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => {
      const firstFocusable = dialog.querySelector(focusableSelector);
      (firstFocusable || dialog).focus({ preventScroll: true });
    });

    const handleKeyDown = event => {
      if (dialogStack.at(-1) !== stackEntry) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current?.();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialog.querySelectorAll(focusableSelector))
        .filter(element => !element.hasAttribute('hidden') && element.getAttribute('aria-hidden') !== 'true');
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      const stackIndex = dialogStack.indexOf(stackEntry);
      if (stackIndex >= 0) dialogStack.splice(stackIndex, 1);
      if (!dialogStack.length) document.body.style.overflow = bodyOverflowBeforeDialogs;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open, dialogRef]);
}
