import { expect, test, vi } from 'vitest';
import { buildPrompt } from '../src/utils/promptBuilder';

test('a campaign without the bundled chronicle does not fetch or use static campaign lore', async () => {
  const fetch = vi.fn(() => { throw new Error('Unexpected static lore request'); });
  vi.stubGlobal('fetch', fetch);
  try {
    const prompt = await buildPrompt('I listen at the door.', 'Earlier, we found a key.', 'Bundled scene fixture.', 3, {
      includeBundledChronicle: false,
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(prompt).toContain('I listen at the door.');
    expect(prompt).toContain('Earlier, we found a key.');
    expect(prompt).not.toContain('Bundled scene fixture.');
  } finally {
    vi.unstubAllGlobals();
  }
});
