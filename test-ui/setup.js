import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.body.style.overflow = '';
});
