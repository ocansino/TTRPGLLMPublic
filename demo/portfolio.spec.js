import { expect, test } from '@playwright/test';

test('the public demo takes a physical roll and saves its consequence', async ({ page, request }) => {
  const bundledLore = await request.get('/lore/chronicle.txt');
  expect(bundledLore.headers()['content-type']).not.toMatch(/text\/plain/);
  const response = await request.get('/api/campaigns/active');
  const initial = await response.json();
  expect(initial.campaign.name).toBe('The Last Signal');
  expect(initial.loreSources.every(source => source.kind !== 'campaign')).toBe(true);
  expect(initial.world.actors.map(actor => actor.name)).toEqual(['Iris Vale']);

  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Primary workspaces', exact: true });
  await nav.getByRole('button', { name: 'Play', exact: true }).click();
  const transcript = page.getByRole('log');
  await expect(transcript).toContainText('Halcyon Station broadcasts your name');
  await page.getByLabel('Type your message').fill('I listen at the service door.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(transcript).toContainText('Wits + Awareness');
  await page.getByLabel('Regular dice (4)', { exact: true }).fill('8, 7, 4, 2');
  await page.getByLabel(/Hunger dice \(1\)/i).fill('5');
  await page.getByRole('button', { name: 'Submit physical roll', exact: true }).click();
  await expect(transcript).toContainText('Someone is operating the booth.');

  await page.reload();
  await expect(transcript).toContainText('Someone is operating the booth.');
  await nav.getByRole('button', { name: 'Chronicle', exact: true }).click();
  await page.getByRole('button', { name: 'Load session', exact: true }).click();
  const timeline = page.locator('.chronicle-event-list');
  await expect(timeline).toContainText('I listen at the service door.');
  await expect(timeline).toContainText('Iris identified the source of the station announcements.');

  const reloaded = await (await request.get('/api/campaigns/active')).json();
  expect(reloaded.world.pendingRoll).toBeNull();
  expect(reloaded.world.facts.some(fact => fact.predicate === 'announcement_source')).toBe(true);
});
