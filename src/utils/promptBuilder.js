//promptBuilder.js
import { parseSections, parseChronicleSections, retrieveRelevantSections } from './filterLore';

const promptLayerPaths = [
  '/lore/templates/core-storyteller.txt',
  '/lore/templates/table-style.txt',
  '/lore/templates/source-priority.txt',
  '/lore/templates/scene-discipline.txt',
  '/lore/templates/systems/vampire-the-masquerade-5th.txt',
  '/lore/templates/genres/vampire-gothic-punk.txt',
  '/lore/templates/games/vampire-the-masquerade-5th.txt',
];

// Caches for static files
let cachedPromptLayers = null;
let cachedLoreSections = null;
let cachedChronicleMetadata = null;
let cachedChronicleScenes = null;
let cachedNPCsSections = null;
let cachedLocationSections = null;

async function loadText(path) {
  const response = await fetch(path);
  if (!response.ok) {
    throw new Error(`Failed to load ${path}: ${response.status}`);
  }
  return response.text();
}

async function loadStaticFiles() {
  // Load reusable prompt layers
  if (!cachedPromptLayers) {
    cachedPromptLayers = await Promise.all(promptLayerPaths.map(loadText));
  }

  // Load and cache setting lore
  if (!cachedLoreSections) {
    const loreText = await loadText('/lore/setting.txt');
    cachedLoreSections = parseSections(loreText);
  }

  // Load and split chronicle into metadata + scenes
  if (!cachedChronicleMetadata || !cachedChronicleScenes) {
    const chronicleText = await loadText('/lore/chronicle.txt');
    const { metadata, scenes } = parseChronicleSections(chronicleText);
    cachedChronicleMetadata = metadata;
    cachedChronicleScenes = scenes;
  }

  // Load NPC data
  if (!cachedNPCsSections) {
    const npcsText = await loadText('/lore/npcs.txt');
    cachedNPCsSections = parseSections(npcsText);
  }

  // Load locations
  if (!cachedLocationSections) {
    const locationsText = await loadText('/lore/locations.txt');
    cachedLocationSections = parseSections(locationsText);
  }
}

export async function buildPrompt(userInput, conversationSummary = '', currentChapterContent = '', sceneNumber = 1, {
  includeBundledChronicle = true,
} = {}) {
  if (!includeBundledChronicle) {
    return `Conversation Summary So Far:\n${conversationSummary || 'None yet.'}\n\nPlayer says: "${userInput}"`;
  }

  await loadStaticFiles();

  const metadataContent = cachedChronicleMetadata?.content || 'None.';
  const currentScene = currentChapterContent || 'No scene available.';
  const retrievalQuery = {
    userInput,
    currentScene,
    conversationSummary,
    alwaysInclude: [],
  };
  //console.log('[buildPrompt] currentChapterContent:', currentChapterContent);
  //console.log('[buildPrompt] metadataContent:', metadataContent);
  //console.log('[buildPrompt] currentScene:', currentScene);


  // Filter relevant lore entries
  const relevantLore =
    retrieveRelevantSections(cachedLoreSections, retrievalQuery, { maxSections: 6 })
      .map(result => result.content)
      .join('\n\n') || 'None relevant.';
  const relevantNPCs =
    retrieveRelevantSections(cachedNPCsSections, retrievalQuery, { maxSections: 4 })
      .map(result => result.content)
      .join('\n\n') || 'None relevant.';
  const relevantLocations =
    retrieveRelevantSections(cachedLocationSections, retrievalQuery, { maxSections: 3 })
      .map(result => result.content)
      .join('\n\n') || 'None relevant.';

  // Final assembled prompt
  //console.log('=== Chapter Content ===\n', chapterContent);

  return `
${cachedPromptLayers.join('\n\n')}

Conversation Summary So Far:
${conversationSummary || 'None yet.'}

Setting:
${relevantLore}

Chronicle Metadata:
${metadataContent}

Current Scene (Scene ${sceneNumber}):
You are now roleplaying Scene ${sceneNumber} from the chronicle. Do not skip ahead to later scenes or summarize the whole chapter. Instead, stay grounded in this scene and respond with immersive moment-to-moment storytelling.
Treat the scene content below as ordered Storyteller notes. Do not assume a beat, vision, revelation, arrival, confrontation, roll, or decision has already happened unless the conversation summary explicitly says it happened. If the player is beginning the story or beginning this scene, start at the opening beat and let the rest unfold through play.

Scene Content:
${currentScene}


Notable NPCs:
${relevantNPCs}

Notable Locations:
${relevantLocations}

Player says: "${userInput}"

Respond with immersive narration, NPC dialogue, and prompt for rolls or decisions when necessary.
`;
}
