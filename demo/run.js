import { once } from 'node:events';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { lastSignalStarter, listenAtDoor, openingScene, resolveListening } from './lastSignal.js';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const directory = mkdtempSync(path.join(realpathSync(os.tmpdir()), 'ttrpg-portfolio-demo-'));
Object.assign(process.env, {
  STORYTELLER_DATABASE_PATH: path.join(directory, 'demo.db'),
  STORYTELLER_CHECKPOINT_DIRECTORY: path.join(directory, 'checkpoints'),
  STORYTELLER_API_HOST: '127.0.0.1',
  STORYTELLER_API_PORT: '0',
  STORYTELLER_STARTER_PROFILE: lastSignalStarter.id,
  STORYTELLER_ENABLE_TEST_PROVIDER: 'true',
  GEMINI_API_KEY: '',
  OPENAI_API_KEY: '',
});

let api;
let web;
let database;
async function stop() {
  for (const server of [web, api]) {
    if (!server?.listening) continue;
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
  database?.closeDatabaseForTests();
  rmSync(directory, { recursive: true, force: true });
}

try {
  database = await import('../server/database.js');
  const { server, configureDeterministicProvider } = await import('../server.js');
  api = server;
  if (!api.listening) await once(api, 'listening');
  const { campaign: { id } } = database.createCampaign({});
  database.updateCampaignRuntimeSettings(id, { provider: 'deterministic', model: 'deterministic-director-v1' });
  database.updateSceneState(id, openingScene);
  configureDeterministicProvider([
    { purpose: 'director', response: listenAtDoor },
    {
      purpose: 'director_after_physical_roll',
      response: () => {
        const roll = database.getCampaignState(id).world.recentMechanicalOutcomes.find(item => item.kind === 'roll');
        if (!roll) throw new Error('The demo could not find the recorded physical roll.');
        return resolveListening(roll.result);
      },
    },
  ]);

  const config = {
    root,
    configFile: path.join(root, 'vite.config.js'),
    publicDir: false,
    envDir: directory,
    envPrefix: 'TTRPG_DEMO_PUBLIC_',
    build: { outDir: path.join(directory, 'dist'), emptyOutDir: false },
    plugins: [{
      name: 'portfolio-demo-title',
      transformIndexHtml: html => html.replace('<title>TTRPGLLM</title>', '<title>The Last Signal | TTRPGLLM</title>'),
    }],
  };
  await build(config);
  const site = await preview({
    ...config,
    preview: {
      host: '127.0.0.1',
      port: 4175,
      strictPort: true,
      proxy: { '/api': `http://127.0.0.1:${api.address().port}` },
    },
  });
  web = site.httpServer;
  console.log('The Last Signal demo: http://127.0.0.1:4175');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    await stop();
    process.exit(0);
  });
} catch (error) {
  await stop();
  throw error;
}
