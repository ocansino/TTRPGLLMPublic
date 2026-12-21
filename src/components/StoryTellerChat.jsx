// StoryTellerChat
import { useState, useEffect, useRef, useCallback } from 'react';
import { buildPrompt } from '../utils/promptBuilder';
import { splitScenes } from '../utils/filterLore'; // wherever you put it
import {
  acknowledgeAttentionItem,
  advanceWorld,
  archiveCampaign,
  applyCharacterDamage,
  applyOffscreenUpdate,
  createCampaign,
  createBeastTrigger,
  createConflict,
  createCharacterEffect,
  createCharacterProgressionRecord,
  createKnownFact,
  createCampaignSession,
  createManualRollRequest,
  createManualRouseCheckRequest,
  createMendAggravatedHealthRequest,
  createMendSuperficialHealthRequest,
  createSheetActivationRequest,
  cancelCampaignTurn,
  exportCampaign,
  generateAfterActionReport,
  generatePreviouslyOn,
  generateSessionPrep,
  getActiveCampaign,
  getCampaigns,
  getGameSystems,
  getProviderCatalog,
  getCampaignTurnStatus,
  getSessionJournal,
  importCampaign,
  importCharacterSheet,
  updateJournalEntryCuration,
  openCampaign,
  updateCampaignGameSystem,
  updateActorIntentProfile,
  updateRelationshipMemory,
  updateCharacterSheetState,
  startCampaignTurn,
  previewLoreSourceRefresh,
  proposeOffscreenUpdate,
  recordManualRoll,
  resolveCharacterEffect,
  resolveBeastTrigger,
  requestConflictOpposedCheck,
  resolveConflictDamage,
  advanceConflictTurn,
  endConflict,
  recoverCharacterWillpower,
  resolvePendingTurnReview,
  refreshLoreSourceFromFile,
  updateCampaignReviewSettings,
  updateCampaignRuntimeSettings,
  updatePlayerState,
  updateSceneState,
  updateKnownFact,
  upsertCampaignNote,
  upsertChroniclePlanningItem,
  upsertAgenda,
} from '../utils/storytellerApi';
import AppShell from './AppShell';
import CampaignHeader from './CampaignHeader';
import ChronicleSelector from './ChronicleSelector';
import ResourceToast from './ResourceToast';
import SceneNavigation from './SceneNavigation';
import StoryComposer from './StoryComposer';
import StoryStage from './StoryStage';
import WorkspaceNav from './WorkspaceNav';
import { WorkspaceGate, WorkspaceHeader } from './WorkspaceView';
import { PendingBeastTriggerEvent, PendingRollEvent, PendingTurnReviewEvent, SceneTransitionEvent, StateChangeToast } from './play/PlayEvents';
import { PlayContextRail, PlayWorkspace } from './play/PlayWorkspace';
import ConflictPanel from './play/ConflictPanel';
import {
  CharacterQuickView,
  CharacterWorkspace,
  PowerDetailDialog,
} from './character/CharacterWorkspace';
import ChronicleWorkspace from './chronicle/ChronicleWorkspace';
import AttentionInbox from './director/AttentionInbox';
import DirectorCommandBar from './director/DirectorCommandBar';
import FactContradictionPanel from './director/FactContradictionPanel';
import FactHistoryPanel from './director/FactHistoryPanel';
import LoreFreshnessPanel from './director/LoreFreshnessPanel';
import RecoveryPanel from './settings/RecoveryPanel';
import CampaignLibrary from './settings/CampaignLibrary';
import WorldWorkspace from './world/WorldWorkspace';
import { CampaignLoadError, LoadingState } from './ui/primitives';
import { compactParticipants, formatCampaignTime } from '../utils/playPresentation';
import useDialogFocus from '../hooks/useDialogFocus';

const workspaceIds = new Set(['home', 'play', 'characters', 'world', 'chronicle', 'director', 'settings']);
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const requestErrorDetails = (error) => {
  if (!error) return null;
  if (typeof error === 'string') return { message: error, category: null, retryable: false };
  return {
    message: error.message || 'The request could not be completed.',
    category: error.category || error.response?.category || null,
    retryable: error.retryable === true || error.response?.retryable === true,
    requestId: error.response?.requestId || null,
  };
};

function RequestErrorNotice({ error }) {
  const details = requestErrorDetails(error);
  if (!details) return null;
  const titles = {
    provider: 'Storyteller provider problem',
    validation: 'Check this request',
    database: 'Campaign database problem',
    server: 'Application problem',
  };
  return (
    <div className="mb-4 rounded-xl border border-red-900/70 bg-red-950/50 p-3 text-red-100" role="alert">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-red-300">{titles[details.category] || 'Unable to complete request'}</p>
      <p className="mt-1 text-sm">{details.message}</p>
      {details.retryable && <p className="mt-1 text-xs text-red-200/75">Your saved campaign is intact. You can safely try this operation again.</p>}
      {details.requestId && <p className="mt-1 font-mono text-[10px] text-red-300/60">Request {details.requestId}</p>}
    </div>
  );
}

function RuntimeCostNotice({ summary }) {
  if (!summary?.turnWarning && !summary?.sessionWarning) return null;
  const format = value => `$${Number(value || 0).toFixed(4)}`;
  return (
    <div className="mb-4 rounded-xl border border-amber-700/70 bg-amber-950/45 p-3 text-amber-100" role="status">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">Cost warning</p>
      {summary.turnWarning && <p className="mt-1 text-sm">The latest turn is estimated at {format(summary.latestTurnEstimatedCostUsd)}, above your {format(summary.turnThresholdUsd)} warning.</p>}
      {summary.sessionWarning && <p className="mt-1 text-sm">This session is estimated at {format(summary.sessionEstimatedCostUsd)}, above your {format(summary.sessionThresholdUsd)} warning.</p>}
      <p className="mt-1 text-xs text-amber-200/70">This is an advisory estimate; the provider invoice remains authoritative.</p>
    </div>
  );
}

const initialWorkspace = () => {
  const savedWorkspace = localStorage.getItem('ttrpg_workspace');
  return workspaceIds.has(savedWorkspace) ? savedWorkspace : 'home';
};

const sceneStateToDraft = (sceneState) => ({
  location: sceneState?.location || '',
  summary: sceneState?.summary || '',
  zonesJson: JSON.stringify(sceneState?.zones || [], null, 2),
  routesJson: JSON.stringify(sceneState?.routes || [], null, 2),
  participantsJson: JSON.stringify(sceneState?.participants || [], null, 2),
  recentBeatsText: (sceneState?.recentBeats || []).join('\n'),
  visibleThreatsText: (sceneState?.visibleThreats || []).join('\n'),
  openQuestionsText: (sceneState?.openQuestions || []).join('\n'),
  gmNotesText: (sceneState?.gmNotes || []).join('\n'),
});

const emptyAgendaDraft = {
  id: '',
  name: '',
  goal: '',
  currentStep: '',
  pressure: 0,
  status: 'active',
  visibility: 'gm',
  consequencesJson: JSON.stringify({
    active: 'This agenda is exerting pressure on the scene.',
    imminent: 'This agenda is close to forcing a visible consequence.',
    triggered: 'This agenda forces a consequence into the fiction.',
  }, null, 2),
};

const agendaToDraft = (agenda) => ({
  ...agenda,
  consequencesJson: JSON.stringify(agenda?.consequences || {}, null, 2),
});

const emptyKnowledgeDraft = {
  subject: '',
  predicate: '',
  content: '',
  knownByText: '',
  confidence: 'known',
  visibility: 'gm',
  knowledgeVisibility: 'gm',
  effectiveFrom: '',
  effectiveUntil: '',
  staleAt: '',
  staleReason: '',
};

const emptyIntentProfileDraft = {
  motivation: '',
  currentPlan: '',
  disposition: 'unknown',
  priority: 'medium',
  visibility: 'gm',
  goalsText: '',
  fearsText: '',
  leverageText: '',
  loyaltiesText: '',
  resourcesText: '',
  boundariesText: '',
  nextMovesText: '',
  secretsText: '',
  notes: '',
};

const intentProfileToDraft = (profile = {}) => ({
  motivation: profile.motivation || '',
  currentPlan: profile.currentPlan || '',
  disposition: profile.disposition || 'unknown',
  priority: profile.priority || 'medium',
  visibility: profile.visibility || 'gm',
  goalsText: (profile.goals || []).join('\n'),
  fearsText: (profile.fears || []).join('\n'),
  leverageText: (profile.leverage || []).join('\n'),
  loyaltiesText: (profile.loyalties || []).join('\n'),
  resourcesText: (profile.resources || []).join('\n'),
  boundariesText: (profile.boundaries || []).join('\n'),
  nextMovesText: (profile.nextMoves || []).join('\n'),
  secretsText: (profile.secrets || []).join('\n'),
  notes: profile.notes || '',
});

const emptyRelationshipMemoryDraft = {
  source: '',
  target: '',
  currentFeeling: '',
  reason: '',
  scoresJson: '{}',
  debtsText: '',
  promisesText: '',
  leverageText: '',
  boundariesText: '',
  sharedHistoryText: '',
  notes: '',
  visibility: 'gm',
};

const relationshipMemoryToDraft = (memory = {}) => ({
  source: memory.source || '',
  target: memory.target || '',
  currentFeeling: memory.currentFeeling || '',
  reason: memory.reason || '',
  scoresJson: JSON.stringify(memory.scores || {}, null, 2),
  debtsText: (memory.debts || []).join('\n'),
  promisesText: (memory.promises || []).join('\n'),
  leverageText: (memory.leverage || []).join('\n'),
  boundariesText: (memory.boundaries || []).join('\n'),
  sharedHistoryText: (memory.sharedHistory || []).join('\n'),
  notes: memory.notes || '',
  visibility: memory.visibility || 'gm',
});

const planningKindOptions = [
  'arc',
  'scene',
  'mystery',
  'clue',
  'secret',
  'faction_plan',
  'location_complication',
  'relationship_hook',
  'session_seed',
  'other',
];

const planningStatusOptions = ['planned', 'active', 'used', 'skipped', 'improvised', 'resolved', 'archived'];
const planningImportanceOptions = ['core', 'flexible', 'background'];
const planningRequirednessOptions = ['required', 'optional', 'floating'];
const campaignNoteCategoryOptions = ['general', 'session', 'hook', 'reminder', 'npc', 'location', 'faction', 'mystery', 'downtime'];

const emptyPlanningDraft = {
  id: '',
  parentId: '',
  kind: 'scene',
  title: '',
  summary: '',
  details: '',
  status: 'planned',
  importance: 'flexible',
  visibility: 'gm',
  requiredness: 'optional',
  tone: '',
  dramaticQuestion: '',
  tagsText: '',
  linkedEntitiesText: '',
  secretsText: '',
  cluesText: '',
  hooksText: '',
  notes: '',
};

const planningItemToDraft = (item = {}) => ({
  id: item.id || '',
  parentId: item.parentId || '',
  kind: item.kind || 'scene',
  title: item.title || '',
  summary: item.summary || '',
  details: item.details || '',
  status: item.status || 'planned',
  importance: item.importance || 'flexible',
  visibility: item.visibility || 'gm',
  requiredness: item.requiredness || 'optional',
  tone: item.tone || '',
  dramaticQuestion: item.dramaticQuestion || '',
  tagsText: (item.tags || []).join('\n'),
  linkedEntitiesText: (item.linkedEntities || []).join('\n'),
  secretsText: (item.secrets || []).join('\n'),
  cluesText: (item.clues || []).join('\n'),
  hooksText: (item.hooks || []).join('\n'),
  notes: item.notes || '',
});

const emptyCampaignNoteDraft = {
  id: '',
  title: '',
  body: '',
  category: 'general',
  visibility: 'gm',
  status: 'active',
  pinned: false,
  relatedEntitiesText: '',
};

const emptyProgressionDraft = {
  actorId: '',
  kind: 'award',
  amount: '1',
  reason: '',
  traitCategory: '',
  traitName: '',
  fromValue: '',
  toValue: '',
  notes: '',
};

const campaignNoteToDraft = (note = {}) => ({
  id: note.id || '',
  title: note.title || '',
  body: note.body || '',
  category: note.category || 'general',
  visibility: note.visibility || 'gm',
  status: note.status || 'active',
  pinned: Boolean(note.pinned),
  relatedEntitiesText: (note.relatedEntities || []).join('\n'),
});

const multilineList = (value = '') => String(value || '')
  .split(/\n|,/)
  .map(item => item.trim())
  .filter(Boolean);

const dateTimeInputValue = (value = '') => String(value || '').slice(0, 16);

const factsToDrafts = (facts = [], knowledge = []) => facts.map(fact => {
  const links = knowledge.filter(item => item.factId === fact.id);
  return {
    id: fact.id,
    subject: fact.subject || '',
    predicate: fact.predicate || '',
    content: fact.content || '',
    knownByText: links.map(item => item.entity).join('\n'),
    confidence: links[0]?.confidence || 'known',
    visibility: fact.visibility || 'gm',
    knowledgeVisibility: links[0]?.visibility || 'gm',
    status: fact.status || 'current',
    effectiveFrom: dateTimeInputValue(fact.effectiveFrom),
    effectiveUntil: dateTimeInputValue(fact.effectiveUntil),
    staleAt: dateTimeInputValue(fact.staleAt),
    staleReason: fact.staleReason || '',
  };
});

const describeWorldUpdate = (update) => {
  if (!update?.type) return 'Unknown update';
  if (update.type === 'clock') return `${update.name}: ${update.delta > 0 ? '+' : ''}${update.delta}`;
  if (update.type === 'agenda') return `${update.name}: ${update.pressureDelta > 0 ? '+' : ''}${update.pressureDelta} pressure${update.currentStep ? ` — ${update.currentStep}` : ''}`;
  if (update.type === 'fact') return update.content || `${update.subject || 'Unknown'} ${update.predicate || 'fact'}`;
  if (update.type === 'event') return update.summary || 'World event';
  if (update.type === 'character_state') return `${update.actor || 'Character'} resources changed${update.reason ? `: ${update.reason}` : ''}`;
  if (update.type === 'moral_consequence') return `${update.actor || 'Character'} moral consequence${update.reason ? `: ${update.reason}` : ''}`;
  if (update.type === 'feeding') return `${update.actor || 'Character'} fed: Hunger -${update.hungerReduction}${update.vessel ? ` from ${update.vessel}` : ''}${update.masqueradeRisk ? ` · ${update.masqueradeRisk} Masquerade risk` : ''}`;
  if (update.type === 'scene_state') return `Scene state: ${update.location || update.summary || 'updated'}`;
  return update.type;
};

const validationHintForRejectedUpdate = (update = {}) => {
  const reason = update.reason || '';
  if (/Fact subject or content is invalid/i.test(reason)) {
    return 'Fact updates need a concrete subject plus a full content sentence. Use known entities when possible, and avoid vague subjects like "the situation" unless creating a specific entity.';
  }
  if (/not allowed/i.test(reason)) return 'This update type is not allowed for this operation.';
  if (/clock/i.test(reason)) return 'Clock updates must name an existing clock and use a small integer delta.';
  if (/agenda/i.test(reason)) return 'Agenda updates must name an existing agenda and use a small pressure delta.';
  if (/scene/i.test(reason)) return 'Scene-state updates need concrete location, participant, zone, route, or beat data.';
  return 'The validation layer blocked this update before it could touch campaign state.';
};

const awarenessLine = (participant) => [
  ['aware', participant.awareOf],
  ['watching', participant.watching],
  ['hidden from', participant.hiddenFrom],
  ['sees', participant.canSee],
  ['hears', participant.canHear],
]
  .filter(([, values]) => Array.isArray(values) && values.length)
  .map(([label, values]) => `${label}: ${values.join(', ')}`)
  .join(' · ');

const traitSummary = (traits = [], category) => traits
  .filter(trait => trait.category === category)
  .map(trait => `${trait.name} ${trait.value}`)
  .join(' · ');

const compactTraitList = (traits = []) => traits
  .filter(trait => trait?.name && Number.isInteger(trait.value))
  .map(trait => `${trait.name} ${trait.value}`)
  .join(' · ');

const compactPowerList = (powers = []) => powers
  .filter(power => power?.name)
  .map(power => `${power.name}${power.rouseChecks ? ` (${power.rouseChecks} Rouse)` : ''}`)
  .join(' · ');

const displayName = (value = '') => String(value)
  .split(/\s+/)
  .filter(Boolean)
  .map(part => part.charAt(0).toUpperCase() + part.slice(1))
  .join(' ');

const specialtiesForSkill = (specialties = [], skillName = '') => specialties
  .filter(item => item?.skill && item?.name && item.skill.toLowerCase() === skillName.toLowerCase());

const playerResourcesToDraft = (playerState) => ({
  hunger: playerState?.hunger ?? 1,
  superficialHealth: playerState?.superficialHealth ?? 0,
  aggravatedHealth: playerState?.aggravatedHealth ?? 0,
  superficialWillpower: playerState?.superficialWillpower ?? 0,
  aggravatedWillpower: playerState?.aggravatedWillpower ?? 0,
});

const actorSheetToDraft = (actor) => ({
  hunger: actor?.resources?.hunger ?? 1,
  superficialHealth: actor?.resources?.superficialHealth ?? 0,
  aggravatedHealth: actor?.resources?.aggravatedHealth ?? 0,
  superficialWillpower: actor?.resources?.superficialWillpower ?? 0,
  aggravatedWillpower: actor?.resources?.aggravatedWillpower ?? 0,
  humanity: actor?.sheetSummary?.editable?.humanity ?? actor?.sheetSummary?.identity?.humanity ?? 7,
  stains: actor?.sheetSummary?.editable?.stains ?? actor?.sheetSummary?.identity?.stains ?? 0,
  experience: actor?.sheetSummary?.editable?.experience ?? 0,
  ambition: actor?.sheetSummary?.editable?.ambition ?? actor?.sheetSummary?.identity?.ambition ?? '',
  desire: actor?.sheetSummary?.editable?.desire ?? actor?.sheetSummary?.identity?.desire ?? '',
  notes: actor?.sheetSummary?.editable?.notes ?? '',
  sessionNotes: actor?.sheetSummary?.editable?.sessionNotes ?? '',
});

const defaultRollBuilderDraft = {
  actorId: '',
  attribute: '',
  skill: '',
  specialtyName: '',
  specialtyApplies: false,
  modifier: 0,
  difficulty: '',
  label: '',
  ownership: 'player_physical',
};

const defaultManualRouseDraft = {
  actorId: '',
  label: 'Blush of Life',
  reason: 'Blush of Life requires a Rouse check.',
};

const v5AttributeDomains = {
  strength: 'physical',
  dexterity: 'physical',
  stamina: 'physical',
  charisma: 'social',
  manipulation: 'social',
  composure: 'social',
  intelligence: 'mental',
  wits: 'mental',
  resolve: 'mental',
};

const activePoolModifiers = (actor, attributeName) => {
  const domain = v5AttributeDomains[String(attributeName || '').toLowerCase()] || 'all';
  return (actor?.activeEffects || []).flatMap(effect => (
    (effect.modifiers || [])
      .filter(modifier => modifier.scope === 'all' || modifier.scope === domain)
      .map(modifier => ({ ...modifier, effectId: effect.id, effectName: effect.name }))
  ));
};

const hungerChangeText = (before, after) => (
  Number.isInteger(before) && Number.isInteger(after) ? `Hunger ${before} -> ${after}` : ''
);

const resourceNoticeFromEvent = (event, playerName) => {
  const payload = event?.payload || {};
  const actor = payload.actor || playerName || 'The player character';
  const beforeHunger = payload.before?.hunger;
  const afterHunger = payload.after?.hunger;
  const hungerText = hungerChangeText(beforeHunger, afterHunger);

  if (event?.type === 'feeding_resolved') {
    if (payload.actualReduction > 0) {
      return {
        id: event.id,
        tone: 'hunger',
        title: 'Hunger eased',
        body: `${actor} fed from ${payload.vessel || 'a vessel'}. The Beast quiets${hungerText ? ` (${hungerText})` : ''}.`,
      };
    }
    if (afterHunger === 1 && !payload.drainsVessel) {
      return {
        id: event.id,
        tone: 'hunger',
        title: 'Hunger sated',
        body: `${actor} fed from ${payload.vessel || 'a vessel'}. The blood helps, but Hunger cannot fall below 1 without draining.`,
      };
    }
    if (afterHunger === 0) {
      return {
        id: event.id,
        tone: 'hunger',
        title: 'The Beast sleeps',
        body: `${actor} fed deeply enough to still the Hunger${hungerText ? ` (${hungerText})` : ''}.`,
      };
    }
  }

  if (event?.type === 'rouse_check_resolved') {
    return {
      id: event.id,
      tone: payload.result?.success ? 'steady' : 'danger',
      title: payload.result?.success ? 'Hunger held' : 'Hunger rises',
      body: payload.result?.success
        ? `${actor}'s vitae answers without deepening the Hunger.`
        : `The Beast stirs${hungerText ? ` (${hungerText})` : ''}.`,
    };
  }

  if (event?.type === 'character_state_updated' && beforeHunger !== afterHunger) {
    return {
      id: event.id,
      tone: afterHunger > beforeHunger ? 'danger' : 'hunger',
      title: afterHunger > beforeHunger ? 'Hunger rises' : 'Hunger eases',
      body: `${actor}'s Hunger changes${hungerText ? ` (${hungerText})` : ''}.`,
    };
  }

  return null;
};

const resourceNoticesFromState = (state) => (state?.world?.events || [])
  .slice()
  .sort((a, b) => String(b.createdAt || b.occurredAt || '').localeCompare(String(a.createdAt || a.occurredAt || '')))
  .map(event => resourceNoticeFromEvent(event, state?.world?.actors?.find(actor => actor.type === 'player-character')?.name))
  .filter(Boolean);

const formatNumber = (value) => Number.isFinite(Number(value)) ? Number(value).toLocaleString() : '—';

const formatCost = (value) => (
  typeof value === 'number'
    ? `$${value < 0.01 ? value.toFixed(6) : value.toFixed(4)}`
    : '—'
);

const telemetryTokenText = (telemetry) => {
  const totals = telemetry?.totals || {};
  if (Number.isInteger(totals.totalTokens)) return `${formatNumber(totals.totalTokens)} exact tokens`;
  return `~${formatNumber(totals.totalTokensApprox || 0)} estimated tokens`;
};

const journalKindLabel = (kind = '') => String(kind || 'entry').replace(/_/g, ' ');

const journalKindClass = (kind = '') => {
  if (kind === 'feeding_resolved') return 'border-red-700/70 bg-red-950/40 text-red-100';
  if (kind === 'moral_consequence_recorded') return 'border-purple-700/70 bg-purple-950/40 text-purple-100';
  if (kind === 'roll' || kind === 'rouse_check' || kind === 'roll_resolved') return 'border-amber-700/70 bg-amber-950/30 text-amber-100';
  if (kind === 'agenda_updated' || kind === 'agenda_threshold') return 'border-pink-700/70 bg-pink-950/30 text-pink-100';
  if (kind === 'message') return 'border-zinc-700 bg-zinc-950/50 text-zinc-200';
  return 'border-zinc-800 bg-black/35 text-zinc-300';
};

const consequenceCategoryClass = (category = '') => {
  if (category === 'mechanic') return 'border-amber-700/70 bg-amber-950/30 text-amber-100';
  if (category === 'character') return 'border-red-700/70 bg-red-950/35 text-red-100';
  if (category === 'world-pressure') return 'border-pink-700/70 bg-pink-950/30 text-pink-100';
  if (category === 'knowledge') return 'border-blue-700/70 bg-blue-950/30 text-blue-100';
  if (category === 'gm-override') return 'border-purple-700/70 bg-purple-950/30 text-purple-100';
  if (category === 'player-action') return 'border-emerald-700/70 bg-emerald-950/30 text-emerald-100';
  return 'border-zinc-800 bg-black/35 text-zinc-300';
};

const textMentions = (needle = '', ...values) => {
  const query = String(needle || '').trim().toLowerCase();
  if (!query) return false;
  return values
    .flatMap(value => {
      if (value === null || value === undefined) return [];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return [String(value)];
      try {
        return [JSON.stringify(value)];
      } catch {
        return [];
      }
    })
    .join('\n')
    .toLowerCase()
    .includes(query);
};

const compactDateTime = (value) => {
  if (!value) return 'unknown time';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export default function StorytellerChat() {
  const [sceneIndex, setSceneIndex] = useState(1);
  const [chatLog, setChatLog] = useState([]);
  const [input, setInput] = useState('');
  const [conversationSummary, setConversationSummary] = useState('');
  const [provider, setProvider] = useState(() => localStorage.getItem('ttrpg_provider') || 'gemini');
  const [model, setModel] = useState(() => localStorage.getItem('ttrpg_model') || '');
  const [providerOptions, setProviderOptions] = useState([]);
  const [turnCostWarningUsd, setTurnCostWarningUsd] = useState('');
  const [sessionCostWarningUsd, setSessionCostWarningUsd] = useState('');
  const [runtimeSettingsSaving, setRuntimeSettingsSaving] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState(initialWorkspace);
  const [loading, setLoading] = useState(false);
  const [campaignLoading, setCampaignLoading] = useState(true);
  const [campaignError, setCampaignError] = useState('');
  const [campaignState, setCampaignState] = useState(null);
  const [campaignLibrary, setCampaignLibrary] = useState([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState('');
  const [gameSystems, setGameSystems] = useState([]);
  const [newCampaignGamePackageId, setNewCampaignGamePackageId] = useState('');
  const [currentScene, setCurrentScene] = useState(null);
  const [sheetMenuOpen, setSheetMenuOpen] = useState(false);
  const [sessionJournal, setSessionJournal] = useState(null);
  const [archiveJournal, setArchiveJournal] = useState(null);
  const [archiveSessionId, setArchiveSessionId] = useState('');
  const [archiveFilter, setArchiveFilter] = useState({ kind: '', query: '' });
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [journalLoading, setJournalLoading] = useState(false);
  const [journalCurationSaving, setJournalCurationSaving] = useState('');
  const [afterActionReport, setAfterActionReport] = useState(null);
  const [afterActionLoading, setAfterActionLoading] = useState(false);
  const [afterActionIncludeMechanics, setAfterActionIncludeMechanics] = useState(false);
  const [previouslyOnReport, setPreviouslyOnReport] = useState(null);
  const [previouslyOnLoading, setPreviouslyOnLoading] = useState(false);
  const [sessionPrepReport, setSessionPrepReport] = useState(null);
  const [sessionPrepLoading, setSessionPrepLoading] = useState(false);
  const [sessionPrepFocusText, setSessionPrepFocusText] = useState('');
  const [sessionPrepTone, setSessionPrepTone] = useState('');
  const [sessionPrepLength, setSessionPrepLength] = useState('standard');
  const [loreRefreshPreview, setLoreRefreshPreview] = useState(null);
  const [loreRefreshLoading, setLoreRefreshLoading] = useState(false);
  const [selectedSheetActorId, setSelectedSheetActorId] = useState('');
  const [sheetMenuTab, setSheetMenuTab] = useState('overview');
  const [selectedPowerDetail, setSelectedPowerDetail] = useState(null);
  const [characterSection, setCharacterSection] = useState('overview');
  const [characterQuickViewOpen, setCharacterQuickViewOpen] = useState(false);
  const [chronicleSection, setChronicleSection] = useState('timeline');
  const [directorGroup, setDirectorGroup] = useState('scene');
  const [sheetEditDraft, setSheetEditDraft] = useState(actorSheetToDraft(null));
  const chatEndRef = useRef(null);
  const importInputRef = useRef(null);
  const sheetImportInputRef = useRef(null);
  const sheetMenuDialogRef = useRef(null);
  const sheetPowerDialogRef = useRef(null);
  const activeTurnRequestRef = useRef(null);
  const latestResourceNoticeIdRef = useRef(null);
  const latestWorldUpdateActionIdRef = useRef(null);
  const campaignHasLoadedRef = useRef(false);
  useDialogFocus(sheetMenuOpen, () => {
    setSelectedPowerDetail(null);
    setSheetMenuOpen(false);
  }, sheetMenuDialogRef);
  useDialogFocus(sheetMenuOpen && Boolean(selectedPowerDetail), () => setSelectedPowerDetail(null), sheetPowerDialogRef);
  const [rollNormal, setRollNormal] = useState('');
  const [rollHunger, setRollHunger] = useState('');
  const [rollDifficulty, setRollDifficulty] = useState('');
  const [rollResult, setRollResult] = useState(null);
  const [sceneDraft, setSceneDraft] = useState(null);
  const [agendaDrafts, setAgendaDrafts] = useState([]);
  const [newAgendaDraft, setNewAgendaDraft] = useState(emptyAgendaDraft);
  const [knowledgeDraft, setKnowledgeDraft] = useState(emptyKnowledgeDraft);
  const [factDrafts, setFactDrafts] = useState([]);
  const [selectedIntentActorId, setSelectedIntentActorId] = useState('');
  const [intentProfileDraft, setIntentProfileDraft] = useState(emptyIntentProfileDraft);
  const [relationshipMemoryDraft, setRelationshipMemoryDraft] = useState(emptyRelationshipMemoryDraft);
  const [worldAdvanceMinutes, setWorldAdvanceMinutes] = useState('10');
  const [worldAdvanceReason, setWorldAdvanceReason] = useState('');
  const [offscreenMinutes, setOffscreenMinutes] = useState('4320');
  const [offscreenReason, setOffscreenReason] = useState('');
  const [offscreenFocusText, setOffscreenFocusText] = useState('');
  const [offscreenIntensity, setOffscreenIntensity] = useState('normal');
  const [offscreenProposal, setOffscreenProposal] = useState(null);
  const [selectedOffscreenUpdateIndexes, setSelectedOffscreenUpdateIndexes] = useState([]);
  const [offscreenLoading, setOffscreenLoading] = useState(false);
  const [dismissedSceneUpdateId, setDismissedSceneUpdateId] = useState('');
  const [playerResourceDraft, setPlayerResourceDraft] = useState(playerResourcesToDraft(null));
  const [resourceToast, setResourceToast] = useState(null);
  const [worldUpdateToast, setWorldUpdateToast] = useState(null);
  const [turnProgress, setTurnProgress] = useState(null);
  const [rollBuilderDraft, setRollBuilderDraft] = useState(defaultRollBuilderDraft);
  const [manualRouseDraft, setManualRouseDraft] = useState(defaultManualRouseDraft);
  const [consequenceFilter, setConsequenceFilter] = useState({ entity: '', category: '', query: '' });
  const [selectedDossierEntityId, setSelectedDossierEntityId] = useState('');
  const [planningFilter, setPlanningFilter] = useState({ kind: '', status: '', visibility: '', query: '' });
  const [planningDraft, setPlanningDraft] = useState(emptyPlanningDraft);
  const [campaignNoteFilter, setCampaignNoteFilter] = useState({ category: '', visibility: '', status: 'active', query: '' });
  const [campaignNoteDraft, setCampaignNoteDraft] = useState(emptyCampaignNoteDraft);
  const [progressionDraft, setProgressionDraft] = useState(emptyProgressionDraft);
  const [progressionFilter, setProgressionFilter] = useState({ actorId: '', kind: '', query: '' });
  const navigateWorkspace = useCallback((workspace) => {
    if (!workspaceIds.has(workspace)) return;
    setActiveWorkspace(workspace);
    localStorage.setItem('ttrpg_workspace', workspace);
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }, []);
  const openDirectorWorkspace = useCallback(() => {
    navigateWorkspace('director');
  }, [navigateWorkspace]);
  const pendingRoll = campaignState?.world?.pendingRoll;
  const usesBundledChronicle = campaignState?.campaign?.usesBundledChronicle !== false;
  const hasPendingRoll = Boolean(pendingRoll);
  const pendingReview = campaignState?.pendingReview;
  const hasPendingReview = Boolean(pendingReview);
  const pendingBeastTrigger = campaignState?.world?.pendingBeastTriggers?.find(trigger => trigger.status === 'pending') || null;
  const hasPendingBeastTrigger = Boolean(pendingBeastTrigger);
  const latestWorldAdvance = campaignState?.world?.latestWorldAdvance;
  const playerActor = campaignState?.world?.actors?.find(actor => actor.type === 'player-character');
  const playerSheet = playerActor?.sheetSummary;
  const playerMaxHealth = playerSheet?.limits?.maxHealth || 20;
  const playerMaxWillpower = playerSheet?.limits?.maxWillpower || 20;
  const sheetActors = (campaignState?.world?.actors || [])
    .filter(actor => actor.traits?.length || actor.sheetSummary?.powers?.length || actor.sheetSummary?.rituals?.length)
    .sort((a, b) => (a.type === 'player-character' ? -1 : 0) - (b.type === 'player-character' ? -1 : 0) || a.name.localeCompare(b.name));
  const primarySheetActor = playerActor || sheetActors.find(actor => actor.type === 'player-character') || sheetActors[0];
  const intentActors = (campaignState?.world?.actors || [])
    .filter(actor => ['npc', 'scene-actor', 'player-character'].includes(actor.type))
    .sort((a, b) => (a.type === 'player-character' ? 1 : 0) - (b.type === 'player-character' ? 1 : 0) || a.name.localeCompare(b.name));
  const selectedIntentActor = intentActors.find(actor => actor.id === selectedIntentActorId) || intentActors[0];
  const rollBuilderActor = sheetActors.find(actor => actor.id === rollBuilderDraft.actorId) || playerActor || sheetActors[0];
  const rollBuilderAttributes = (rollBuilderActor?.traits || []).filter(trait => trait.category === 'attribute').sort((a, b) => a.name.localeCompare(b.name));
  const rollBuilderSkills = (rollBuilderActor?.traits || []).filter(trait => trait.category === 'skill').sort((a, b) => a.name.localeCompare(b.name));
  const rollBuilderSpecialties = specialtiesForSkill(rollBuilderActor?.sheetSummary?.specialties, rollBuilderDraft.skill);
  const rollBuilderAttribute = rollBuilderAttributes.find(trait => trait.name === rollBuilderDraft.attribute);
  const rollBuilderSkill = rollBuilderSkills.find(trait => trait.name === rollBuilderDraft.skill);
  const rollBuilderModifier = Number(rollBuilderDraft.modifier) || 0;
  const rollBuilderSpecialtyBonus = rollBuilderDraft.specialtyApplies ? 1 : 0;
  const rollBuilderStateModifiers = activePoolModifiers(rollBuilderActor, rollBuilderDraft.attribute);
  const rollBuilderStateModifier = rollBuilderStateModifiers.reduce((total, modifier) => total + Number(modifier.value || 0), 0);
  const rollBuilderBase = rollBuilderAttribute && rollBuilderSkill
    ? Math.max(1, Math.min(20, rollBuilderAttribute.value + rollBuilderSkill.value + rollBuilderSpecialtyBonus + rollBuilderModifier))
    : null;
  const rollBuilderTotal = rollBuilderAttribute && rollBuilderSkill
    ? Math.max(1, Math.min(20, rollBuilderBase + rollBuilderStateModifier))
    : null;
  const rollBuilderHunger = rollBuilderActor?.resources?.hunger ?? 0;
  const rollBuilderHungerDice = rollBuilderTotal === null ? null : Math.min(Math.max(rollBuilderHunger, 0), rollBuilderTotal);
  const rollBuilderNormalDice = rollBuilderTotal === null || rollBuilderHungerDice === null ? null : rollBuilderTotal - rollBuilderHungerDice;
  const rollBuilderCanAutoResolve = rollBuilderActor?.type !== 'player-character';
  const coterieSheetActors = sheetActors.filter(actor => actor.id !== playerActor?.id);
  const selectedSheetActor = sheetActors.find(actor => actor.id === selectedSheetActorId) || primarySheetActor;
  const selectedSheet = selectedSheetActor?.sheetSummary || {};
  const selectedMaxHealth = selectedSheet?.limits?.maxHealth || 20;
  const selectedMaxWillpower = selectedSheet?.limits?.maxWillpower || 20;
  const selectedAttributes = selectedSheet?.attributes || (selectedSheetActor?.traits || []).filter(trait => trait.category === 'attribute');
  const selectedSkills = selectedSheet?.skills || (selectedSheetActor?.traits || []).filter(trait => trait.category === 'skill');
  const selectedPowerCards = [
    ...(selectedSheet?.powers || []).map(power => ({ ...power, detailType: 'Power' })),
    ...(selectedSheet?.rituals || []).map(ritual => ({ ...ritual, detailType: 'Ritual' })),
  ];
  const sceneState = campaignState?.world?.sceneState;
  const consequenceTrail = campaignState?.world?.consequenceTrail || [];
  const consequenceEntityOptions = Array.from(new Set(consequenceTrail.flatMap(entry => entry.relatedEntities || []))).sort((a, b) => a.localeCompare(b));
  const consequenceCategoryOptions = Array.from(new Set(consequenceTrail.map(entry => entry.category).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const filteredConsequenceTrail = consequenceTrail.filter(entry => {
    if (consequenceFilter.entity && !(entry.relatedEntities || []).includes(consequenceFilter.entity)) return false;
    if (consequenceFilter.category && entry.category !== consequenceFilter.category) return false;
    if (consequenceFilter.query.trim()) {
      const query = consequenceFilter.query.trim().toLowerCase();
      const searchable = [
        entry.title,
        entry.summary,
        entry.explanation,
        entry.type,
        entry.category,
        ...(entry.relatedEntities || []),
        JSON.stringify(entry.payload || {}),
      ].join('\n').toLowerCase();
      if (!searchable.includes(query)) return false;
    }
    return true;
  });
  const planningItems = campaignState?.world?.planningItems || [];
  const campaignNotes = campaignState?.world?.campaignNotes || [];
  const progressionRecords = campaignState?.world?.progressionRecords || [];
  const filteredPlanningItems = planningItems.filter(item => {
    if (planningFilter.kind && item.kind !== planningFilter.kind) return false;
    if (planningFilter.status && item.status !== planningFilter.status) return false;
    if (planningFilter.visibility && item.visibility !== planningFilter.visibility) return false;
    if (planningFilter.query.trim() && !textMentions(
      planningFilter.query,
      item.title,
      item.summary,
      item.details,
      item.tone,
      item.dramaticQuestion,
      item.tags,
      item.linkedEntities,
      item.secrets,
      item.clues,
      item.hooks,
      item.notes,
    )) return false;
    return true;
  });
  const planningParentOptions = planningItems
    .filter(item => item.id !== planningDraft.id)
    .sort((a, b) => a.title.localeCompare(b.title));
  const filteredCampaignNotes = campaignNotes.filter(note => {
    if (campaignNoteFilter.category && note.category !== campaignNoteFilter.category) return false;
    if (campaignNoteFilter.visibility && note.visibility !== campaignNoteFilter.visibility) return false;
    if (campaignNoteFilter.status && note.status !== campaignNoteFilter.status) return false;
    if (campaignNoteFilter.query.trim() && !textMentions(
      campaignNoteFilter.query,
      note.title,
      note.body,
      note.category,
      note.visibility,
      note.relatedEntities,
    )) return false;
    return true;
  });
  const dashboardNotes = campaignNotes
    .filter(note => note.status === 'active' && (note.pinned || note.visibility === 'player'))
    .slice()
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, 4);
  const progressionActorOptions = sheetActors.length ? sheetActors : (campaignState?.world?.actors || []);
  const selectedProgressionActor = progressionActorOptions.find(actor => actor.id === progressionDraft.actorId) || playerActor || progressionActorOptions[0];
  const filteredProgressionRecords = progressionRecords.filter(record => {
    if (progressionFilter.actorId && record.entityId !== progressionFilter.actorId) return false;
    if (progressionFilter.kind && record.kind !== progressionFilter.kind) return false;
    if (progressionFilter.query.trim() && !textMentions(
      progressionFilter.query,
      record.actor,
      record.reason,
      record.traitCategory,
      record.traitName,
      record.notes,
    )) return false;
    return true;
  });
  const dashboardProgression = progressionRecords.slice(0, 4);
  const dossierEntities = (campaignState?.world?.entities || []).slice().sort((a, b) => a.name.localeCompare(b.name));
  const dossierEntityIds = dossierEntities.map(entity => entity.id).join('|');
  const selectedDossierEntity = dossierEntities.find(entity => entity.id === selectedDossierEntityId) || dossierEntities[0];
  const selectedDossierActor = (campaignState?.world?.actors || []).find(actor => actor.id === selectedDossierEntity?.id || actor.name === selectedDossierEntity?.name);
  const selectedDossierName = selectedDossierEntity?.name || '';
  const dossierSubjectFacts = (campaignState?.world?.facts || []).filter(fact => fact.subject === selectedDossierName);
  const dossierMentionedFacts = (campaignState?.world?.facts || []).filter(fact => fact.subject !== selectedDossierName && textMentions(selectedDossierName, fact.content, fact.predicate));
  const dossierKnowledgeHeld = (campaignState?.world?.knowledge || []).filter(item => item.entity === selectedDossierName);
  const dossierKnowledgeAbout = (campaignState?.world?.knowledge || []).filter(item => item.subject === selectedDossierName || textMentions(selectedDossierName, item.content, item.predicate));
  const dossierConsequences = consequenceTrail.filter(entry => (entry.relatedEntities || []).includes(selectedDossierName));
  const dossierAgendas = (campaignState?.world?.agendas || []).filter(agenda => textMentions(selectedDossierName, agenda.name, agenda.goal, agenda.currentStep, agenda.consequences, agenda.currentConsequence));
  const dossierRelationships = (campaignState?.world?.relationships || []).filter(relationship => relationship.from === selectedDossierName || relationship.to === selectedDossierName);
  const dossierRelationshipMemories = (campaignState?.world?.relationshipMemories || []).filter(memory => memory.source === selectedDossierName || memory.target === selectedDossierName);
  const dossierSceneParticipant = sceneState?.participants?.find(participant => participant.name === selectedDossierName);
  const sceneLocation = sceneState?.location || 'No active scene';
  const sceneSummary = sceneState?.summary || 'The chronicle is waiting for the next move.';
  const latestSceneUpdateId = latestWorldAdvance?.id || latestWorldAdvance?.createdAt || '';
  const showSceneUpdateCard = Boolean(latestWorldAdvance && latestSceneUpdateId && dismissedSceneUpdateId !== latestSceneUpdateId);
  const sceneUpdateBeats = (sceneState?.recentBeats || []).slice(-3);
  const sceneUpdateThreats = (sceneState?.visibleThreats || []).slice(0, 3);
  const sceneUpdateQuestions = (sceneState?.openQuestions || []).slice(0, 3);
  const activeAgendas = (campaignState?.world?.agendas || []).filter(agenda => agenda.status === 'active');
  const leadAgenda = activeAgendas[0];
  const hudClock = (campaignState?.world?.clocks || []).find(clock => /masquerade|exposure|attention/i.test(clock.name))
    || (campaignState?.world?.clocks || [])[0];
  const dashboardPlanningItems = planningItems
    .filter(item => ['active', 'planned', 'improvised'].includes(item.status))
    .sort((a, b) => {
      const statusRank = { active: 0, planned: 1, improvised: 2 };
      const requiredRank = { core: 0, required: 1, optional: 2, floating: 3 };
      return (statusRank[a.status] ?? 9) - (statusRank[b.status] ?? 9)
        || (requiredRank[a.requiredness] ?? 9) - (requiredRank[b.requiredness] ?? 9)
        || (a.title || '').localeCompare(b.title || '');
    })
    .slice(0, 4);
  const dashboardConsequences = consequenceTrail.slice(0, 4);
  const dashboardAgendas = activeAgendas.slice(0, 3);
  const dashboardClocks = (campaignState?.world?.clocks || [])
    .slice()
    .sort((a, b) => ((b.value ?? 0) / Math.max(1, b.max ?? 6)) - ((a.value ?? 0) / Math.max(1, a.max ?? 6)))
    .slice(0, 3);
  const dashboardThreats = (sceneState?.visibleThreats || []).slice(0, 3);
  const dashboardQuestions = (sceneState?.openQuestions || []).slice(0, 3);
  const relationshipOverviewRows = (campaignState?.world?.relationshipMemories || [])
    .slice()
    .sort((a, b) => {
      const aScore = Number(a.scores?.concern || 0) + Number(a.scores?.resentment || 0) + Number(a.leverage?.length || 0) + Number(a.debts?.length || 0);
      const bScore = Number(b.scores?.concern || 0) + Number(b.scores?.resentment || 0) + Number(b.leverage?.length || 0) + Number(b.debts?.length || 0);
      return bScore - aScore || `${a.source}-${a.target}`.localeCompare(`${b.source}-${b.target}`);
    })
    .slice(0, 12);
  const relationshipEdgeRows = (campaignState?.world?.relationships || [])
    .filter(relationship => !relationshipOverviewRows.some(memory => memory.source === relationship.from && memory.target === relationship.to))
    .slice(0, 10);
  const locationEntities = (campaignState?.world?.entities || [])
    .filter(entity => entity.type === 'location' || /haven|club|bar|campus|room|lounge|house|apartment|domain|territory|chantry|street|hallway|office/i.test(entity.name))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const activeSceneParticipants = sceneState?.participants || [];
  const locationOverviewRows = [
    sceneLocation && sceneLocation !== 'No active scene'
      ? {
          id: 'current-scene-location',
          name: sceneLocation,
          kind: 'current scene',
          summary: sceneSummary,
          participants: activeSceneParticipants.map(participant => `${participant.name}${participant.zone ? ` [${participant.zone}]` : ''}`),
          notes: campaignNotes.filter(note => note.status === 'active' && textMentions(sceneLocation, note.title, note.body, note.relatedEntities)).slice(0, 3),
          planning: planningItems.filter(item => ['active', 'planned', 'improvised'].includes(item.status) && textMentions(sceneLocation, item.title, item.summary, item.details, item.linkedEntities)).slice(0, 3),
        }
      : null,
    ...locationEntities
      .filter(entity => entity.name !== sceneLocation)
      .slice(0, 8)
      .map(entity => ({
        id: entity.id,
        name: entity.name,
        kind: entity.type,
        summary: entity.metadata?.summary || entity.metadata?.description || '',
        participants: activeSceneParticipants.filter(participant => textMentions(entity.name, participant.zone, participant.activity, participant.name)).map(participant => `${participant.name}${participant.zone ? ` [${participant.zone}]` : ''}`),
        notes: campaignNotes.filter(note => note.status === 'active' && textMentions(entity.name, note.title, note.body, note.relatedEntities)).slice(0, 3),
        planning: planningItems.filter(item => ['active', 'planned', 'improvised'].includes(item.status) && textMentions(entity.name, item.title, item.summary, item.details, item.linkedEntities)).slice(0, 3),
      })),
  ].filter(Boolean);
  const archiveSessions = (campaignState?.sessions || []).slice().sort((a, b) => (b.sequenceNumber ?? 0) - (a.sequenceNumber ?? 0));
  const selectedArchiveSession = archiveSessions.find(session => session.id === archiveSessionId)
    || campaignState?.activeSession
    || archiveSessions[0];
  const archiveTimeline = archiveJournal?.timeline || [];
  const archiveHighlights = archiveJournal?.highlights || [];
  const archiveKindOptions = Array.from(new Set(archiveTimeline.map(entry => entry.kind).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const filteredArchiveTimeline = archiveTimeline.filter(entry => {
    if (archiveFilter.kind && entry.kind !== archiveFilter.kind) return false;
    if (archiveFilter.query.trim() && !textMentions(
      archiveFilter.query,
      entry.title,
      entry.displaySummary,
      entry.summary,
      entry.kind,
      JSON.stringify(entry.payload || {}),
    )) return false;
    return true;
  });
  const selectedGameSystem = campaignState?.campaign?.gameSystem
    || gameSystems.find(system => system.id === campaignState?.campaign?.gamePackageId)
    || gameSystems[0];
  const systemUi = selectedGameSystem?.ui || {};
  const resourceUi = systemUi.resources || {};
  const diceUi = systemUi.dice || {};
  const rouseUi = systemUi.checks?.rouse || {};
  const hungerUi = resourceUi.hunger || { label: 'Hunger', shortLabel: 'Hunger', min: 0, max: selectedGameSystem?.resources?.hunger?.max ?? 5 };
  const healthUi = resourceUi.health || { label: 'Health damage', shortLabel: 'Health', superficialLabel: 'Health S', aggravatedLabel: 'Health A', superficialSuffix: 'S', aggravatedSuffix: 'A' };
  const willpowerUi = resourceUi.willpower || { label: 'Willpower damage', shortLabel: 'Willpower', superficialLabel: 'Willpower S', aggravatedLabel: 'Willpower A', superficialSuffix: 'S', aggravatedSuffix: 'A' };
  const humanityUi = resourceUi.humanity || { label: 'Humanity', shortLabel: 'Humanity', min: 0, max: 10 };
  const stainsUi = resourceUi.stains || { label: 'Stains', shortLabel: 'Stains', min: 0, max: 10 };
  const experienceUi = resourceUi.experience || { label: 'Experience', shortLabel: 'Experience', min: 0, max: 999 };
  const normalDiceLabel = diceUi.normalDiceLabel || 'regular dice';
  const hungerDiceLabel = diceUi.hungerDiceLabel || 'Hunger dice';
  const rouseLabel = rouseUi.label || 'Rouse check';
  const rouseShortLabel = rouseUi.shortLabel || 'Rouse';
  const rouseDieLabel = rouseUi.dieLabel || 'Rouse die';
  const formatDamagePair = (resources, typeUi, superficialField, aggravatedField) => (
    resources ? `${resources[superficialField]}${typeUi.superficialSuffix || 'S'} / ${resources[aggravatedField]}${typeUi.aggravatedSuffix || 'A'}` : '-'
  );
  const campaignTimeLabel = formatCampaignTime(campaignState?.world?.currentTime);
  const playParticipants = compactParticipants(sceneState?.participants || []);
  const playPressure = leadAgenda
    ? { name: leadAgenda.name, value: leadAgenda.pressure, max: 6, summary: leadAgenda.currentConsequence || leadAgenda.currentStep }
    : hudClock
      ? { name: hudClock.name, value: hudClock.value, max: hudClock.max, summary: hudClock.summary }
      : { name: 'No active pressure', value: 0, max: 6, summary: '' };
  const playCharacterSubtitle = [
    playerSheet?.identity?.clan,
    playerSheet?.identity?.predatorType,
    playerSheet?.identity?.generation ? `Gen ${playerSheet.identity.generation}` : '',
  ].filter(Boolean).join(' · ');
  const openPlayCharacterSheet = () => {
    if (!primarySheetActor) return;
    setSelectedSheetActorId(primarySheetActor.id);
    setCharacterQuickViewOpen(true);
  };
  const openPlayDiceTools = () => {
    const diceConsole = document.getElementById('dice-console');
    if (!diceConsole) return;
    diceConsole.open = true;
    diceConsole.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const applyCampaignState = useCallback((state) => {
    setCampaignState(state);
    const runtime = state.campaign?.metadata?.settings?.runtime;
    if (runtime?.provider) setProvider(runtime.provider);
    if (runtime?.model) setModel(runtime.model);
    if (runtime) {
      setTurnCostWarningUsd(runtime.turnCostWarningUsd ?? '');
      setSessionCostWarningUsd(runtime.sessionCostWarningUsd ?? '');
    }
    setChatLog((state.messages || []).map(message => ({
      id: message.id,
      role: message.role,
      sender: message.role === 'player' ? 'Player' : 'Storyteller',
      text: message.content,
      status: message.status,
      createdAt: message.createdAt,
    })));
    setConversationSummary(state.conversationSummary || '');
    setSceneDraft(sceneStateToDraft(state.world?.sceneState));
    setAgendaDrafts((state.world?.agendas || []).map(agendaToDraft));
    setNewAgendaDraft(emptyAgendaDraft);
    setKnowledgeDraft(emptyKnowledgeDraft);
    setFactDrafts(factsToDrafts(
      (state.world?.factHistory || state.world?.facts || []).filter(fact => ['current', 'stale', 'scheduled'].includes(fact.status || 'current')),
      state.world?.knowledgeHistory || state.world?.knowledge,
    ));
    setCampaignNoteDraft(emptyCampaignNoteDraft);
    setProgressionDraft(emptyProgressionDraft);
    setPlayerResourceDraft(playerResourcesToDraft(state.world?.playerState));
    const latestNotice = resourceNoticesFromState(state)[0] || null;
    if (!campaignHasLoadedRef.current) {
      latestResourceNoticeIdRef.current = latestNotice?.id || null;
      latestWorldUpdateActionIdRef.current = state.latestAction?.id || null;
      campaignHasLoadedRef.current = true;
    } else {
      if (latestNotice?.id && latestNotice.id !== latestResourceNoticeIdRef.current) {
        latestResourceNoticeIdRef.current = latestNotice.id;
        setResourceToast(latestNotice);
      }
      if (state.latestAction?.id && state.latestAction.id !== latestWorldUpdateActionIdRef.current) {
        latestWorldUpdateActionIdRef.current = state.latestAction.id;
        setWorldUpdateToast(state.latestAction.acceptedUpdates?.length
          ? { actionId: state.latestAction.id, updates: state.latestAction.acceptedUpdates }
          : null);
      }
    }
    setCampaignError('');
  }, []);

  const applyRestoredCampaign = useCallback((state) => {
    applyCampaignState(state);
    setSessionJournal(null);
    setArchiveJournal(null);
    setArchiveSessionId('');
    setAfterActionReport(null);
    setPreviouslyOnReport(null);
    setSessionPrepReport(null);
    setOffscreenProposal(null);
    setSelectedOffscreenUpdateIndexes([]);
    setRollResult(null);
    setResourceToast(null);
    setWorldUpdateToast(null);
  }, [applyCampaignState]);

  const refreshCampaignLibrary = useCallback(async () => {
    const library = await getCampaigns();
    setCampaignLibrary(library.campaigns || []);
    setSelectedCampaignId(library.selectedCampaignId || '');
    return library;
  }, []);

  const loadActiveCampaign = useCallback(async () => {
    setCampaignLoading(true);
    setCampaignError('');
    try {
      const state = await getActiveCampaign();
      const library = await getCampaigns();
      applyCampaignState(state);
      setCampaignLibrary(library.campaigns || []);
      setSelectedCampaignId(library.selectedCampaignId || state.campaign?.id || '');
    } catch (error) {
      setCampaignError(error.message || 'Unable to load the campaign.');
    } finally {
      setCampaignLoading(false);
    }
  }, [applyCampaignState]);

  useEffect(() => {
    loadActiveCampaign();
  }, [loadActiveCampaign]);

  useEffect(() => {
    getGameSystems()
      .then(data => {
        const systems = data.systems || [];
        setGameSystems(systems);
        setNewCampaignGamePackageId(current => current || systems[0]?.id || '');
      })
      .catch(error => console.warn('Unable to load game systems.', error));
  }, []);

  useEffect(() => {
    localStorage.setItem('ttrpg_provider', provider);
  }, [provider]);

  useEffect(() => {
    if (model) localStorage.setItem('ttrpg_model', model);
  }, [model]);

  useEffect(() => {
    getProviderCatalog()
      .then(data => setProviderOptions(data.providers || []))
      .catch(error => console.warn('Unable to load provider configuration.', error));
  }, []);

  useEffect(() => {
    const selected = providerOptions.find(option => option.id === provider);
    if (selected && !selected.models.some(option => option.id === model)) setModel(selected.defaultModel);
  }, [provider, providerOptions, model]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog, pendingRoll]);

  useEffect(() => {
    if (!resourceToast) return undefined;
    const timer = window.setTimeout(() => setResourceToast(null), 6500);
    return () => window.clearTimeout(timer);
  }, [resourceToast]);

  useEffect(() => {
    if (!worldUpdateToast) return undefined;
    const timer = window.setTimeout(() => setWorldUpdateToast(null), 9000);
    return () => window.clearTimeout(timer);
  }, [worldUpdateToast]);

  useEffect(() => {
    if (activeWorkspace === 'director' && campaignState?.campaign?.id && !sessionJournal && !journalLoading) {
      loadSessionJournal();
    }
  }, [activeWorkspace, campaignState?.campaign?.id, sessionJournal, journalLoading]);

  useEffect(() => {
    if (!archiveSessionId && campaignState?.activeSession?.id) {
      setArchiveSessionId(campaignState.activeSession.id);
    }
  }, [archiveSessionId, campaignState?.activeSession?.id]);

  useEffect(() => {
    if (!rollBuilderActor?.id) return;
    setRollBuilderDraft(draft => {
      if (draft.actorId) return draft;
      const attributes = (rollBuilderActor.traits || []).filter(trait => trait.category === 'attribute').sort((a, b) => a.name.localeCompare(b.name));
      const skills = (rollBuilderActor.traits || []).filter(trait => trait.category === 'skill').sort((a, b) => a.name.localeCompare(b.name));
      return {
        ...draft,
        actorId: rollBuilderActor.id,
        attribute: draft.attribute || attributes[0]?.name || '',
        skill: draft.skill || skills[0]?.name || '',
        ownership: rollBuilderActor.type === 'player-character' ? 'player_physical' : draft.ownership || 'server',
      };
    });
  }, [rollBuilderActor?.id]);

  useEffect(() => {
    if (!sheetActors[0]?.id) return;
    setManualRouseDraft(draft => (
      draft.actorId ? draft : { ...draft, actorId: playerActor?.id || sheetActors[0].id }
    ));
  }, [playerActor?.id, sheetActors[0]?.id]);

  useEffect(() => {
    if (!selectedIntentActor?.id) return;
    setSelectedIntentActorId(current => current || selectedIntentActor.id);
    setIntentProfileDraft(intentProfileToDraft(selectedIntentActor.metadata?.intentProfile));
  }, [selectedIntentActor?.id, selectedIntentActor?.metadata?.intentProfile?.updatedAt]);

  useEffect(() => {
    if (!dossierEntities.length) return;
    setSelectedDossierEntityId(current => dossierEntities.some(entity => entity.id === current) ? current : dossierEntities[0].id);
  }, [dossierEntityIds]);

  useEffect(() => {
    if (!selectedDossierName) return;
    const existing = dossierRelationshipMemories[0];
    setRelationshipMemoryDraft(existing
      ? relationshipMemoryToDraft(existing)
      : relationshipMemoryToDraft({ source: selectedDossierName, target: selectedDossierName === playerActor?.name ? (intentActors.find(actor => actor.type === 'npc')?.name || '') : (playerActor?.name || '') }));
  }, [selectedDossierName, campaignState?.world?.relationshipMemories?.length]);

  useEffect(() => {
    setSheetEditDraft(actorSheetToDraft(selectedSheetActor));
  }, [selectedSheetActor?.id, selectedSheetActor?.resources?.updatedAt, selectedSheet?.editable]);

  const runPlayerTurn = async (userMessage, retryMessageId = null) => {
    if (!userMessage?.trim() || !campaignState?.campaign) return;
    if (hasPendingReview) {
      setCampaignError('Approve or reject the pending high-risk turn before sending another player action.');
      return;
    }
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical roll before sending another player action.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    setTurnProgress({
      status: 'in_progress',
      stage: 'retrieving_context',
      stageLabel: 'Retrieving campaign context',
    });
    let progressTimer = null;

    try {
      const fullChapterContent = currentScene?.content || '';
      const scenes = splitScenes(fullChapterContent);
      const currentSceneText = scenes[sceneIndex] || 'No scene available.';

      const turnSceneIndex = usesBundledChronicle ? sceneIndex : 1;
      const prompt = await buildPrompt(userMessage, conversationSummary, currentSceneText, turnSceneIndex, {
        includeBundledChronicle: usesBundledChronicle,
      });
      const request = startCampaignTurn(campaignState.campaign.id, {
        provider,
        model,
        playerMessage: userMessage.trim(),
        prompt,
        sceneIndex: turnSceneIndex,
        ...(retryMessageId ? { retryMessageId } : {}),
      });
      activeTurnRequestRef.current = {
        campaignId: campaignState.campaign.id,
        requestId: request.requestId,
      };
      progressTimer = window.setInterval(async () => {
        if (activeTurnRequestRef.current?.requestId !== request.requestId) return;
        try {
          const progress = await getCampaignTurnStatus(campaignState.campaign.id, request.requestId);
          setTurnProgress(progress);
        } catch (error) {
          if (error.status !== 404) console.warn('Unable to refresh turn progress.', error);
        }
      }, 350);
      const nextState = await request.promise;
      applyCampaignState(nextState);
    } catch (err) {
      setCampaignError(err);
      try {
        applyCampaignState(await getActiveCampaign());
      } catch (refreshError) {
        console.error('Unable to refresh the campaign after the failed turn.', refreshError);
      }
      if (err.code !== 'turn_cancelled') console.error(err);
    } finally {
      if (progressTimer) window.clearInterval(progressTimer);
      activeTurnRequestRef.current = null;
      setTurnProgress(null);
      setLoading(false);
    }
  };

  const sendMessage = async () => {
    if (!input.trim()) return;
    const userMessage = input.trim();
    setInput('');
    await runPlayerTurn(userMessage);
  };

  const retryFailedTurn = async (message) => {
    if (!message?.id || message.status !== 'failed') return;
    await runPlayerTurn(message.text, message.id);
  };

  const cancelActiveTurn = async () => {
    const active = activeTurnRequestRef.current;
    if (!active || turnProgress?.status === 'cancelling') return;
    setTurnProgress(current => ({
      ...(current || {}),
      status: 'cancelling',
      stageLabel: 'Cancelling safely',
    }));
    try {
      await cancelCampaignTurn(active.campaignId, active.requestId);
    } catch (error) {
      if (error.status !== 409 && error.status !== 404) {
        setCampaignError(error.message || 'Unable to cancel the active Storyteller turn.');
      }
    }
  };

  const startNewSession = async () => {
    if (!campaignState?.campaign) return;
    setCampaignLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createCampaignSession(campaignState.campaign.id));
    } catch (error) {
      setCampaignError(error.message || 'Unable to start a new session.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const changeHighRiskReviewSetting = async (enabled) => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateCampaignReviewSettings(campaignState.campaign.id, enabled));
    } catch (error) {
      setCampaignError(error.message || 'Unable to update the turn review setting.');
    } finally {
      setLoading(false);
    }
  };

  const saveRuntimeSettings = async () => {
    if (!campaignState?.campaign || !provider || !model) return;
    setRuntimeSettingsSaving(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateCampaignRuntimeSettings(campaignState.campaign.id, {
        provider,
        model,
        turnCostWarningUsd: turnCostWarningUsd === '' ? null : Number(turnCostWarningUsd),
        sessionCostWarningUsd: sessionCostWarningUsd === '' ? null : Number(sessionCostWarningUsd),
      }));
    } catch (error) {
      setCampaignError(error);
    } finally {
      setRuntimeSettingsSaving(false);
    }
  };

  const resolveHighRiskReview = async (decision) => {
    if (!campaignState?.campaign || !pendingReview) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await resolvePendingTurnReview(
        campaignState.campaign.id,
        pendingReview.id,
        decision,
      ));
    } catch (error) {
      setCampaignError(error.message || 'Unable to resolve the pending turn review.');
    } finally {
      setLoading(false);
    }
  };

  const stageCloseScenePrompt = () => {
    setInput('Close the current scene. Summarize what resolves, what remains unresolved, where each important character ends up, and what immediate pressure carries forward. Do not advance time unless the fiction clearly requires it.');
    navigateWorkspace('play');
    window.setTimeout(() => document.getElementById('story-stage')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  };

  const startNewCampaign = async () => {
    const name = window.prompt('Name the new campaign:', 'Untitled Vampire Chronicle');
    if (name === null) return;
    setCampaignLoading(true);
    try {
      applyRestoredCampaign(await createCampaign(name, newCampaignGamePackageId || selectedGameSystem?.id || 'vampire-the-masquerade-5th'));
      await refreshCampaignLibrary();
      setSceneIndex(1);
    } catch (error) {
      setCampaignError(error.message || 'Unable to create the campaign.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const changeGameSystem = async (gamePackageId) => {
    if (!campaignState?.campaign || !gamePackageId || gamePackageId === campaignState.campaign.gamePackageId) return;
    setCampaignLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateCampaignGameSystem(campaignState.campaign.id, gamePackageId));
      await refreshCampaignLibrary();
    } catch (error) {
      setCampaignError(error.message || 'Unable to update the game system.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const downloadCampaignExport = async (campaign) => {
    if (!campaign?.id) return;
    try {
      const exportData = await exportCampaign(campaign.id);
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${campaign.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-campaign.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setCampaignError(error.message || 'Unable to export the campaign.');
    }
  };

  const handleExport = async () => downloadCampaignExport(campaignState?.campaign);

  const handleOpenCampaign = async (campaignId) => {
    if (!campaignId || campaignId === campaignState?.campaign?.id) return;
    setCampaignLoading(true);
    setCampaignError('');
    try {
      applyRestoredCampaign(await openCampaign(campaignId));
      await refreshCampaignLibrary();
      setSceneIndex(1);
    } catch (error) {
      setCampaignError(error.message || 'Unable to open that campaign.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const handleArchiveCampaign = async (campaignId) => {
    if (!campaignId || campaignId === campaignState?.campaign?.id) return;
    setCampaignLoading(true);
    setCampaignError('');
    try {
      const library = await archiveCampaign(campaignId);
      setCampaignLibrary(library.campaigns || []);
      setSelectedCampaignId(library.selectedCampaignId || campaignState?.campaign?.id || '');
    } catch (error) {
      setCampaignError(error.message || 'Unable to archive that campaign.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const downloadAfterActionReport = (report = afterActionReport) => {
    if (!report?.markdown) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = report.filename || `${campaignState?.campaign?.name?.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'chronicle'}-chronicle-journal.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadPreviouslyOn = (report = previouslyOnReport) => {
    if (!report?.markdown) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = report.filename || `${campaignState?.campaign?.name?.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'chronicle'}-previously-on.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadSessionPrep = (report = sessionPrepReport) => {
    if (!report?.markdown) return;
    const blob = new Blob([report.markdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = report.filename || `${campaignState?.campaign?.name?.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'chronicle'}-tonights-prep.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleGenerateAfterActionReport = async () => {
    if (!campaignState?.campaign) return;
    setAfterActionLoading(true);
    setCampaignError('');
    try {
      const report = await generateAfterActionReport(campaignState.campaign.id, {
        provider,
        model,
        sessionId: campaignState.activeSession?.id,
        includeGmNotes: false,
        includeMechanics: afterActionIncludeMechanics,
      });
      setAfterActionReport(report);
    } catch (error) {
      setCampaignError(error.message || 'Unable to generate the chronicle journal.');
    } finally {
      setAfterActionLoading(false);
    }
  };

  const handleGeneratePreviouslyOn = async () => {
    if (!campaignState?.campaign) return;
    setPreviouslyOnLoading(true);
    setCampaignError('');
    try {
      const report = await generatePreviouslyOn(campaignState.campaign.id, {
        provider,
        model,
        sessionId: campaignState.activeSession?.id,
        includeGmNotes: false,
      });
      setPreviouslyOnReport(report);
    } catch (error) {
      setCampaignError(error.message || 'Unable to generate the previously on recap.');
    } finally {
      setPreviouslyOnLoading(false);
    }
  };

  const handleGenerateSessionPrep = async () => {
    if (!campaignState?.campaign) return;
    setSessionPrepLoading(true);
    setCampaignError('');
    try {
      const report = await generateSessionPrep(campaignState.campaign.id, {
        provider,
        model,
        focus: multilineList(sessionPrepFocusText),
        tone: sessionPrepTone,
        length: sessionPrepLength,
      });
      setSessionPrepReport(report);
    } catch (error) {
      setCampaignError(error.message || 'Unable to generate session prep.');
    } finally {
      setSessionPrepLoading(false);
    }
  };

  const handleImport = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setCampaignError(`Campaign imports must be 10 MB or smaller. This file is ${(file.size / 1_048_576).toFixed(1)} MB.`);
      return;
    }
    setCampaignLoading(true);
    try {
      applyRestoredCampaign(await importCampaign(JSON.parse(await file.text())));
      await refreshCampaignLibrary();
      setSceneIndex(1);
    } catch (error) {
      setCampaignError(error.message || 'Unable to import that campaign file.');
    } finally {
      setCampaignLoading(false);
    }
  };

  const handleSheetImport = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !campaignState?.campaign) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setCampaignError(`Character sheet imports must be 10 MB or smaller. This file is ${(file.size / 1_048_576).toFixed(1)} MB.`);
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await importCharacterSheet(campaignState.campaign.id, JSON.parse(await file.text())));
    } catch (error) {
      setCampaignError(error.message || 'Unable to import that character sheet.');
    } finally {
      setLoading(false);
    }
  };

  const submitPhysicalRoll = async () => {
    if (!campaignState?.campaign) return;
    if (pendingRoll?.requestKind === 'rouse_check') {
      const parsed = Number(rollNormal.trim());
      if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10) {
        setCampaignError('Rouse check die must be a whole number from 0 to 10. Use 0 or 10 for the ten face.');
        return;
      }
      setLoading(true);
      setCampaignError('');
      try {
        const response = await recordManualRoll(campaignState.campaign.id, {
          rouseDie: parsed,
          rollRequestId: pendingRoll.id,
        });
        setRollResult(response.result);
        setRollNormal('');
        setRollHunger('');
        setRollDifficulty('');
        if (response.campaign) applyCampaignState(response.campaign);
      } catch (error) {
        setCampaignError(error.message || 'Unable to record the Rouse check.');
      } finally {
        setLoading(false);
      }
      return;
    }
    const parseDice = (value, label) => {
      if (!value.trim()) return [];
      return value.split(',').map((die) => {
        const trimmed = die.trim();
        const parsed = Number(trimmed);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10) {
          throw new Error(`${label} must be whole numbers from 0 to 10. Use 0 or 10 for the ten face.`);
        }
        return parsed;
      });
    };
    let normalDice;
    let hungerDice;
    try {
      normalDice = parseDice(rollNormal, 'Regular dice');
      hungerDice = parseDice(rollHunger, 'Hunger dice');
    } catch (error) {
      setCampaignError(error.message);
      return;
    }
    if (pendingRoll && normalDice.length !== pendingRoll.normalDice) {
      setCampaignError(`This roll needs ${pendingRoll.normalDice} regular dice. Put only non-Hunger dice in the regular dice field.`);
      return;
    }
    if (pendingRoll && hungerDice.length !== pendingRoll.hungerDice) {
      setCampaignError(`This roll needs ${pendingRoll.hungerDice} Hunger dice. Put Hunger dice in the Hunger dice field.`);
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      const response = await recordManualRoll(campaignState.campaign.id, {
        label: pendingRoll?.label || 'Physical player roll',
        poolDescription: pendingRoll?.poolDescription || 'Player-entered V5 roll',
        normalDice,
        hungerDice,
        difficulty: rollDifficulty.trim() ? Number(rollDifficulty) : pendingRoll?.difficulty ?? null,
        rollRequestId: pendingRoll?.id || null,
      });
      setRollResult(response.result);
      setRollNormal('');
      setRollHunger('');
      setRollDifficulty('');
      if (response.campaign) applyCampaignState(response.campaign);
    } catch (error) {
      setCampaignError(error.message || 'Unable to record the roll.');
    } finally {
      setLoading(false);
    }
  };

  const createRollFromBuilder = async () => {
    if (!campaignState?.campaign || !rollBuilderActor) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical roll before creating another roll request.');
      return;
    }
    if (!rollBuilderDraft.attribute || !rollBuilderDraft.skill) {
      setCampaignError('Choose an Attribute and Skill for the roll builder.');
      return;
    }
    const difficulty = rollBuilderDraft.difficulty === '' ? null : Number(rollBuilderDraft.difficulty);
    const modifier = Number(rollBuilderDraft.modifier || 0);
    if (!Number.isInteger(modifier) || modifier < -10 || modifier > 10) {
      setCampaignError('Roll modifier must be a whole number from -10 to 10.');
      return;
    }
    if (difficulty !== null && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) {
      setCampaignError('Difficulty must be blank or a whole number from 1 to 10.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      const nextState = await createManualRollRequest(campaignState.campaign.id, {
        actorId: rollBuilderActor.id,
        attribute: rollBuilderDraft.attribute,
        skill: rollBuilderDraft.skill,
        specialtyApplies: Boolean(rollBuilderDraft.specialtyApplies),
        specialtyName: rollBuilderDraft.specialtyName,
        modifier,
        difficulty,
        label: rollBuilderDraft.label || `${rollBuilderDraft.attribute} + ${rollBuilderDraft.skill}`,
        ownership: rollBuilderCanAutoResolve ? rollBuilderDraft.ownership : 'player_physical',
      });
      const latestNpcRoll = nextState.world?.events?.find(event => event.type === 'npc_roll_resolved');
      if (latestNpcRoll?.payload?.result) setRollResult(latestNpcRoll.payload.result);
      applyCampaignState(nextState);
    } catch (error) {
      setCampaignError(error.message || 'Unable to create roll request.');
    } finally {
      setLoading(false);
    }
  };

  const createManualRouseCheck = async () => {
    if (!campaignState?.campaign) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before creating another Rouse check.');
      return;
    }
    if (!manualRouseDraft.actorId) {
      setCampaignError('Choose an actor for the Rouse check.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createManualRouseCheckRequest(campaignState.campaign.id, {
        actorId: manualRouseDraft.actorId,
        label: manualRouseDraft.label || 'Rouse check',
        reason: manualRouseDraft.reason || `${manualRouseDraft.label || 'This action'} requires a Rouse check.`,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to create Rouse check.');
    } finally {
      setLoading(false);
    }
  };

  const activateSelectedPower = async (power) => {
    if (!campaignState?.campaign || !selectedSheetActor?.id || !power?.name) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before activating another sheet mechanic.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createSheetActivationRequest(campaignState.campaign.id, {
        actorId: selectedSheetActor.id,
        name: power.name,
        kind: power.detailType === 'Ritual' ? 'ritual' : 'power',
      }));
      setSelectedPowerDetail(null);
    } catch (error) {
      setCampaignError(error.message || 'Unable to activate that sheet mechanic.');
    } finally {
      setLoading(false);
    }
  };

  const requestMendSelectedHealth = async () => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before mending damage.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createMendSuperficialHealthRequest(campaignState.campaign.id, {
        actorId: selectedSheetActor.id,
      }));
      setSheetMenuOpen(false);
    } catch (error) {
      setCampaignError(error.message || 'Unable to start mending superficial Health.');
    } finally {
      setLoading(false);
    }
  };

  const saveSceneStateOverride = async () => {
    if (!campaignState?.campaign || !sceneDraft) return;
    const lines = value => value.split('\n').map(line => line.trim()).filter(Boolean);
    let participants;
    let zones;
    let routes;
    try {
      zones = JSON.parse(sceneDraft.zonesJson || '[]');
      if (!Array.isArray(zones)) throw new Error('Zones must be a JSON array.');
      routes = JSON.parse(sceneDraft.routesJson || '[]');
      if (!Array.isArray(routes)) throw new Error('Routes must be a JSON array.');
      participants = JSON.parse(sceneDraft.participantsJson || '[]');
      if (!Array.isArray(participants)) throw new Error('Participants must be a JSON array.');
    } catch (error) {
      setCampaignError(error.message || 'Zones, routes, and participants must be valid JSON.');
      return;
    }

    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateSceneState(campaignState.campaign.id, {
        location: sceneDraft.location,
        summary: sceneDraft.summary,
        zones,
        routes,
        participants,
        recentBeats: lines(sceneDraft.recentBeatsText),
        visibleThreats: lines(sceneDraft.visibleThreatsText),
        openQuestions: lines(sceneDraft.openQuestionsText),
        gmNotes: lines(sceneDraft.gmNotesText),
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to update scene state.');
    } finally {
      setLoading(false);
    }
  };

  const saveAgendaOverride = async (agenda) => {
    if (!campaignState?.campaign) return;
    let consequences;
    try {
      consequences = JSON.parse(agenda.consequencesJson || '{}');
      if (!consequences || typeof consequences !== 'object' || Array.isArray(consequences)) throw new Error('Agenda consequences must be a JSON object.');
    } catch (error) {
      setCampaignError(error.message || 'Agenda consequences must be valid JSON.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await upsertAgenda(campaignState.campaign.id, { ...agenda, consequences }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save agenda.');
    } finally {
      setLoading(false);
    }
  };

  const updateAgendaDraft = (id, changes) => {
    setAgendaDrafts(drafts => drafts.map(agenda => agenda.id === id ? { ...agenda, ...changes } : agenda));
  };

  const saveIntentProfile = async () => {
    if (!campaignState?.campaign || !selectedIntentActor?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateActorIntentProfile(campaignState.campaign.id, selectedIntentActor.id, {
        motivation: intentProfileDraft.motivation,
        currentPlan: intentProfileDraft.currentPlan,
        disposition: intentProfileDraft.disposition,
        priority: intentProfileDraft.priority,
        visibility: intentProfileDraft.visibility,
        goals: multilineList(intentProfileDraft.goalsText),
        fears: multilineList(intentProfileDraft.fearsText),
        leverage: multilineList(intentProfileDraft.leverageText),
        loyalties: multilineList(intentProfileDraft.loyaltiesText),
        resources: multilineList(intentProfileDraft.resourcesText),
        boundaries: multilineList(intentProfileDraft.boundariesText),
        nextMoves: multilineList(intentProfileDraft.nextMovesText),
        secrets: multilineList(intentProfileDraft.secretsText),
        notes: intentProfileDraft.notes,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save intent profile.');
    } finally {
      setLoading(false);
    }
  };

  const saveRelationshipMemory = async () => {
    if (!campaignState?.campaign) return;
    let scores;
    try {
      scores = JSON.parse(relationshipMemoryDraft.scoresJson || '{}');
      if (!scores || typeof scores !== 'object' || Array.isArray(scores)) throw new Error('Scores must be a JSON object.');
    } catch (error) {
      setCampaignError(error.message || 'Relationship scores must be valid JSON.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateRelationshipMemory(campaignState.campaign.id, {
        source: relationshipMemoryDraft.source,
        target: relationshipMemoryDraft.target,
        currentFeeling: relationshipMemoryDraft.currentFeeling,
        reason: relationshipMemoryDraft.reason,
        scores,
        debts: multilineList(relationshipMemoryDraft.debtsText),
        promises: multilineList(relationshipMemoryDraft.promisesText),
        leverage: multilineList(relationshipMemoryDraft.leverageText),
        boundaries: multilineList(relationshipMemoryDraft.boundariesText),
        sharedHistory: multilineList(relationshipMemoryDraft.sharedHistoryText),
        notes: relationshipMemoryDraft.notes,
        visibility: relationshipMemoryDraft.visibility,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save relationship memory.');
    } finally {
      setLoading(false);
    }
  };

  const savePlanningItem = async (draft = planningDraft, changes = {}) => {
    if (!campaignState?.campaign) return;
    const payload = { ...draft, ...changes };
    if (!payload.title.trim()) {
      setCampaignError('Planning item needs a title.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await upsertChroniclePlanningItem(campaignState.campaign.id, {
        id: payload.id || undefined,
        parentId: payload.parentId || undefined,
        kind: payload.kind,
        title: payload.title,
        summary: payload.summary,
        details: payload.details,
        status: payload.status,
        importance: payload.importance,
        visibility: payload.visibility,
        requiredness: payload.requiredness,
        tone: payload.tone,
        dramaticQuestion: payload.dramaticQuestion,
        tags: multilineList(payload.tagsText),
        linkedEntities: multilineList(payload.linkedEntitiesText),
        secrets: multilineList(payload.secretsText),
        clues: multilineList(payload.cluesText),
        hooks: multilineList(payload.hooksText),
        notes: payload.notes,
      }));
      setPlanningDraft(emptyPlanningDraft);
    } catch (error) {
      setCampaignError(error.message || 'Unable to save planning item.');
    } finally {
      setLoading(false);
    }
  };

  const saveCampaignNote = async (draft = campaignNoteDraft, changes = {}) => {
    if (!campaignState?.campaign) return;
    const payload = { ...draft, ...changes };
    if (!payload.title.trim()) {
      setCampaignError('Campaign note needs a title.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await upsertCampaignNote(campaignState.campaign.id, {
        id: payload.id || undefined,
        sessionId: campaignState.activeSession?.id || undefined,
        title: payload.title,
        body: payload.body,
        category: payload.category,
        visibility: payload.visibility,
        status: payload.status,
        pinned: Boolean(payload.pinned),
        relatedEntities: multilineList(payload.relatedEntitiesText),
      }));
      setCampaignNoteDraft(emptyCampaignNoteDraft);
    } catch (error) {
      setCampaignError(error.message || 'Unable to save campaign note.');
    } finally {
      setLoading(false);
    }
  };

  const saveProgressionRecord = async () => {
    if (!campaignState?.campaign || !selectedProgressionActor?.id) return;
    const amount = Number(progressionDraft.amount);
    if (!Number.isInteger(amount) || amount < 0 || amount > 999) {
      setCampaignError('Progression amount must be a whole number from 0 to 999.');
      return;
    }
    if (!progressionDraft.reason.trim()) {
      setCampaignError('Progression record needs a reason.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createCharacterProgressionRecord(campaignState.campaign.id, {
        actorId: selectedProgressionActor.id,
        kind: progressionDraft.kind,
        amount,
        reason: progressionDraft.reason,
        traitCategory: progressionDraft.traitCategory,
        traitName: progressionDraft.traitName,
        fromValue: progressionDraft.fromValue === '' ? null : Number(progressionDraft.fromValue),
        toValue: progressionDraft.toValue === '' ? null : Number(progressionDraft.toValue),
        notes: progressionDraft.notes,
      }));
      setProgressionDraft(emptyProgressionDraft);
    } catch (error) {
      setCampaignError(error.message || 'Unable to save progression record.');
    } finally {
      setLoading(false);
    }
  };

  const savePlayerResources = async () => {
    if (!campaignState?.campaign) return;
    const fields = ['hunger', 'superficialHealth', 'aggravatedHealth', 'superficialWillpower', 'aggravatedWillpower'];
    const payload = Object.fromEntries(fields.map(field => [field, Number(playerResourceDraft[field])]));
    const maxByField = {
      hunger: 5,
      superficialHealth: playerMaxHealth,
      aggravatedHealth: playerMaxHealth,
      superficialWillpower: playerMaxWillpower,
      aggravatedWillpower: playerMaxWillpower,
    };
    if (!fields.every(field => Number.isInteger(payload[field]) && payload[field] >= 0 && payload[field] <= maxByField[field])) {
      setCampaignError(`${playerActor?.name || 'Player'} resources must be whole numbers. Hunger must be 0-5; health damage cannot exceed ${playerMaxHealth}; willpower damage cannot exceed ${playerMaxWillpower}.`);
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updatePlayerState(campaignState.campaign.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save character resources.');
    } finally {
      setLoading(false);
    }
  };

  const saveSelectedSheetState = async () => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    const numericFields = ['hunger', 'superficialHealth', 'aggravatedHealth', 'superficialWillpower', 'aggravatedWillpower', 'humanity', 'stains', 'experience'];
    const payload = {
      ...sheetEditDraft,
      ...Object.fromEntries(numericFields.map(field => [field, Number(sheetEditDraft[field])])),
    };
    const maxByField = {
      hunger: 5,
      superficialHealth: selectedMaxHealth,
      aggravatedHealth: selectedMaxHealth,
      superficialWillpower: selectedMaxWillpower,
      aggravatedWillpower: selectedMaxWillpower,
      humanity: 10,
      stains: 10,
      experience: 999,
    };
    if (!numericFields.every(field => Number.isInteger(payload[field]) && payload[field] >= 0 && payload[field] <= maxByField[field])) {
      setCampaignError(`${selectedSheetActor.name} sheet values must be whole numbers. Hunger is 0-5, Humanity/Stains are 0-10, and damage cannot exceed sheet limits.`);
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateCharacterSheetState(campaignState.campaign.id, selectedSheetActor.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save character sheet state.');
    } finally {
      setLoading(false);
    }
  };

  const addCharacterEffect = async (payload) => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createCharacterEffect(campaignState.campaign.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to add that condition or temporary effect.');
    } finally {
      setLoading(false);
    }
  };

  const closeCharacterEffect = async (effectId, resolution) => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await resolveCharacterEffect(campaignState.campaign.id, effectId, { resolution }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to resolve that condition or temporary effect.');
    } finally {
      setLoading(false);
    }
  };

  const recoverSelectedWillpower = async (kind, reason) => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before recovering Willpower.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await recoverCharacterWillpower(campaignState.campaign.id, {
        actorId: selectedSheetActor.id,
        kind,
        reason,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to recover Willpower.');
    } finally {
      setLoading(false);
    }
  };

  const mendSelectedAggravatedHealth = async () => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before mending aggravated Health.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createMendAggravatedHealthRequest(campaignState.campaign.id, {
        actorId: selectedSheetActor.id,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to begin mending aggravated Health.');
    } finally {
      setLoading(false);
    }
  };

  const applySelectedDamage = async (payload) => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before applying damage.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await applyCharacterDamage(campaignState.campaign.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to apply character damage.');
    } finally {
      setLoading(false);
    }
  };

  const raiseSelectedBeastTrigger = async (payload) => {
    if (!campaignState?.campaign || !selectedSheetActor?.id) return;
    if (hasPendingRoll) {
      setCampaignError('Resolve the pending physical request before raising a Beast trigger.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createBeastTrigger(campaignState.campaign.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to create the Beast trigger review.');
    } finally {
      setLoading(false);
    }
  };

  const decideSelectedBeastTrigger = async (triggerId, payload) => {
    if (!campaignState?.campaign || !triggerId) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await resolveBeastTrigger(campaignState.campaign.id, triggerId, payload));
      if (payload.action === 'resist') navigateWorkspace('play');
    } catch (error) {
      setCampaignError(error.message || 'Unable to resolve the Beast trigger.');
    } finally {
      setLoading(false);
    }
  };

  const beginConflict = async (payload) => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createConflict(campaignState.campaign.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to begin the conflict.');
    } finally {
      setLoading(false);
    }
  };

  const requestConflictCheck = async (payload) => {
    const conflict = campaignState?.world?.activeConflict;
    if (!campaignState?.campaign || !conflict?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await requestConflictOpposedCheck(campaignState.campaign.id, conflict.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to begin the opposed check.');
    } finally {
      setLoading(false);
    }
  };

  const decideConflictDamage = async (checkId, payload) => {
    const conflict = campaignState?.world?.activeConflict;
    if (!campaignState?.campaign || !conflict?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await resolveConflictDamage(campaignState.campaign.id, conflict.id, checkId, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to resolve the suggested conflict damage.');
    } finally {
      setLoading(false);
    }
  };

  const moveConflictTurn = async (payload = {}) => {
    const conflict = campaignState?.world?.activeConflict;
    if (!campaignState?.campaign || !conflict?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await advanceConflictTurn(campaignState.campaign.id, conflict.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to advance the conflict order.');
    } finally {
      setLoading(false);
    }
  };

  const closeConflict = async (payload) => {
    const conflict = campaignState?.world?.activeConflict;
    if (!campaignState?.campaign || !conflict?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await endConflict(campaignState.campaign.id, conflict.id, payload));
    } catch (error) {
      setCampaignError(error.message || 'Unable to end the conflict.');
    } finally {
      setLoading(false);
    }
  };

  const saveKnownFact = async () => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await createKnownFact(campaignState.campaign.id, {
        subject: knowledgeDraft.subject,
        predicate: knowledgeDraft.predicate,
        content: knowledgeDraft.content,
        knownBy: knowledgeDraft.knownByText,
        confidence: knowledgeDraft.confidence,
        visibility: knowledgeDraft.visibility,
        knowledgeVisibility: knowledgeDraft.knowledgeVisibility,
        effectiveFrom: knowledgeDraft.effectiveFrom,
        effectiveUntil: knowledgeDraft.effectiveUntil,
        staleAt: knowledgeDraft.staleAt,
        staleReason: knowledgeDraft.staleReason,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to save known fact.');
    } finally {
      setLoading(false);
    }
  };

  const updateFactDraft = (id, changes) => {
    setFactDrafts(drafts => drafts.map(fact => fact.id === id ? { ...fact, ...changes } : fact));
  };

  const saveFactReview = async (fact, action = 'update') => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateKnownFact(campaignState.campaign.id, fact.id, {
        action,
        subject: fact.subject,
        predicate: fact.predicate,
        content: fact.content,
        knownBy: fact.knownByText,
        confidence: action === 'reveal' ? 'known' : fact.confidence,
        visibility: action === 'reveal' ? 'player' : fact.visibility,
        knowledgeVisibility: action === 'reveal' ? 'player' : fact.knowledgeVisibility,
        effectiveFrom: fact.effectiveFrom,
        effectiveUntil: fact.effectiveUntil,
        staleAt: fact.staleAt,
        staleReason: fact.staleReason,
      }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to update known fact.');
    } finally {
      setLoading(false);
    }
  };

  const retireConflictingFact = async (factId) => {
    if (!campaignState?.campaign) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await updateKnownFact(campaignState.campaign.id, factId, { action: 'retire' }));
    } catch (error) {
      setCampaignError(error.message || 'Unable to resolve the fact conflict.');
    } finally {
      setLoading(false);
    }
  };

  const reviewAttentionItem = (item) => {
    const group = item?.group || 'audit';
    setDirectorGroup(group);
    window.requestAnimationFrame(() => document.getElementById(item?.targetId || 'director-audit')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    }));
  };

  const dismissAttentionItem = async (item) => {
    if (!campaignState?.campaign || !item?.id) return;
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await acknowledgeAttentionItem(campaignState.campaign.id, item.id));
    } catch (error) {
      setCampaignError(error.message || 'Unable to dismiss the attention notice.');
    } finally {
      setLoading(false);
    }
  };

  const previewLoreRefresh = async (source) => {
    if (!campaignState?.campaign || !source?.id) return;
    setLoreRefreshLoading(true);
    setCampaignError('');
    try {
      setLoreRefreshPreview(await previewLoreSourceRefresh(campaignState.campaign.id, source.id));
    } catch (error) {
      setCampaignError(error.message || 'Unable to preview the lore refresh.');
    } finally {
      setLoreRefreshLoading(false);
    }
  };

  const applyLoreRefresh = async (preview) => {
    if (!campaignState?.campaign || !preview?.source?.id || !preview?.freshness?.currentHash) return;
    setLoreRefreshLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await refreshLoreSourceFromFile(campaignState.campaign.id, preview.source.id, {
        expectedHash: preview.freshness.currentHash,
      }));
      setLoreRefreshPreview(null);
    } catch (error) {
      setCampaignError(error.message || 'Unable to refresh the lore source.');
    } finally {
      setLoreRefreshLoading(false);
    }
  };

  const loadSessionJournal = async () => {
    if (!campaignState?.campaign) return;
    setJournalLoading(true);
    setCampaignError('');
    try {
      setSessionJournal(await getSessionJournal(campaignState.campaign.id, campaignState.activeSession?.id));
    } catch (error) {
      setCampaignError(error.message || 'Unable to load the session journal.');
    } finally {
      setJournalLoading(false);
    }
  };

  const loadArchiveJournal = async (sessionId = selectedArchiveSession?.id || campaignState?.activeSession?.id) => {
    if (!campaignState?.campaign) return;
    setArchiveLoading(true);
    setCampaignError('');
    try {
      const journal = await getSessionJournal(campaignState.campaign.id, sessionId);
      setArchiveJournal(journal);
      if (journal?.session?.id) setArchiveSessionId(journal.session.id);
    } catch (error) {
      setCampaignError(error.message || 'Unable to load the chronicle archive.');
    } finally {
      setArchiveLoading(false);
    }
  };

  const saveJournalCuration = async (entry, changes = {}) => {
    if (!campaignState?.campaign || !entry?.id) return;
    setJournalCurationSaving(entry.id);
    setCampaignError('');
    try {
      const current = entry.curation || {};
      const nextJournal = await updateJournalEntryCuration(campaignState.campaign.id, {
        sessionId: campaignState.activeSession?.id,
        entryId: entry.id,
        important: Boolean(current.important),
        hidden: Boolean(current.hidden),
        excluded: Boolean(current.excluded),
        pinned: Boolean(current.pinned),
        correction: current.correction || '',
        note: current.note || '',
        ...changes,
      });
      setSessionJournal(nextJournal);
      setAfterActionReport(null);
      setPreviouslyOnReport(null);
    } catch (error) {
      setCampaignError(error.message || 'Unable to save journal curation.');
    } finally {
      setJournalCurationSaving('');
    }
  };

  const manuallyAdvanceWorld = async () => {
    if (!campaignState?.campaign) return;
    const minutes = Number(worldAdvanceMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 720) {
      setCampaignError('World advancement needs a whole number of minutes from 1 to 720.');
      return;
    }
    if (!worldAdvanceReason.trim()) {
      setCampaignError('Add a short GM reason for why time is passing.');
      return;
    }
    setLoading(true);
    setCampaignError('');
    try {
      applyCampaignState(await advanceWorld(campaignState.campaign.id, {
        provider,
        model,
        minutes,
        reason: worldAdvanceReason.trim(),
      }));
      setWorldAdvanceReason('');
    } catch (error) {
      setCampaignError(error.message || 'Unable to advance the world.');
    } finally {
      setLoading(false);
    }
  };

  const generateOffscreenProposal = async () => {
    if (!campaignState?.campaign) return;
    const minutes = Number(offscreenMinutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 43200) {
      setCampaignError('Offscreen updates need a whole number of minutes from 1 to 43200.');
      return;
    }
    if (!offscreenReason.trim()) {
      setCampaignError('Add a GM reason/scope for the offscreen update.');
      return;
    }
    setOffscreenLoading(true);
    setCampaignError('');
    try {
      const proposal = await proposeOffscreenUpdate(campaignState.campaign.id, {
        provider,
        model,
        minutes,
        reason: offscreenReason.trim(),
        focus: multilineList(offscreenFocusText),
        intensity: offscreenIntensity,
      });
      setOffscreenProposal(proposal);
      setSelectedOffscreenUpdateIndexes((proposal.acceptedUpdates || []).map((_, index) => index));
    } catch (error) {
      setCampaignError(error.message || 'Unable to propose offscreen updates.');
    } finally {
      setOffscreenLoading(false);
    }
  };

  const applyCurrentOffscreenProposal = async () => {
    if (!campaignState?.campaign || !offscreenProposal) return;
    setOffscreenLoading(true);
    setCampaignError('');
    try {
      const selectedUpdates = (offscreenProposal.acceptedUpdates || [])
        .filter((_, index) => selectedOffscreenUpdateIndexes.includes(index));
      applyCampaignState(await applyOffscreenUpdate(campaignState.campaign.id, {
        provider: offscreenProposal.provider,
        model: offscreenProposal.model,
        minutes: offscreenProposal.minutes,
        reason: offscreenProposal.reason,
        focus: offscreenProposal.focus,
        intensity: offscreenProposal.intensity,
        summary: offscreenProposal.summary,
        proposals: selectedUpdates,
      }));
      setOffscreenProposal(null);
      setSelectedOffscreenUpdateIndexes([]);
    } catch (error) {
      setCampaignError(error.message || 'Unable to apply offscreen updates.');
    } finally {
      setOffscreenLoading(false);
    }
  };

  if (campaignLoading && !campaignState) {
    return <LoadingState />;
  }
  if (!campaignState) {
    return (
      <CampaignLoadError
        message={requestErrorDetails(campaignError)?.message || ''}
        onRetry={loadActiveCampaign}
        retrying={campaignLoading}
      />
    );
  }

  const resourceNotices = resourceNoticesFromState(campaignState).slice(0, 1);
  const selectedProviderOption = providerOptions.find(option => option.id === provider);
  const sceneCount = currentScene ? splitScenes(currentScene.content).length - 1 : 0;
  return (
    <AppShell
      workspace={activeWorkspace}
      toast={(resourceToast || (activeWorkspace === 'play' && worldUpdateToast)) ? (
        <>
          <ResourceToast toast={resourceToast} />
          {activeWorkspace === 'play' && (
            <StateChangeToast
              updates={worldUpdateToast?.updates}
              describeUpdate={describeWorldUpdate}
              onDismiss={() => setWorldUpdateToast(null)}
            />
          )}
        </>
      ) : null}
      navigation={<WorkspaceNav activeWorkspace={activeWorkspace} onNavigate={navigateWorkspace} />}
    >
      <CharacterQuickView
        open={characterQuickViewOpen}
        actor={primarySheetActor}
        resourceUi={resourceUi}
        traitMax={selectedGameSystem?.ui?.traits?.max ?? selectedGameSystem?.sheet?.traitMax ?? 5}
        onClose={() => setCharacterQuickViewOpen(false)}
        onOpenFull={() => {
          setCharacterQuickViewOpen(false);
          setSelectedSheetActorId(primarySheetActor?.id || '');
          setCharacterSection('overview');
          navigateWorkspace('characters');
        }}
      />
      {!sheetMenuOpen && (
        <PowerDetailDialog
          power={selectedPowerDetail}
          rouseLabel={rouseLabel}
          rouseShortLabel={rouseShortLabel}
          loading={loading}
          pending={hasPendingRoll}
          onClose={() => setSelectedPowerDetail(null)}
          onActivate={activateSelectedPower}
        />
      )}
      {sheetMenuOpen && (
        <div ref={sheetMenuDialogRef} tabIndex="-1" className="fixed inset-0 z-40 flex items-center justify-center overflow-hidden bg-black/80 p-4 backdrop-blur-md" role="dialog" aria-modal="true" aria-label="Character sheet menu" onWheel={event => event.stopPropagation()}>
          <div className="flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-[1.75rem] border border-red-900/80 bg-zinc-950/95 shadow-2xl shadow-red-950/40">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-red-950/70 bg-gradient-to-r from-red-950/70 via-black to-black p-5">
              <div>
                <p className="text-xs uppercase tracking-[0.34em] text-red-300">Character Menu</p>
                <h2 className="mt-1 text-3xl font-black uppercase tracking-[0.12em] text-red-50">{selectedSheetActor?.name || 'No sheet selected'}</h2>
                <p className="mt-1 text-sm text-zinc-400">
                  {[selectedSheet?.identity?.clan, selectedSheet?.identity?.predatorType, selectedSheet?.identity?.generation ? `Gen ${selectedSheet.identity.generation}` : '', selectedSheet?.identity?.bloodPotency ? `BP ${selectedSheet.identity.bloodPotency}` : '']
                    .filter(Boolean)
                    .join(' / ') || 'Imported character data appears here.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => sheetImportInputRef.current?.click()} disabled={loading || campaignLoading || !campaignState?.campaign} className="rounded border border-red-500/60 bg-red-900/80 px-3 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                  Import JSON
                </button>
                <button type="button" onClick={() => { setSelectedPowerDetail(null); setSheetMenuOpen(false); }} className="rounded border border-zinc-600 bg-black px-3 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 hover:text-white">
                  Close
                </button>
              </div>
            </div>
            <div className="grid min-h-0 flex-1 overflow-hidden lg:grid-cols-[17rem_minmax(0,1fr)]">
              <aside className="min-h-0 overflow-y-auto overscroll-contain border-b border-red-950/70 bg-black/55 p-4 lg:border-b-0 lg:border-r">
                <p className="mb-3 text-xs uppercase tracking-[0.24em] text-zinc-500">Roster</p>
                <div className="space-y-2">
                  {sheetActors.map(actor => {
                    const sheet = actor.sheetSummary || {};
                    const selected = actor.id === selectedSheetActor?.id;
                    return (
                      <button
                        key={actor.id}
                        type="button"
                        onClick={() => { setSelectedSheetActorId(actor.id); setSheetMenuTab('overview'); setSelectedPowerDetail(null); }}
                        className={`w-full rounded-xl border p-3 text-left transition ${selected ? 'border-red-400 bg-red-950/70 text-white shadow-lg shadow-red-950/30' : 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-red-800 hover:bg-red-950/30'}`}
                      >
                        <span className="block font-semibold">{actor.name}</span>
                        <span className="mt-1 block text-xs text-zinc-500">{[actor.type, sheet.identity?.clan].filter(Boolean).join(' / ') || 'Actor'}</span>
                      </button>
                    );
                  })}
                  {sheetActors.length === 0 && <p className="rounded border border-zinc-800 bg-zinc-950/80 p-3 text-sm text-zinc-500">No imported sheets yet.</p>}
                </div>
              </aside>
              <section className="relative min-h-0 overflow-y-auto overscroll-contain p-5">
                <div className="mb-5 flex flex-wrap gap-2">
                  {[
                    ['overview', 'Overview'],
                    ['edit', 'Edit'],
                    ['traits', 'Attributes & Skills'],
                    ['powers', 'Disciplines'],
                    ['hooks', 'Hooks'],
                  ].map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => { setSheetMenuTab(tab); setSelectedPowerDetail(null); }}
                      className={`rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-[0.18em] transition ${sheetMenuTab === tab ? 'border-red-400 bg-red-800 text-white' : 'border-zinc-700 bg-black/60 text-zinc-400 hover:border-red-700 hover:text-zinc-100'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {sheetMenuTab === 'overview' && (
                  <div className="space-y-4">
                    <div className="grid gap-3 md:grid-cols-4">
                      <div className="rounded-xl border border-red-950/70 bg-black/60 p-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">{hungerUi.label}</p>
                        <p className="mt-1 text-2xl font-black text-amber-200">{selectedSheetActor?.resources?.hunger ?? '-'} / {hungerUi.max ?? 5}</p>
                      </div>
                      <div className="rounded-xl border border-red-950/70 bg-black/60 p-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">{healthUi.label}</p>
                        <p className="mt-1 text-2xl font-black">{formatDamagePair(selectedSheetActor?.resources, healthUi, 'superficialHealth', 'aggravatedHealth')}</p>
                        {selectedSheet?.limits?.maxHealth && <p className="text-xs text-zinc-500">Max {selectedSheet.limits.maxHealth}</p>}
                      </div>
                      <div className="rounded-xl border border-red-950/70 bg-black/60 p-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">{willpowerUi.label}</p>
                        <p className="mt-1 text-2xl font-black">{formatDamagePair(selectedSheetActor?.resources, willpowerUi, 'superficialWillpower', 'aggravatedWillpower')}</p>
                        {selectedSheet?.limits?.maxWillpower && <p className="text-xs text-zinc-500">Max {selectedSheet.limits.maxWillpower}</p>}
                      </div>
                      <div className="rounded-xl border border-red-950/70 bg-black/60 p-3">
                        <p className="text-xs uppercase tracking-[0.2em] text-zinc-500">{humanityUi.label}</p>
                        <p className="mt-1 text-2xl font-black">{selectedSheet?.identity?.humanity ?? '-'}</p>
                      </div>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                      <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                        <p className="text-xs uppercase tracking-[0.22em] text-red-300">Strong attributes</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {(selectedSheet?.topAttributes?.length ? selectedSheet.topAttributes : selectedAttributes.slice(0, 6)).map(trait => (
                            <div key={`overview-attribute-${trait.name}`} className="rounded-xl border border-red-950/60 bg-zinc-950/80 p-3">
                              <p className="text-sm font-semibold text-zinc-100">{trait.name}</p>
                              <p className="mt-1 text-xs uppercase tracking-[0.18em] text-red-300">Rating {trait.value}</p>
                            </div>
                          ))}
                          {!(selectedSheet?.topAttributes?.length || selectedAttributes.length) && <p className="text-zinc-500">No attributes imported yet.</p>}
                        </div>
                      </article>
                      <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                        <p className="text-xs uppercase tracking-[0.22em] text-red-300">Strong skills</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {(selectedSheet?.topSkills?.length ? selectedSheet.topSkills : selectedSkills.slice(0, 8)).map(trait => {
                            const specialties = specialtiesForSkill(selectedSheet?.specialties, trait.name);
                            return (
                              <div key={`overview-skill-${trait.name}`} className="rounded-xl border border-red-950/60 bg-zinc-950/80 p-3">
                                <p className="text-sm font-semibold text-zinc-100">{trait.name}</p>
                                <p className="mt-1 text-xs uppercase tracking-[0.18em] text-red-300">Rating {trait.value}</p>
                                {specialties.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-1">
                                    {specialties.map(specialty => <span key={`${trait.name}-${specialty.name}`} className="rounded-full border border-amber-700/70 bg-amber-950/40 px-2 py-0.5 text-[0.65rem] text-amber-100">{specialty.name} +1</span>)}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                          {!(selectedSheet?.topSkills?.length || selectedSkills.length) && <p className="text-zinc-500">No skills imported yet.</p>}
                        </div>
                      </article>
                    </div>
                  </div>
                )}
                {sheetMenuTab === 'edit' && (
                  <div className="space-y-4">
                    <section className="rounded-xl border border-red-950/70 bg-black/45 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs uppercase tracking-[0.22em] text-red-300">Editable sheet state</p>
                          <p className="mt-1 text-sm text-zinc-400">Session-facing values for {selectedSheetActor?.name || 'this character'}. Traits still come from JSON import for now.</p>
                        </div>
                        <button type="button" onClick={saveSelectedSheetState} disabled={loading || !selectedSheetActor?.id} className="rounded border border-red-500/70 bg-red-900 px-4 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                          Save sheet
                        </button>
                        <button type="button" onClick={requestMendSelectedHealth} disabled={loading || !selectedSheetActor?.id || !selectedSheetActor?.resources?.superficialHealth} className="rounded border border-amber-500/70 bg-amber-900/80 px-4 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-amber-50 hover:bg-amber-800 disabled:opacity-50">
                          Mend 1 {healthUi.shortLabel || healthUi.label}
                        </button>
                      </div>
                    </section>
                    <section className="grid gap-3 md:grid-cols-5">
                      {[
                        ['hunger', hungerUi.label, hungerUi.min ?? 0, hungerUi.max ?? 5],
                        ['superficialHealth', healthUi.superficialLabel || 'Health S', 0, selectedMaxHealth],
                        ['aggravatedHealth', healthUi.aggravatedLabel || 'Health A', 0, selectedMaxHealth],
                        ['superficialWillpower', willpowerUi.superficialLabel || 'Willpower S', 0, selectedMaxWillpower],
                        ['aggravatedWillpower', willpowerUi.aggravatedLabel || 'Willpower A', 0, selectedMaxWillpower],
                      ].map(([field, label, min, max]) => (
                        <label key={`sheet-edit-${field}`} className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                          {label}
                          <input
                            type="number"
                            min={min}
                            max={max}
                            value={sheetEditDraft[field]}
                            onChange={event => setSheetEditDraft(draft => ({ ...draft, [field]: event.target.value }))}
                            className="rounded bg-black p-2 text-base normal-case text-white"
                          />
                          <span className="text-[0.65rem] normal-case text-zinc-600">Max {max}</span>
                        </label>
                      ))}
                    </section>
                    <section className="grid gap-3 md:grid-cols-3">
                      {[
                        ['humanity', humanityUi.label, humanityUi.min ?? 0, humanityUi.max ?? 10],
                        ['stains', stainsUi.label, stainsUi.min ?? 0, stainsUi.max ?? 10],
                        ['experience', experienceUi.label, experienceUi.min ?? 0, experienceUi.max ?? 999],
                      ].map(([field, label, min, max]) => (
                        <label key={`sheet-edit-${field}`} className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                          {label}
                          <input
                            type="number"
                            min={min}
                            max={max}
                            value={sheetEditDraft[field]}
                            onChange={event => setSheetEditDraft(draft => ({ ...draft, [field]: event.target.value }))}
                            className="rounded bg-black p-2 text-base normal-case text-white"
                          />
                        </label>
                      ))}
                    </section>
                    <section className="grid gap-3 md:grid-cols-2">
                      <label className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                        Ambition
                        <input
                          value={sheetEditDraft.ambition}
                          onChange={event => setSheetEditDraft(draft => ({ ...draft, ambition: event.target.value }))}
                          className="rounded bg-black p-2 text-base normal-case text-white"
                        />
                      </label>
                      <label className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                        Desire
                        <input
                          value={sheetEditDraft.desire}
                          onChange={event => setSheetEditDraft(draft => ({ ...draft, desire: event.target.value }))}
                          className="rounded bg-black p-2 text-base normal-case text-white"
                        />
                      </label>
                    </section>
                    <section className="grid gap-3 md:grid-cols-2">
                      <label className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                        Character notes
                        <textarea
                          rows={5}
                          value={sheetEditDraft.notes}
                          onChange={event => setSheetEditDraft(draft => ({ ...draft, notes: event.target.value }))}
                          className="rounded bg-black p-2 text-base normal-case text-white"
                        />
                      </label>
                      <label className="grid gap-1 rounded-xl border border-zinc-800 bg-zinc-950/80 p-3 text-xs uppercase tracking-wide text-zinc-500">
                        Session notes
                        <textarea
                          rows={5}
                          value={sheetEditDraft.sessionNotes}
                          onChange={event => setSheetEditDraft(draft => ({ ...draft, sessionNotes: event.target.value }))}
                          className="rounded bg-black p-2 text-base normal-case text-white"
                        />
                      </label>
                    </section>
                  </div>
                )}
                {sheetMenuTab === 'traits' && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Attributes</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {selectedAttributes.map(trait => <p key={`${trait.name}-${trait.value}`} className="rounded border border-zinc-800 bg-zinc-950/80 px-3 py-2"><span className="text-zinc-400">{trait.name}</span> <span className="float-right font-semibold text-white">{trait.value}</span></p>)}
                      </div>
                    </article>
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Skills</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {selectedSkills.map(trait => {
                          const specialties = specialtiesForSkill(selectedSheet?.specialties, trait.name);
                          return (
                            <div key={`${trait.name}-${trait.value}`} className="rounded border border-zinc-800 bg-zinc-950/80 px-3 py-2">
                              <p><span className="text-zinc-400">{trait.name}</span> <span className="float-right font-semibold text-white">{trait.value}</span></p>
                              {specialties.length > 0 && (
                                <div className="mt-2 flex flex-wrap gap-1">
                                  {specialties.map(specialty => <span key={`${trait.name}-${specialty.name}`} className="rounded-full border border-amber-700/70 bg-amber-950/40 px-2 py-0.5 text-[0.65rem] text-amber-100">{specialty.name} +1 die</span>)}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {(selectedSheet?.specialties || []).length > 0 && <p className="mt-3 text-xs text-zinc-500">Specialties add +1 die when the roll falls within that specialty's domain.</p>}
                    </article>
                  </div>
                )}
                {sheetMenuTab === 'powers' && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Disciplines</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {(selectedSheet?.disciplines || []).map(discipline => (
                          <div key={`${discipline.name}-${discipline.value}`} className="rounded-xl border border-red-950/60 bg-zinc-950/80 p-3 shadow-inner shadow-red-950/10">
                            <p className="text-sm font-semibold text-zinc-100">{discipline.name}</p>
                            <p className="mt-1 text-xs uppercase tracking-[0.18em] text-red-300">Rating {discipline.value}</p>
                          </div>
                        ))}
                        {(selectedSheet?.disciplines || []).length === 0 && <p className="text-zinc-500">None imported.</p>}
                      </div>
                    </article>
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Powers & Rituals</p>
                      <div className="grid gap-2">
                        {selectedPowerCards.map(power => (
                          <button
                            key={`${power.name}-${power.discipline || power.detailType || ''}`}
                            type="button"
                            onClick={() => setSelectedPowerDetail(power)}
                            className="rounded-xl border border-red-950/60 bg-zinc-950/80 p-3 text-left shadow-inner shadow-red-950/10 transition hover:border-red-400 hover:bg-red-950/30"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <p className="font-semibold text-zinc-100">{power.name}</p>
                              <span className="rounded-full border border-red-900/70 bg-black/50 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">{power.detailType}</span>
                            </div>
                            {(power.discipline || power.type || power.level) && (
                              <p className="mt-1 text-xs text-zinc-500">
                                {[displayName(power.discipline), power.type, power.level ? `Level ${power.level}` : ''].filter(Boolean).join(' / ')}
                              </p>
                            )}
                            <p className="mt-2 text-xs text-zinc-400">{power.summary || 'Click for sheet details.'}</p>
                            <div className="mt-2 flex flex-wrap gap-1">
                              {power.dicePool && <span className="rounded-full border border-zinc-700 bg-black/50 px-2 py-0.5 text-[0.65rem] text-zinc-300">{power.dicePool}</span>}
                              {power.rouseChecks ? <span className="rounded-full border border-amber-700/70 bg-amber-950/50 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-amber-200">{power.rouseChecks} {rouseShortLabel}</span> : null}
                            </div>
                          </button>
                        ))}
                        {selectedPowerCards.length === 0 && <p className="text-zinc-500">None imported.</p>}
                      </div>
                    </article>
                  </div>
                )}
                {selectedPowerDetail && (
                  <div ref={sheetPowerDialogRef} tabIndex="-1" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={`${selectedPowerDetail.name} details`}>
                    <div className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-red-800/80 bg-zinc-950 p-5 shadow-2xl shadow-red-950/50">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs uppercase tracking-[0.28em] text-red-300">{selectedPowerDetail.detailType || 'Power'} details</p>
                          <h3 className="mt-1 text-2xl font-black text-red-50">{selectedPowerDetail.name}</h3>
                          <p className="mt-1 text-sm text-zinc-500">
                            {[displayName(selectedPowerDetail.discipline), selectedPowerDetail.level ? `Level ${selectedPowerDetail.level}` : '', selectedPowerDetail.requiredTime ? `Time ${selectedPowerDetail.requiredTime}` : ''].filter(Boolean).join(' / ')}
                          </p>
                        </div>
                        <button type="button" onClick={() => setSelectedPowerDetail(null)} className="rounded border border-zinc-600 bg-black px-3 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 hover:text-white">
                          Close
                        </button>
                        <button type="button" onClick={() => activateSelectedPower(selectedPowerDetail)} disabled={loading || hasPendingRoll} className="rounded border border-red-500/70 bg-red-900 px-3 py-2 text-sm font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                          Activate
                        </button>
                      </div>
                      <div className="mt-5 space-y-4">
                        <section className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                          <p className="text-xs uppercase tracking-[0.22em] text-red-300">Summary</p>
                          <p className="mt-2 text-zinc-200">{selectedPowerDetail.summary || selectedPowerDetail.description || 'No summary provided in the imported sheet.'}</p>
                        </section>
                        <div className="grid gap-3 md:grid-cols-2">
                          <section className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Dice pool</p>
                            <p className="mt-2 text-zinc-200">{selectedPowerDetail.dicePool || 'No listed dice pool; resolve from fiction or power text.'}</p>
                          </section>
                          <section className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Cost</p>
                            <p className="mt-2 text-zinc-200">{Number.isInteger(selectedPowerDetail.rouseChecks) ? `${selectedPowerDetail.rouseChecks} ${rouseLabel}${selectedPowerDetail.rouseChecks === 1 ? '' : 's'}` : `No listed ${rouseShortLabel} cost.`}</p>
                          </section>
                        </div>
                        {(selectedPowerDetail.ingredients || selectedPowerDetail.amalgamPrerequisites?.length > 0) && (
                          <section className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Requirements</p>
                            {selectedPowerDetail.ingredients && <p className="mt-2 text-zinc-200"><span className="text-zinc-500">Ingredients:</span> {selectedPowerDetail.ingredients}</p>}
                            {selectedPowerDetail.amalgamPrerequisites?.length > 0 && <p className="mt-2 text-zinc-200"><span className="text-zinc-500">Amalgam:</span> {selectedPowerDetail.amalgamPrerequisites.join(', ')}</p>}
                          </section>
                        )}
                      </div>
                    </div>
                  </div>
                )}
                {sheetMenuTab === 'hooks' && (
                  <div className="grid gap-4 md:grid-cols-2">
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Merits & Flaws</p>
                      <p><span className="text-zinc-500">Merits:</span> {compactPowerList(selectedSheet?.merits) || 'None imported.'}</p>
                      <p className="mt-2"><span className="text-zinc-500">Flaws:</span> {compactPowerList(selectedSheet?.flaws) || 'None imported.'}</p>
                    </article>
                    <article className="rounded-xl border border-zinc-800 bg-black/45 p-4">
                      <p className="mb-3 text-xs uppercase tracking-[0.22em] text-red-300">Story hooks</p>
                      <p><span className="text-zinc-500">Touchstones:</span> {(selectedSheet?.touchstones || []).map(item => item.name).filter(Boolean).join(' / ') || 'None imported.'}</p>
                      {selectedSheet?.identity?.ambition && <p className="mt-2"><span className="text-zinc-500">Ambition:</span> {selectedSheet.identity.ambition}</p>}
                      {selectedSheet?.identity?.desire && <p className="mt-2"><span className="text-zinc-500">Desire:</span> {selectedSheet.identity.desire}</p>}
                      {selectedSheetActor?.metadata?.sheetImportedAt && <p className="mt-3 text-xs text-zinc-500">Last imported: {selectedSheetActor.metadata.sheetImportedAt}</p>}
                    </article>
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      )}
      <CampaignHeader
        title={systemUi.chronicleTitle || 'Storyteller Chronicle'}
        campaignName={campaignState?.campaign?.name || 'Unavailable'}
        sessionTitle={campaignState?.activeSession?.title || 'No active session'}
        location={sceneLocation}
        campaignTime={campaignTimeLabel}
        resourceLabel={hungerUi.label}
        resourceValue={`${playerActor?.resources?.hunger ?? '-'} / ${hungerUi.max ?? 5}`}
        pressure={leadAgenda ? `${leadAgenda.name} ${leadAgenda.pressure}/6` : hudClock ? `${hudClock.name} ${hudClock.value ?? 0}/${hudClock.max ?? 6}` : 'Quiet'}
        summary={sceneSummary}
        compact={activeWorkspace === 'play'}
      />

      <WorkspaceGate active={activeWorkspace === 'settings'}>
        <WorkspaceHeader
          label="Campaign setup"
          title="Settings"
          description="Choose the game system, manage campaign files, and configure the Storyteller provider. These controls remain outside the live play flow."
        />
      <section className="mb-4 rounded-xl border border-red-950/60 bg-black/45 p-3 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Campaign controls">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">System menu</p>
            <p className="font-semibold">{campaignState?.campaign?.name || 'Unavailable'}</p>
            <p className="text-sm text-zinc-400">{selectedGameSystem?.label || campaignState?.campaign?.gamePackageId || 'Unknown system'} · {campaignState?.activeSession?.title || 'No active session'}</p>
            {campaignState?.campaign?.gamePackageLocked && (
              <p className="mt-1 text-xs text-amber-300/80">This campaign’s system is locked because play or system-specific data has begun.</p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label className="flex min-w-[16rem] flex-col gap-1 text-xs uppercase tracking-[0.18em] text-zinc-500">
              Game system
              <select
                value={campaignState?.campaign?.gamePackageId || selectedGameSystem?.id || ''}
                onChange={(event) => changeGameSystem(event.target.value)}
                disabled={campaignLoading || loading || gameSystems.length <= 1 || campaignState?.campaign?.gamePackageLocked}
                className="rounded border border-zinc-700 bg-zinc-950/90 px-3 py-2 text-sm normal-case tracking-normal text-zinc-100 hover:border-red-500 disabled:opacity-50"
              >
                {(gameSystems.length ? gameSystems : selectedGameSystem ? [selectedGameSystem] : []).map(system => (
                  <option key={system.id} value={system.id}>{system.label}</option>
                ))}
              </select>
            </label>
            <label className="flex min-w-[16rem] flex-col gap-1 text-xs uppercase tracking-[0.18em] text-zinc-500">
              New campaign system
              <select
                value={newCampaignGamePackageId || gameSystems[0]?.id || ''}
                onChange={(event) => setNewCampaignGamePackageId(event.target.value)}
                disabled={campaignLoading || loading || gameSystems.length === 0}
                className="rounded border border-zinc-700 bg-zinc-950/90 px-3 py-2 text-sm normal-case tracking-normal text-zinc-100 hover:border-red-500 disabled:opacity-50"
              >
                {gameSystems.map(system => <option key={system.id} value={system.id}>{system.label}</option>)}
              </select>
            </label>
            <button onClick={startNewSession} disabled={campaignLoading || loading || hasPendingReview} title="Starts a fresh session log while preserving campaign memory." className="rounded border border-zinc-700 bg-zinc-950/90 px-3 py-2 hover:border-red-500 hover:bg-red-950/70 disabled:opacity-50">New Session Log</button>
            <button onClick={handleExport} disabled={!campaignState || loading} className="rounded border border-zinc-700 bg-zinc-950/90 px-3 py-2 hover:border-red-500 hover:bg-red-950/70 disabled:opacity-50">Export</button>
            <button onClick={() => importInputRef.current?.click()} disabled={campaignLoading || loading} className="rounded border border-zinc-700 bg-zinc-950/90 px-3 py-2 hover:border-red-500 hover:bg-red-950/70 disabled:opacity-50">Import</button>
            <button onClick={startNewCampaign} disabled={campaignLoading || loading} className="rounded border border-red-500/70 bg-red-900/80 px-3 py-2 font-semibold hover:bg-red-700 disabled:opacity-50">New Campaign</button>
          </div>
        </div>
        <input ref={importInputRef} type="file" accept="application/json,.json" className="hidden" onChange={handleImport} />
      </section>
      <CampaignLibrary
        campaigns={campaignLibrary}
        selectedCampaignId={selectedCampaignId || campaignState?.campaign?.id}
        busy={campaignLoading || loading}
        onOpen={handleOpenCampaign}
        onArchive={handleArchiveCampaign}
        onExport={downloadCampaignExport}
      />
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'home'}>
        <WorkspaceHeader
          label="Campaign home"
          title="Resume the night"
          description="Start from the current scene, review immediate pressure, and choose where to continue managing the chronicle."
        />
      <section className="mb-4 overflow-hidden rounded-[1.5rem] border border-red-900/70 bg-gradient-to-br from-black/80 via-zinc-950/80 to-red-950/30 shadow-2xl shadow-red-950/20 backdrop-blur" aria-label="Campaign dashboard">
        <div className="border-b border-red-950/70 bg-black/35 p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.3em] text-red-300">Campaign dashboard</p>
              <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.12em] text-red-50">Resume the night</h2>
              <p className="mt-1 max-w-3xl text-sm text-zinc-400">
                A front-door view of the current scene, live pressure, prepared material, and consequences waiting to bite.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => navigateWorkspace('play')} className="rounded border border-red-500/70 bg-red-900 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700">
                Continue
              </button>
              <button type="button" onClick={handleGeneratePreviouslyOn} disabled={previouslyOnLoading || loading || !campaignState?.campaign} className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500 disabled:opacity-50">
                Previously On
              </button>
              <button type="button" onClick={handleGenerateSessionPrep} disabled={sessionPrepLoading || loading || !campaignState?.campaign} className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500 disabled:opacity-50">
                Tonight's Prep
              </button>
              <button type="button" onClick={openDirectorWorkspace} className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500">
                GM Tools
              </button>
              <button
                type="button"
                onClick={() => {
                  loadArchiveJournal();
                  setChronicleSection('timeline');
                  navigateWorkspace('chronicle');
                }}
                disabled={archiveLoading || !campaignState?.campaign}
                className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500 disabled:opacity-50"
              >
                Archive
              </button>
            </div>
          </div>
        </div>
        <div className="border-b border-red-950/70 bg-red-950/10 p-4">
          <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-red-300">Session launch</p>
              <p className="mt-1 text-sm leading-6 text-zinc-300">
                New Session starts a fresh chat for tonight while preserving campaign memory: characters, resources, facts, relationships, agendas, clocks, consequences, prep, and scene state all carry forward.
              </p>
              <div className="mt-3 grid gap-2 md:grid-cols-3">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Previously On</p>
                  <p className="mt-1 text-sm text-zinc-300">{previouslyOnReport?.markdown ? 'Ready for the table.' : 'Generate a short opener before play.'}</p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Tonight's Pressure</p>
                  <p className="mt-1 text-sm text-zinc-300">{leadAgenda ? `${leadAgenda.name} is active at ${leadAgenda.pressure ?? 0}/6.` : dashboardThreats[0] || 'No immediate pressure is pinned.'}</p>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Selected prep</p>
                  <p className="mt-1 text-sm text-zinc-300">{dashboardPlanningItems.length ? `${dashboardPlanningItems.length} active/planned item${dashboardPlanningItems.length === 1 ? '' : 's'} available.` : 'No active prep selected yet.'}</p>
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-2 lg:w-56">
              <button type="button" onClick={startNewSession} disabled={campaignLoading || loading || !campaignState?.campaign || hasPendingReview} className="rounded border border-red-500/70 bg-red-900 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                Start Fresh Session
              </button>
              <button type="button" onClick={handleGeneratePreviouslyOn} disabled={previouslyOnLoading || loading || !campaignState?.campaign} className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500 disabled:opacity-50">
                {previouslyOnLoading ? 'Writing...' : 'Generate Opener'}
              </button>
              <button type="button" onClick={handleGenerateSessionPrep} disabled={sessionPrepLoading || loading || !campaignState?.campaign} className="rounded border border-zinc-700 bg-zinc-950/80 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-500 disabled:opacity-50">
                {sessionPrepLoading ? 'Preparing...' : 'Prep Tonight'}
              </button>
            </div>
          </div>
          {(previouslyOnReport?.markdown || sessionPrepReport?.markdown) && (
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              {previouslyOnReport?.markdown && (
                <details className="rounded-lg border border-zinc-800 bg-black/45 p-3">
                  <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-red-200">Preview Previously On</summary>
                  <pre className="mt-3 max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-black bg-black/60 p-3 font-serif text-sm leading-relaxed text-zinc-100">{previouslyOnReport.markdown}</pre>
                </details>
              )}
              {sessionPrepReport?.markdown && (
                <details className="rounded-lg border border-zinc-800 bg-black/45 p-3">
                  <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-purple-200">Preview Tonight's Prep</summary>
                  <pre className="mt-3 max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-black bg-black/60 p-3 font-serif text-sm leading-relaxed text-zinc-100">{sessionPrepReport.markdown}</pre>
                </details>
              )}
            </div>
          )}
        </div>
        <div className="grid gap-3 p-4 xl:grid-cols-[1.2fr_1fr]">
          <article className="rounded-xl border border-red-950/70 bg-black/50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.22em] text-red-300">Current scene</p>
                <h3 className="mt-1 text-xl font-semibold text-red-50">{sceneLocation}</h3>
              </div>
              <p className="rounded-full border border-red-900/70 bg-red-950/50 px-3 py-1 text-xs uppercase tracking-[0.16em] text-red-100">{campaignState?.world?.currentTime || 'Time unknown'}</p>
            </div>
            <p className="mt-3 text-sm leading-6 text-zinc-300">{sceneSummary}</p>
            {(sceneUpdateBeats.length > 0 || dashboardThreats.length > 0 || dashboardQuestions.length > 0) && (
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Recent beats</p>
                  <ul className="mt-2 space-y-1 text-sm text-zinc-300">
                    {(sceneUpdateBeats.length ? sceneUpdateBeats : ['No recent beat recorded yet.']).map((beat, index) => <li key={`dashboard-beat-${index}`}>- {beat}</li>)}
                  </ul>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Threats</p>
                  <ul className="mt-2 space-y-1 text-sm text-zinc-300">
                    {(dashboardThreats.length ? dashboardThreats : ['No visible threat flagged.']).map((threat, index) => <li key={`dashboard-threat-${index}`}>- {threat}</li>)}
                  </ul>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                  <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Open questions</p>
                  <ul className="mt-2 space-y-1 text-sm text-zinc-300">
                    {(dashboardQuestions.length ? dashboardQuestions : ['The next move is open.']).map((question, index) => <li key={`dashboard-question-${index}`}>- {question}</li>)}
                  </ul>
                </div>
              </div>
            )}
          </article>

          <div className="grid gap-3">
            <article className="rounded-xl border border-red-950/70 bg-black/50 p-4">
              <p className="text-xs uppercase tracking-[0.22em] text-red-300">Tonight's pressure</p>
              <div className="mt-3 space-y-2">
                {dashboardAgendas.map(agenda => (
                  <div key={agenda.id || agenda.name} className="rounded-lg border border-red-900/60 bg-red-950/30 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-semibold text-red-50">{agenda.name}</p>
                      <span className="text-xs uppercase tracking-[0.14em] text-red-200">{agenda.pressure ?? 0}/6</span>
                    </div>
                    <p className="mt-1 text-sm text-zinc-400">{agenda.currentStep || agenda.goal || 'Active pressure is moving in the background.'}</p>
                  </div>
                ))}
                {dashboardClocks.map(clock => (
                  <div key={clock.id || clock.name} className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="font-semibold text-zinc-100">{clock.name}</p>
                      <span className="text-xs uppercase tracking-[0.14em] text-zinc-400">{clock.value ?? 0}/{clock.max ?? 6}</span>
                    </div>
                  </div>
                ))}
                {dashboardAgendas.length === 0 && dashboardClocks.length === 0 && <p className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-sm text-zinc-500">No active pressure is currently flagged.</p>}
              </div>
            </article>

            <article className="rounded-xl border border-red-950/70 bg-black/50 p-4">
              <p className="text-xs uppercase tracking-[0.22em] text-red-300">Prepared material</p>
              <div className="mt-3 space-y-2">
                {dashboardPlanningItems.map(item => (
                  <div key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-zinc-100">{item.title}</p>
                      <span className="rounded-full border border-red-900/60 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.14em] text-red-200">{item.kind}</span>
                      <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.14em] text-zinc-400">{item.status}</span>
                    </div>
                    {item.summary && <p className="mt-1 text-sm text-zinc-400">{item.summary}</p>}
                  </div>
                ))}
                {dashboardPlanningItems.length === 0 && <p className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-sm text-zinc-500">No active prep is pinned for tonight yet.</p>}
              </div>
            </article>
          </div>
        </div>

        <div className="border-t border-red-950/70 bg-black/35 p-4">
          <p className="text-xs uppercase tracking-[0.22em] text-red-300">Recent consequence trail</p>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {dashboardConsequences.map(entry => (
              <div key={entry.id} className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3">
                <p className="font-semibold text-zinc-100">{entry.title || entry.type || 'Consequence'}</p>
                <p className="mt-1 text-sm text-zinc-400">{entry.summary || entry.explanation || 'A recorded consequence is waiting in the world state.'}</p>
              </div>
            ))}
            {dashboardConsequences.length === 0 && <p className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-3 text-sm text-zinc-500">No consequences have been recorded yet.</p>}
          </div>
          <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Chronicle archive</p>
                <p className="mt-1 text-sm text-zinc-300">
                  {archiveSessions.length} session{archiveSessions.length === 1 ? '' : 's'} recorded
                  {archiveJournal?.session ? ` · viewing ${archiveJournal.session.title}` : ' · load a session to review its timeline'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  loadArchiveJournal();
                  setChronicleSection('timeline');
                  navigateWorkspace('chronicle');
                }}
                disabled={archiveLoading || !campaignState?.campaign}
                className="rounded border border-red-800/80 bg-red-950/60 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
              >
                {archiveLoading ? 'Loading...' : 'Open archive'}
              </button>
            </div>
          </div>
          <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Pinned campaign notes</p>
                <p className="mt-1 text-sm text-zinc-300">{dashboardNotes.length ? `${dashboardNotes.length} note${dashboardNotes.length === 1 ? '' : 's'} pinned for campaign operations.` : 'No pinned or player-facing notes yet.'}</p>
              </div>
              <button
                type="button"
                onClick={() => { setChronicleSection('notes'); navigateWorkspace('chronicle'); }}
                className="rounded border border-red-800/80 bg-red-950/60 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900"
              >
                Open notes
              </button>
            </div>
            {dashboardNotes.length > 0 && (
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {dashboardNotes.map(note => (
                  <article key={`dashboard-note-${note.id}`} className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-zinc-100">{note.title}</span>
                      {note.pinned && <span className="rounded-full border border-amber-500/60 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-amber-100">Pinned</span>}
                      <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-400">{note.visibility}</span>
                    </div>
                    {note.body && <p className="mt-1 line-clamp-2 text-zinc-400">{note.body}</p>}
                  </article>
                ))}
              </div>
            )}
          </div>
          <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Progression</p>
                <p className="mt-1 text-sm text-zinc-300">
                  {playerActor ? `${playerActor.name} XP: ${playerSheet?.identity?.experience ?? playerSheet?.editable?.experience ?? 0}` : 'No player-character sheet loaded.'}
                  {dashboardProgression.length ? ` · ${dashboardProgression.length} recent record${dashboardProgression.length === 1 ? '' : 's'}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateWorkspace('characters')}
                className="rounded border border-red-800/80 bg-red-950/60 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900"
              >
                Open XP
              </button>
            </div>
            {dashboardProgression.length > 0 && (
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {dashboardProgression.map(record => (
                  <article key={`dashboard-progression-${record.id}`} className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">
                    <p className="font-semibold text-zinc-100">{record.actor}: {record.kind} {record.amount} XP</p>
                    <p className="mt-1 line-clamp-2 text-zinc-400">{record.reason}{record.traitName ? ` · ${record.traitName}` : ''}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
          <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Relationship / location map</p>
                <p className="mt-1 text-sm text-zinc-300">
                  {relationshipOverviewRows.length} relationship memor{relationshipOverviewRows.length === 1 ? 'y' : 'ies'} · {locationOverviewRows.length} location view{locationOverviewRows.length === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateWorkspace('world')}
                className="rounded border border-red-800/80 bg-red-950/60 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900"
              >
                Open map
              </button>
            </div>
          </div>
        </div>
      </section>
      </WorkspaceGate>

      <RequestErrorNotice error={campaignError} />
      <RuntimeCostNotice summary={campaignState.costSummary} />

      <WorkspaceGate active={activeWorkspace === 'play'}>
        <WorkspaceHeader
          label="Live session"
          title="Play"
          description="Follow the fiction, resolve mechanics, and tell the Storyteller what your character attempts next."
        />
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'characters'}>
        <WorkspaceHeader
          label="Character records"
          title="Characters"
          description="Read the complete dossier, compare the roster, and manage advancement without losing campaign context."
        />
        <CharacterWorkspace
          actors={sheetActors}
          selectedActor={selectedSheetActor}
          section={characterSection}
          onSelectActor={actorId => {
            setSelectedSheetActorId(actorId);
            setSelectedPowerDetail(null);
            setProgressionFilter(filter => ({ ...filter, actorId }));
            setProgressionDraft(draft => ({ ...draft, actorId }));
          }}
          onSectionChange={section => {
            setCharacterSection(section);
            if (section === 'progression' && selectedSheetActor?.id) {
              setProgressionFilter(filter => ({ ...filter, actorId: selectedSheetActor.id }));
              setProgressionDraft(draft => ({ ...draft, actorId: selectedSheetActor.id }));
            }
          }}
          onEdit={() => {
            setSheetMenuTab('edit');
            setSelectedPowerDetail(null);
            setSheetMenuOpen(true);
          }}
          onImport={() => sheetImportInputRef.current?.click()}
          onOpenPower={setSelectedPowerDetail}
          disabled={loading || campaignLoading || !campaignState?.campaign}
          resourceUi={resourceUi}
          damageConfig={selectedGameSystem?.damage || {}}
          beastConfig={selectedGameSystem?.beast || null}
          traitMax={selectedGameSystem?.ui?.traits?.max ?? selectedGameSystem?.sheet?.traitMax ?? 5}
          progressionRecords={progressionRecords}
          specialtiesForSkill={specialtiesForSkill}
          effects={(campaignState?.world?.characterEffects || []).filter(effect => effect.actorId === selectedSheetActor?.id)}
          beastTriggers={campaignState?.world?.beastTriggers || []}
          effectDefinitions={campaignState?.world?.effectDefinitions || []}
          onCreateEffect={addCharacterEffect}
          onResolveEffect={closeCharacterEffect}
          onRecoverWillpower={recoverSelectedWillpower}
          onMendSuperficialHealth={requestMendSelectedHealth}
          onMendAggravatedHealth={mendSelectedAggravatedHealth}
          onApplyDamage={applySelectedDamage}
          onCreateBeastTrigger={raiseSelectedBeastTrigger}
          onResolveBeastTrigger={decideSelectedBeastTrigger}
          pendingMechanic={hasPendingRoll}
        />
        <input ref={sheetImportInputRef} type="file" accept="application/json,.json" className="hidden" onChange={handleSheetImport} />
      {characterSection === 'legacy' && playerActor && (
        <section id="character-sheet" className="mb-4 rounded-xl border border-red-950/70 bg-black/45 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Character dossier launcher">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.24em] text-red-300">Character dossier</p>
              <h2 className="text-xl font-semibold text-red-50">{playerActor.name}</h2>
              <p className="text-zinc-400">
                {[playerSheet?.identity?.clan, playerSheet?.identity?.predatorType, playerSheet?.identity?.generation ? `Gen ${playerSheet.identity.generation}` : '', playerSheet?.identity?.bloodPotency ? `BP ${playerSheet.identity.bloodPotency}` : '']
                  .filter(Boolean)
                  .join(' / ') || 'Import a sheet to populate the character menu.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="rounded border border-amber-900/70 bg-amber-950/40 px-3 py-2 text-amber-100">{hungerUi.shortLabel || hungerUi.label} {playerActor.resources?.hunger ?? '-'} / {hungerUi.max ?? 5}</p>
              <p className="rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-zinc-200">{healthUi.shortLabel || healthUi.label} {formatDamagePair(playerActor.resources, healthUi, 'superficialHealth', 'aggravatedHealth')}</p>
              <p className="rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-zinc-200">{willpowerUi.shortLabel || willpowerUi.label} {formatDamagePair(playerActor.resources, willpowerUi, 'superficialWillpower', 'aggravatedWillpower')}</p>
              <button
                type="button"
                onClick={() => { setSelectedSheetActorId(playerActor.id); setSheetMenuTab('overview'); setSelectedPowerDetail(null); setSheetMenuOpen(true); }}
                className="rounded border border-red-500/70 bg-red-900 px-4 py-2 font-semibold uppercase tracking-[0.16em] text-white shadow-md shadow-red-950/40 hover:bg-red-700"
              >
                Open Sheet
              </button>
            </div>
          </div>
        </section>
      )}

      {characterSection === 'legacy' && playerActor && (
        <section className="hidden" aria-hidden="true">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-red-300">Player character</p>
              <h2 className="text-xl font-semibold text-red-50">{playerActor.name}</h2>
              <p className="text-zinc-400">
                {[playerSheet?.identity?.clan, playerSheet?.identity?.predatorType, playerSheet?.identity?.generation ? `Gen ${playerSheet.identity.generation}` : '', playerSheet?.identity?.bloodPotency ? `BP ${playerSheet.identity.bloodPotency}` : '']
                  .filter(Boolean)
                  .join(' · ') || 'No imported sheet identity yet.'}
              </p>
            </div>
            <button onClick={() => sheetImportInputRef.current?.click()} disabled={loading || campaignLoading || !campaignState?.campaign} className="rounded bg-red-800 px-3 py-2 text-sm font-semibold hover:bg-red-700 disabled:opacity-50">
              {playerActor.metadata?.sheetImported ? 'Reimport sheet' : 'Import sheet'}
            </button>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-xs uppercase tracking-wide text-zinc-500">Hunger</p>
              <p className="text-lg font-semibold text-amber-200">{playerActor.resources?.hunger ?? '—'} / 5</p>
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-xs uppercase tracking-wide text-zinc-500">Health damage</p>
              <p className="text-lg font-semibold">{playerActor.resources ? `${playerActor.resources.superficialHealth}S / ${playerActor.resources.aggravatedHealth}A` : '—'}</p>
              {playerSheet?.limits?.maxHealth && <p className="text-xs text-zinc-500">Max {playerSheet.limits.maxHealth}</p>}
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-xs uppercase tracking-wide text-zinc-500">Willpower damage</p>
              <p className="text-lg font-semibold">{playerActor.resources ? `${playerActor.resources.superficialWillpower}S / ${playerActor.resources.aggravatedWillpower}A` : '—'}</p>
              {playerSheet?.limits?.maxWillpower && <p className="text-xs text-zinc-500">Max {playerSheet.limits.maxWillpower}</p>}
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-xs uppercase tracking-wide text-zinc-500">Humanity</p>
              <p className="text-lg font-semibold">{playerSheet?.identity?.humanity ?? '—'}</p>
            </div>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            <div className="rounded border border-zinc-800 bg-zinc-950/50 p-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Strong attributes</p>
              <p className="mt-1 text-zinc-200">{compactTraitList(playerSheet?.topAttributes) || compactTraitList((playerActor.traits || []).filter(trait => trait.category === 'attribute').slice(0, 6)) || 'No attributes imported yet.'}</p>
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/50 p-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Strong skills</p>
              <p className="mt-1 text-zinc-200">{compactTraitList(playerSheet?.topSkills) || compactTraitList((playerActor.traits || []).filter(trait => trait.category === 'skill').slice(0, 8)) || 'No skills imported yet.'}</p>
            </div>
          </div>
          <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/50 p-2">
            <summary className="cursor-pointer font-semibold text-zinc-200">Disciplines, powers, and hooks</summary>
            <div className="mt-2 space-y-2 text-zinc-300">
              <p><span className="text-zinc-500">Disciplines:</span> {compactTraitList(playerSheet?.disciplines) || 'None imported.'}</p>
              <p><span className="text-zinc-500">Powers:</span> {compactPowerList(playerSheet?.powers) || 'None imported.'}</p>
              <p><span className="text-zinc-500">Rituals:</span> {compactPowerList(playerSheet?.rituals) || 'None imported.'}</p>
              <p><span className="text-zinc-500">Merits:</span> {compactPowerList(playerSheet?.merits) || 'None imported.'}</p>
              <p><span className="text-zinc-500">Flaws:</span> {compactPowerList(playerSheet?.flaws) || 'None imported.'}</p>
              <p><span className="text-zinc-500">Touchstones:</span> {(playerSheet?.touchstones || []).map(item => item.name).filter(Boolean).join(' · ') || 'None imported.'}</p>
              {playerSheet?.identity?.ambition && <p><span className="text-zinc-500">Ambition:</span> {playerSheet.identity.ambition}</p>}
              {playerSheet?.identity?.desire && <p><span className="text-zinc-500">Desire:</span> {playerSheet.identity.desire}</p>}
              {playerActor.metadata?.sheetImportedAt && <p className="text-xs text-zinc-500">Last imported: {playerActor.metadata.sheetImportedAt}</p>}
            </div>
          </details>
          {coterieSheetActors.length > 0 && (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/50 p-2">
              <summary className="cursor-pointer font-semibold text-zinc-200">Imported coterie and NPC sheets</summary>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                {coterieSheetActors.map(actor => {
                  const sheet = actor.sheetSummary || {};
                  return (
                    <article key={actor.id} className="rounded border border-zinc-800 bg-zinc-900/70 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-zinc-100">{actor.name}</p>
                          <p className="text-xs text-zinc-500">
                            {[actor.type, sheet.identity?.clan, sheet.identity?.predatorType].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        {actor.resources && <p className="text-xs text-amber-200">{hungerUi.shortLabel || hungerUi.label} {actor.resources.hunger}</p>}
                      </div>
                      <p className="mt-2 text-xs text-zinc-400">
                        <span className="text-zinc-500">Top traits:</span> {compactTraitList([...(sheet.topAttributes || []).slice(0, 3), ...(sheet.topSkills || []).slice(0, 4)]) || 'No traits imported.'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        <span className="text-zinc-500">Powers:</span> {compactPowerList(sheet.powers) || compactPowerList(sheet.rituals) || 'None imported.'}
                      </p>
                      {actor.metadata?.sheetImportedAt && <p className="mt-1 text-[0.7rem] text-zinc-600">Imported {actor.metadata.sheetImportedAt}</p>}
                    </article>
                  );
                })}
              </div>
            </details>
          )}
          <input ref={sheetImportInputRef} type="file" accept="application/json,.json" className="hidden" onChange={handleSheetImport} />
        </section>
      )}
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'play'}>
      {!hasPendingRoll && (
      <details id="dice-console" className="mb-4 rounded-xl border border-red-950/70 bg-black/50 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur">
        <summary className="cursor-pointer font-semibold">Roll builder & manual roll</summary>
        <p className="mt-2 text-zinc-400">Build a sheet-based pool, then roll your physical dice. {hungerDiceLabel} stay separate when the active system uses them.</p>
        <section className="mt-3 rounded-xl border border-red-950/70 bg-zinc-950/70 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-red-300">Sheet roll builder</p>
              <p className="mt-1 text-xs text-zinc-500">Attribute + Skill, optional specialty, modifier, and difficulty.</p>
            </div>
            {rollBuilderTotal !== null && (
              <div className="rounded border border-amber-900/70 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
                Pool {rollBuilderTotal}: {rollBuilderNormalDice} {normalDiceLabel} / {rollBuilderHungerDice} {hungerDiceLabel}
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Actor
              <select
                value={rollBuilderActor?.id || ''}
                onChange={event => {
                  const nextActor = sheetActors.find(actor => actor.id === event.target.value);
                  const attrs = (nextActor?.traits || []).filter(trait => trait.category === 'attribute').sort((a, b) => a.name.localeCompare(b.name));
                  const skills = (nextActor?.traits || []).filter(trait => trait.category === 'skill').sort((a, b) => a.name.localeCompare(b.name));
                  setRollBuilderDraft(draft => ({
                    ...draft,
                    actorId: event.target.value,
                    attribute: attrs[0]?.name || '',
                    skill: skills[0]?.name || '',
                    specialtyName: '',
                    specialtyApplies: false,
                    ownership: nextActor?.type === 'player-character' ? 'player_physical' : 'server',
                  }));
                }}
                className="rounded bg-black p-2 text-base normal-case text-white"
              >
                {sheetActors.map(actor => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Attribute
              <select value={rollBuilderDraft.attribute} onChange={event => setRollBuilderDraft(draft => ({ ...draft, attribute: event.target.value }))} className="rounded bg-black p-2 text-base normal-case text-white">
                {rollBuilderAttributes.map(trait => <option key={trait.name} value={trait.name}>{trait.name} {trait.value}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Skill
              <select value={rollBuilderDraft.skill} onChange={event => setRollBuilderDraft(draft => ({ ...draft, skill: event.target.value, specialtyName: '', specialtyApplies: false }))} className="rounded bg-black p-2 text-base normal-case text-white">
                {rollBuilderSkills.map(trait => <option key={trait.name} value={trait.name}>{trait.name} {trait.value}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Label
              <input value={rollBuilderDraft.label} onChange={event => setRollBuilderDraft(draft => ({ ...draft, label: event.target.value }))} placeholder={`${rollBuilderDraft.attribute || 'Attribute'} + ${rollBuilderDraft.skill || 'Skill'}`} className="rounded bg-black p-2 text-base normal-case text-white" />
            </label>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-[1.2fr_8rem_8rem_12rem_auto]">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Specialty
              <select
                value={rollBuilderDraft.specialtyName}
                onChange={event => setRollBuilderDraft(draft => ({ ...draft, specialtyName: event.target.value, specialtyApplies: Boolean(event.target.value) }))}
                className="rounded bg-black p-2 text-base normal-case text-white"
              >
                <option value="">No specialty</option>
                {rollBuilderSpecialties.map(specialty => <option key={specialty.name} value={specialty.name}>{specialty.name} (+1)</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Modifier
              <input type="number" min="-10" max="10" value={rollBuilderDraft.modifier} onChange={event => setRollBuilderDraft(draft => ({ ...draft, modifier: event.target.value }))} className="rounded bg-black p-2 text-base normal-case text-white" />
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Difficulty
              <input type="number" min="1" max="10" value={rollBuilderDraft.difficulty} onChange={event => setRollBuilderDraft(draft => ({ ...draft, difficulty: event.target.value }))} placeholder="optional" className="rounded bg-black p-2 text-base normal-case text-white" />
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Roll mode
              <select
                value={rollBuilderCanAutoResolve ? rollBuilderDraft.ownership : 'player_physical'}
                onChange={event => setRollBuilderDraft(draft => ({ ...draft, ownership: event.target.value }))}
                disabled={!rollBuilderCanAutoResolve}
                className="rounded bg-black p-2 text-base normal-case text-white disabled:opacity-60"
              >
                <option value="player_physical">Physical/manual</option>
                <option value="server">Auto-resolve NPC</option>
              </select>
            </label>
            <button type="button" onClick={createRollFromBuilder} disabled={loading || !rollBuilderActor || rollBuilderTotal === null} className="self-end rounded bg-red-800 px-3 py-2 font-semibold hover:bg-red-700 disabled:opacity-50">
              {rollBuilderCanAutoResolve && rollBuilderDraft.ownership === 'server' ? 'Roll NPC' : 'Create roll'}
            </button>
          </div>
          {rollBuilderTotal !== null && (
            <p className="mt-2 text-xs text-zinc-500">
              Breakdown: {rollBuilderAttribute?.name} {rollBuilderAttribute?.value} + {rollBuilderSkill?.name} {rollBuilderSkill?.value}
              {rollBuilderDraft.specialtyApplies ? ' + specialty 1' : ''}
              {rollBuilderModifier ? ` ${rollBuilderModifier > 0 ? '+' : ''}${rollBuilderModifier} modifier` : ''}
              {rollBuilderStateModifiers.map(modifier => (
                <span key={`${modifier.effectId}-${modifier.scope}-${modifier.value}`}>
                  {' '}{modifier.value > 0 ? '+' : ''}{modifier.value} {modifier.effectName}
                </span>
              ))}
              {rollBuilderHunger ? `; ${hungerUi.label} ${rollBuilderHunger} converts ${rollBuilderHungerDice} dice.` : `; no ${hungerDiceLabel} for this actor.`}
              {!rollBuilderCanAutoResolve ? ' Player-character rolls remain physical.' : ''}
            </p>
          )}
        </section>
        <section className="mt-3 rounded-xl border border-amber-900/70 bg-amber-950/20 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-amber-200">{rouseUi.manualTitle || `Manual ${rouseLabel}`}</p>
              <p className="mt-1 text-xs text-zinc-500">{rouseUi.manualDescription || `Use this for any table-called ${rouseLabel}.`}</p>
            </div>
            <button
              type="button"
              onClick={createManualRouseCheck}
              disabled={loading || hasPendingRoll || !manualRouseDraft.actorId}
              className="rounded bg-amber-800 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-amber-50 hover:bg-amber-700 disabled:opacity-50"
            >
              Create {rouseLabel}
            </button>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-3">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Actor
              <select
                value={manualRouseDraft.actorId}
                onChange={event => setManualRouseDraft(draft => ({ ...draft, actorId: event.target.value }))}
                className="rounded bg-black p-2 text-base normal-case text-white"
              >
                {sheetActors.map(actor => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Label
              <input
                value={manualRouseDraft.label}
                onChange={event => setManualRouseDraft(draft => ({ ...draft, label: event.target.value }))}
                placeholder="Blush of Life"
                className="rounded bg-black p-2 text-base normal-case text-white"
              />
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Reason
              <input
                value={manualRouseDraft.reason}
                onChange={event => setManualRouseDraft(draft => ({ ...draft, reason: event.target.value }))}
                placeholder={`Blush of Life requires a ${rouseLabel}.`}
                className="rounded bg-black p-2 text-base normal-case text-white"
              />
            </label>
          </div>
        </section>
        <p className="mt-4 text-zinc-400">Direct entry fallback: if you already rolled without creating a request, enter the dice faces here.</p>
        <div className="mt-3 grid gap-2 md:grid-cols-3">
          <input value={rollNormal} onChange={event => setRollNormal(event.target.value)} disabled={loading} placeholder="Normal: 10, 8, 6" className="rounded bg-zinc-900 p-2 disabled:opacity-50" />
          <input value={rollHunger} onChange={event => setRollHunger(event.target.value)} disabled={loading} placeholder="Hunger: 10, 2" className="rounded bg-zinc-900 p-2 disabled:opacity-50" />
          <input value={rollDifficulty} onChange={event => setRollDifficulty(event.target.value)} disabled={loading} placeholder="Difficulty (optional)" className="rounded bg-zinc-900 p-2 disabled:opacity-50" />
        </div>
        <button onClick={submitPhysicalRoll} disabled={loading} className="mt-3 rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Record physical roll</button>
        {rollResult && <p className="mt-3 text-zinc-200">{rollResult.kind === 'rouse_check' ? `Rouse check ${rollResult.outcome}${rollResult.hungerDelta ? ' · Hunger +1' : ' · Hunger unchanged'}` : `${rollResult.successes} successes · ${rollResult.outcome.replace('_', ' ')}${rollResult.margin !== null ? ` · margin ${rollResult.margin}` : ''}`}</p>}
      </details>
      )}

      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'chronicle'}>
        <WorkspaceHeader
          label="Campaign memory"
          title="Chronicle"
          description="Review session history, preserve important notes, and trace the consequences that shaped the campaign."
        />
        <ChronicleWorkspace
          section={chronicleSection}
          onSectionChange={setChronicleSection}
          sessions={archiveSessions}
          selectedSession={selectedArchiveSession}
          onSelectSession={sessionId => {
            setArchiveSessionId(sessionId);
            setArchiveJournal(null);
          }}
          onLoadSession={loadArchiveJournal}
          archiveLoading={archiveLoading}
          journal={archiveJournal}
          highlights={archiveHighlights}
          timeline={archiveTimeline}
          filteredTimeline={filteredArchiveTimeline}
          archiveFilter={archiveFilter}
          archiveKindOptions={archiveKindOptions}
          onArchiveFilterChange={setArchiveFilter}
          onOpenDirector={openDirectorWorkspace}
          notes={filteredCampaignNotes}
          allNotesCount={campaignNotes.length}
          noteFilter={campaignNoteFilter}
          noteCategories={campaignNoteCategoryOptions}
          onNoteFilterChange={setCampaignNoteFilter}
          noteDraft={campaignNoteDraft}
          onNoteDraftChange={setCampaignNoteDraft}
          onNewNote={() => setCampaignNoteDraft(emptyCampaignNoteDraft)}
          onSaveNote={() => saveCampaignNote()}
          onEditNote={note => setCampaignNoteDraft(campaignNoteToDraft(note))}
          onPinNote={note => saveCampaignNote(campaignNoteToDraft(note), { pinned: !note.pinned })}
          onArchiveNote={note => saveCampaignNote(campaignNoteToDraft(note), { status: note.status === 'archived' ? 'active' : 'archived' })}
          reports={[
            {
              id: 'journal',
              kicker: 'After the session',
              title: 'Chronicle Journal',
              description: 'A lasting account of the session, its major beats, and the state carried into the next night.',
              value: afterActionReport,
              loading: afterActionLoading,
              onGenerate: handleGenerateAfterActionReport,
              onDownload: () => downloadAfterActionReport(),
            },
            {
              id: 'previously-on',
              kicker: 'Before play',
              title: 'Previously On',
              description: 'A concise player-facing opener that restores context without replaying the entire archive.',
              value: previouslyOnReport,
              loading: previouslyOnLoading,
              onGenerate: handleGeneratePreviouslyOn,
              onDownload: () => downloadPreviouslyOn(),
            },
            {
              id: 'session-prep',
              kicker: 'Storyteller preparation',
              title: "Tonight's Prep",
              description: 'A flexible brief assembled from live world state, pressure, consequences, and prepared material.',
              value: sessionPrepReport,
              loading: sessionPrepLoading,
              onGenerate: handleGenerateSessionPrep,
              onDownload: () => downloadSessionPrep(),
            },
          ]}
          afterActionIncludeMechanics={afterActionIncludeMechanics}
          onAfterActionMechanicsChange={setAfterActionIncludeMechanics}
          consequences={filteredConsequenceTrail}
          allConsequencesCount={consequenceTrail.length}
          consequenceFilter={consequenceFilter}
          consequenceEntityOptions={consequenceEntityOptions}
          consequenceCategoryOptions={consequenceCategoryOptions}
          onConsequenceFilterChange={setConsequenceFilter}
          disabled={loading || !campaignState?.campaign}
        />
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'chronicle' && chronicleSection === 'legacy'}>
        <WorkspaceHeader
          label="Campaign memory"
          title="Chronicle"
          description="Review session history, preserve important notes, and find the consequences that shaped the campaign."
        />
      <section id="campaign-notes" className="mb-4 rounded-[1.5rem] border border-red-950/70 bg-black/50 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Campaign notes">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-red-300">Campaign notes</p>
            <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.12em] text-red-50">Between-session memory</h2>
            <p className="mt-1 max-w-3xl text-zinc-400">
              Track reminders, unresolved hooks, GM-only thoughts, player-facing notes, and long-term campaign maintenance without turning them into forced scenes.
            </p>
          </div>
          <span className="rounded-full border border-red-900/70 bg-red-950/40 px-3 py-1 text-xs uppercase tracking-[0.16em] text-red-200">
            {filteredCampaignNotes.length}/{campaignNotes.length} notes
          </span>
        </div>

        <div className="mt-4 grid gap-3 xl:grid-cols-[1fr_22rem]">
          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="grid gap-2 md:grid-cols-[1fr_1fr_1fr_1.4fr_auto]">
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Category
                <select value={campaignNoteFilter.category} onChange={event => setCampaignNoteFilter(filter => ({ ...filter, category: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  <option value="">All categories</option>
                  {campaignNoteCategoryOptions.map(category => <option key={category} value={category}>{category.replace(/_/g, ' ')}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Visibility
                <select value={campaignNoteFilter.visibility} onChange={event => setCampaignNoteFilter(filter => ({ ...filter, visibility: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  <option value="">All</option>
                  <option value="player">Player</option>
                  <option value="gm">GM</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Status
                <select value={campaignNoteFilter.status} onChange={event => setCampaignNoteFilter(filter => ({ ...filter, status: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  <option value="">All</option>
                  <option value="active">Active</option>
                  <option value="archived">Archived</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Search
                <input value={campaignNoteFilter.query} onChange={event => setCampaignNoteFilter(filter => ({ ...filter, query: event.target.value }))} placeholder="Search notes, entities, hooks..." className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <button type="button" onClick={() => setCampaignNoteFilter({ category: '', visibility: '', status: 'active', query: '' })} className="self-end rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400">
                Clear
              </button>
            </div>

            <div className="mt-3 grid gap-2">
              {filteredCampaignNotes.map(note => (
                <article key={note.id} className={`rounded-xl border p-3 ${note.status === 'archived' ? 'border-zinc-800 bg-zinc-950/50 text-zinc-500' : note.pinned ? 'border-amber-800/80 bg-amber-950/20 text-amber-50' : 'border-zinc-800 bg-black/35 text-zinc-300'}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-zinc-100">{note.title}</h3>
                        {note.pinned && <span className="rounded-full border border-amber-500/60 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-amber-100">Pinned</span>}
                        <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-400">{note.category}</span>
                        <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-400">{note.visibility}</span>
                        {note.status === 'archived' && <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-400">Archived</span>}
                      </div>
                      {note.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">{note.body}</p>}
                      {note.relatedEntities?.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {note.relatedEntities.map(entity => <span key={`${note.id}-${entity}`} className="rounded-full border border-red-900/60 bg-red-950/30 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.12em] text-red-100">{entity}</span>)}
                        </div>
                      )}
                      <p className="mt-2 text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">Updated {compactDateTime(note.updatedAt)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={() => setCampaignNoteDraft(campaignNoteToDraft(note))} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-zinc-100 hover:border-red-400">Edit</button>
                      <button type="button" onClick={() => saveCampaignNote(campaignNoteToDraft(note), { pinned: !note.pinned })} disabled={loading} className="rounded border border-amber-700/70 bg-black/30 px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-amber-100 hover:bg-amber-950/40 disabled:opacity-50">{note.pinned ? 'Unpin' : 'Pin'}</button>
                      <button type="button" onClick={() => saveCampaignNote(campaignNoteToDraft(note), { status: note.status === 'archived' ? 'active' : 'archived' })} disabled={loading} className="rounded border border-zinc-700 bg-black/30 px-2 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-zinc-200 hover:bg-zinc-900 disabled:opacity-50">{note.status === 'archived' ? 'Restore' : 'Archive'}</button>
                    </div>
                  </div>
                </article>
              ))}
              {filteredCampaignNotes.length === 0 && (
                <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">No matching campaign notes yet.</p>
              )}
            </div>
          </section>

          <aside className="rounded-xl border border-red-950/70 bg-zinc-950/70 p-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.22em] text-red-300">{campaignNoteDraft.id ? 'Edit note' : 'New note'}</p>
                <p className="mt-1 text-xs text-zinc-500">Notes are operational memory. Pin important ones to the dashboard.</p>
              </div>
              {campaignNoteDraft.id && <button type="button" onClick={() => setCampaignNoteDraft(emptyCampaignNoteDraft)} className="rounded border border-zinc-700 bg-black px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-200 hover:border-red-400">New</button>}
            </div>
            <div className="mt-3 grid gap-2">
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Title
                <input value={campaignNoteDraft.title} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, title: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Body
                <textarea rows={6} value={campaignNoteDraft.body} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, body: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-1">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Category
                  <select value={campaignNoteDraft.category} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, category: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                    {campaignNoteCategoryOptions.map(category => <option key={category} value={category}>{category.replace(/_/g, ' ')}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Visibility
                  <select value={campaignNoteDraft.visibility} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                    <option value="gm">GM</option>
                    <option value="player">Player</option>
                  </select>
                </label>
              </div>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Related entities, one per line
                <textarea rows={3} value={campaignNoteDraft.relatedEntitiesText} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, relatedEntitiesText: event.target.value }))} placeholder={'Ellis\nAna\nEvidence Containment'} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <div className="flex flex-wrap gap-2">
                <label className="flex items-center gap-2 rounded border border-zinc-800 bg-black/45 px-3 py-2 text-xs text-zinc-300">
                  <input type="checkbox" checked={campaignNoteDraft.pinned} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, pinned: event.target.checked }))} className="accent-red-700" />
                  Pin to dashboard
                </label>
                <label className="grid flex-1 gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Status
                  <select value={campaignNoteDraft.status} onChange={event => setCampaignNoteDraft(draft => ({ ...draft, status: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                    <option value="active">Active</option>
                    <option value="archived">Archived</option>
                  </select>
                </label>
              </div>
              <button type="button" onClick={() => saveCampaignNote()} disabled={loading || !campaignState?.campaign} className="rounded border border-red-500/70 bg-red-900 px-4 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                {campaignNoteDraft.id ? 'Save note' : 'Create note'}
              </button>
            </div>
          </aside>
        </div>
      </section>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'characters' && characterSection === 'progression'}>
      <section id="character-progression" className="mb-4 rounded-[1.5rem] border border-red-950/70 bg-black/50 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Character progression">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-red-300">Character progression</p>
            <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.12em] text-red-50">XP ledger</h2>
            <p className="mt-1 max-w-3xl text-zinc-400">
              Award and spend XP with an audit trail. Spending XP records the purchase intent and updates current XP, but trait dots still require a deliberate sheet edit/import.
            </p>
          </div>
          <span className="rounded-full border border-red-900/70 bg-red-950/40 px-3 py-1 text-xs uppercase tracking-[0.16em] text-red-200">
            {filteredProgressionRecords.length}/{progressionRecords.length} records
          </span>
        </div>

        <div className="mt-4 grid gap-3 xl:grid-cols-[1fr_22rem]">
          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="grid gap-2 md:grid-cols-[1fr_1fr_1.4fr_auto]">
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Character
                <select value={progressionFilter.actorId} onChange={event => setProgressionFilter(filter => ({ ...filter, actorId: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  <option value="">All characters</option>
                  {progressionActorOptions.map(actor => <option key={actor.id} value={actor.id}>{actor.name}</option>)}
                </select>
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Kind
                <select value={progressionFilter.kind} onChange={event => setProgressionFilter(filter => ({ ...filter, kind: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  <option value="">All</option>
                  <option value="award">Award</option>
                  <option value="spend">Spend</option>
                  <option value="adjust">Adjust</option>
                </select>
              </label>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Search
                <input value={progressionFilter.query} onChange={event => setProgressionFilter(filter => ({ ...filter, query: event.target.value }))} placeholder="Search reason, trait, notes..." className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <button type="button" onClick={() => setProgressionFilter({ actorId: '', kind: '', query: '' })} className="self-end rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400">
                Clear
              </button>
            </div>

            <div className="mt-3 grid gap-2">
              {filteredProgressionRecords.map(record => (
                <article key={record.id} className={`rounded-xl border p-3 ${record.kind === 'spend' ? 'border-purple-800/80 bg-purple-950/20' : record.kind === 'adjust' ? 'border-amber-800/80 bg-amber-950/20' : 'border-emerald-800/80 bg-emerald-950/20'}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-zinc-100">{record.actor || 'Character'} · {record.kind} {record.amount} XP</h3>
                        {record.traitName && <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-300">{record.traitName}</span>}
                        {record.traitCategory && <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-400">{record.traitCategory}</span>}
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-zinc-300">{record.reason}</p>
                      {(Number.isInteger(record.fromValue) || Number.isInteger(record.toValue)) && (
                        <p className="mt-1 text-xs text-zinc-500">Rating: {record.fromValue ?? '?'} → {record.toValue ?? '?'}</p>
                      )}
                      {record.notes && <p className="mt-2 rounded border border-zinc-800 bg-black/30 p-2 text-xs text-zinc-400">{record.notes}</p>}
                    </div>
                    <span className="text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">{compactDateTime(record.createdAt)}</span>
                  </div>
                </article>
              ))}
              {filteredProgressionRecords.length === 0 && (
                <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">No matching progression records yet.</p>
              )}
            </div>
          </section>

          <aside className="rounded-xl border border-red-950/70 bg-zinc-950/70 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Record progression</p>
            <p className="mt-1 text-xs text-zinc-500">Use awards after sessions, spends for purchases, and adjustments for corrections.</p>
            <div className="mt-3 grid gap-2">
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Character
                <select value={selectedProgressionActor?.id || ''} onChange={event => setProgressionDraft(draft => ({ ...draft, actorId: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                  {progressionActorOptions.map(actor => <option key={actor.id} value={actor.id}>{actor.name} · XP {actor.sheetSummary?.identity?.experience ?? actor.sheetSummary?.editable?.experience ?? 0}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Kind
                  <select value={progressionDraft.kind} onChange={event => setProgressionDraft(draft => ({ ...draft, kind: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100">
                    <option value="award">Award</option>
                    <option value="spend">Spend</option>
                    <option value="adjust">Adjust</option>
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  XP
                  <input type="number" min="0" max="999" value={progressionDraft.amount} onChange={event => setProgressionDraft(draft => ({ ...draft, amount: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
                </label>
              </div>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Reason
                <input value={progressionDraft.reason} onChange={event => setProgressionDraft(draft => ({ ...draft, reason: event.target.value }))} placeholder="Session award, Auspex purchase, correction..." className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Trait type
                  <input value={progressionDraft.traitCategory} onChange={event => setProgressionDraft(draft => ({ ...draft, traitCategory: event.target.value }))} placeholder="Skill, Discipline..." className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Trait name
                  <input value={progressionDraft.traitName} onChange={event => setProgressionDraft(draft => ({ ...draft, traitName: event.target.value }))} placeholder="Auspex, Persuasion..." className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  From
                  <input type="number" min="0" max="10" value={progressionDraft.fromValue} onChange={event => setProgressionDraft(draft => ({ ...draft, fromValue: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  To
                  <input type="number" min="0" max="10" value={progressionDraft.toValue} onChange={event => setProgressionDraft(draft => ({ ...draft, toValue: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
                </label>
              </div>
              <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Notes
                <textarea rows={4} value={progressionDraft.notes} onChange={event => setProgressionDraft(draft => ({ ...draft, notes: event.target.value }))} className="rounded bg-black p-2 text-sm normal-case text-zinc-100" />
              </label>
              <button type="button" onClick={saveProgressionRecord} disabled={loading || !campaignState?.campaign || !selectedProgressionActor?.id} className="rounded border border-red-500/70 bg-red-900 px-4 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-white hover:bg-red-700 disabled:opacity-50">
                Record XP
              </button>
            </div>
          </aside>
        </div>
      </section>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'world'}>
        <WorkspaceHeader
          label="Living campaign"
          title="World"
          description="Understand what is true now: the active scene, relationships, locations, factions, facts, and pressure moving through the campaign."
        />
        <WorldWorkspace
          scene={sceneState}
          relationshipMemories={relationshipOverviewRows}
          relationships={campaignState?.world?.relationships || []}
          locations={locationOverviewRows}
          entities={dossierEntities}
          facts={campaignState?.world?.facts || []}
          knowledge={campaignState?.world?.knowledge || []}
          agendas={campaignState?.world?.agendas || []}
          clocks={campaignState?.world?.clocks || []}
          consequences={consequenceTrail}
          onOpenDirector={openDirectorWorkspace}
        />
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'world' && chronicleSection === 'legacy'}>
        <WorkspaceHeader
          label="Living campaign"
          title="World"
          description="See the relationships, locations, participants, and connected campaign material that define the current world state."
        />
      <section id="world-overview" className="mb-4 rounded-[1.5rem] border border-red-950/70 bg-black/50 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Relationship and location overview">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-red-300">World overview</p>
            <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.12em] text-red-50">Relationships and places</h2>
            <p className="mt-1 max-w-3xl text-zinc-400">
              A readable campaign map: who is entangled with whom, where the scene is staged, and which notes or prep items point at important locations.
            </p>
          </div>
          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-lg font-black text-red-100">{relationshipOverviewRows.length}</p>
              <p className="uppercase tracking-[0.14em] text-zinc-500">Memories</p>
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-lg font-black text-red-100">{relationshipEdgeRows.length}</p>
              <p className="uppercase tracking-[0.14em] text-zinc-500">Edges</p>
            </div>
            <div className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
              <p className="text-lg font-black text-red-100">{locationOverviewRows.length}</p>
              <p className="uppercase tracking-[0.14em] text-zinc-500">Places</p>
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 xl:grid-cols-[1.1fr_0.9fr]">
          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.22em] text-red-300">Relationship memory</p>
                <p className="mt-1 text-xs text-zinc-500">Private and player-facing relationship state, sorted toward active tension and leverage.</p>
              </div>
              <button type="button" onClick={openDirectorWorkspace} className="rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400">
                Edit in GM tools
              </button>
            </div>
            <div className="mt-3 grid gap-2">
              {relationshipOverviewRows.map(memory => (
                <article key={memory.id} className="rounded-xl border border-zinc-800 bg-black/35 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-zinc-100">{memory.source} → {memory.target}</h3>
                      <p className="mt-1 text-sm text-zinc-300">{memory.currentFeeling || 'No current feeling recorded.'}</p>
                      {memory.reason && <p className="mt-1 text-xs text-zinc-500">{memory.reason}</p>}
                    </div>
                    <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.14em] text-zinc-400">{memory.visibility}</span>
                  </div>
                  <div className="mt-3 grid gap-2 md:grid-cols-3">
                    {['trust', 'concern', 'resentment'].map(score => (
                      <div key={`${memory.id}-${score}`} className="rounded border border-zinc-800 bg-zinc-950/70 p-2">
                        <p className="text-[0.62rem] uppercase tracking-[0.14em] text-zinc-500">{score}</p>
                        <p className="text-lg font-black text-red-100">{memory.scores?.[score] ?? 0}</p>
                      </div>
                    ))}
                  </div>
                  {(memory.debts?.length > 0 || memory.promises?.length > 0 || memory.leverage?.length > 0 || memory.boundaries?.length > 0) && (
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      {[
                        ['Debts', memory.debts],
                        ['Promises', memory.promises],
                        ['Leverage', memory.leverage],
                        ['Boundaries', memory.boundaries],
                      ].filter(([, items]) => items?.length > 0).map(([label, items]) => (
                        <div key={`${memory.id}-${label}`} className="rounded border border-zinc-800 bg-zinc-950/60 p-2">
                          <p className="text-[0.62rem] uppercase tracking-[0.14em] text-red-300">{label}</p>
                          <ul className="mt-1 space-y-1 text-xs text-zinc-300">
                            {items.slice(0, 3).map((item, index) => <li key={`${memory.id}-${label}-${index}`}>- {item}</li>)}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
              {relationshipOverviewRows.length === 0 && <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">No relationship memories recorded yet.</p>}
            </div>
          </section>

          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Known relationship edges</p>
            <p className="mt-1 text-xs text-zinc-500">Simple graph edges from the world model. Relationship memories above carry richer emotional state.</p>
            <div className="mt-3 grid gap-2">
              {relationshipEdgeRows.map((relationship, index) => (
                <article key={`${relationship.from}-${relationship.to}-${relationship.kind}-${index}`} className="rounded border border-zinc-800 bg-black/35 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-zinc-100">{relationship.from}</span>
                    <span className="text-zinc-500">— {relationship.kind} →</span>
                    <span className="font-semibold text-zinc-100">{relationship.to}</span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">Visibility: {relationship.visibility}{relationship.value ? ` · Value ${relationship.value}` : ''}</p>
                </article>
              ))}
              {relationshipEdgeRows.length === 0 && <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">No additional relationship edges to show.</p>}
            </div>
          </section>
        </div>

        <div className="mt-3 grid gap-3 xl:grid-cols-[0.9fr_1.1fr]">
          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Current stage map</p>
            <h3 className="mt-1 text-lg font-semibold text-zinc-100">{sceneLocation}</h3>
            <p className="mt-1 text-sm text-zinc-400">{sceneSummary}</p>
            {sceneState?.zones?.length > 0 && (
              <div className="mt-3">
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Zones</p>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  {sceneState.zones.map((zone, index) => (
                    <div key={`${zone.name}-${index}`} className="rounded border border-zinc-800 bg-black/35 p-2">
                      <p className="font-semibold text-zinc-100">{zone.name}</p>
                      {zone.description && <p className="mt-1 text-xs text-zinc-400">{zone.description}</p>}
                      {zone.pressure && <p className="mt-1 text-xs text-red-200">{zone.pressure}</p>}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {sceneState?.routes?.length > 0 && (
              <div className="mt-3">
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Routes</p>
                <div className="mt-2 grid gap-2">
                  {sceneState.routes.map((route, index) => (
                    <p key={`${route.from}-${route.to}-${index}`} className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">{route.from || '?'} → {route.to || '?'}{route.status ? ` · ${route.status}` : ''}</p>
                  ))}
                </div>
              </div>
            )}
            {activeSceneParticipants.length > 0 && (
              <div className="mt-3">
                <p className="text-xs uppercase tracking-[0.18em] text-zinc-500">Participants</p>
                <div className="mt-2 grid gap-2">
                  {activeSceneParticipants.map((participant, index) => (
                    <p key={`${participant.name}-${index}`} className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">
                      <span className="font-semibold text-zinc-100">{participant.name}</span>
                      {participant.zone ? ` [${participant.zone}]` : ''}
                      {participant.activity ? ` — ${participant.activity}` : ''}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Location overview</p>
            <p className="mt-1 text-xs text-zinc-500">Known places, current-scene links, notes, and prep items that point at those places.</p>
            <div className="mt-3 grid gap-2">
              {locationOverviewRows.map(location => (
                <article key={location.id} className="rounded-xl border border-zinc-800 bg-black/35 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-zinc-100">{location.name}</h3>
                      <p className="mt-1 text-xs uppercase tracking-[0.14em] text-zinc-500">{location.kind}</p>
                    </div>
                    {(location.notes.length > 0 || location.planning.length > 0) && <span className="rounded-full border border-red-900/70 bg-red-950/30 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.14em] text-red-100">Linked</span>}
                  </div>
                  {location.summary && <p className="mt-2 text-sm text-zinc-300">{location.summary}</p>}
                  {location.participants.length > 0 && <p className="mt-2 text-xs text-zinc-400">Present/connected: {location.participants.join(' / ')}</p>}
                  {(location.notes.length > 0 || location.planning.length > 0) && (
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      <div className="rounded border border-zinc-800 bg-zinc-950/60 p-2">
                        <p className="text-[0.62rem] uppercase tracking-[0.14em] text-red-300">Notes</p>
                        {location.notes.length ? location.notes.map(note => <p key={`${location.id}-note-${note.id}`} className="mt-1 text-xs text-zinc-300">- {note.title}</p>) : <p className="mt-1 text-xs text-zinc-500">None linked.</p>}
                      </div>
                      <div className="rounded border border-zinc-800 bg-zinc-950/60 p-2">
                        <p className="text-[0.62rem] uppercase tracking-[0.14em] text-red-300">Prep</p>
                        {location.planning.length ? location.planning.map(item => <p key={`${location.id}-planning-${item.id}`} className="mt-1 text-xs text-zinc-300">- {item.title}</p>) : <p className="mt-1 text-xs text-zinc-500">None linked.</p>}
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {locationOverviewRows.length === 0 && <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">No locations detected yet. Locations can come from scene state, entities, notes, or prep.</p>}
            </div>
          </section>
        </div>
      </section>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'chronicle' && chronicleSection === 'legacy'}>
      <section id="chronicle-archive" className="mb-4 rounded-[1.5rem] border border-red-950/70 bg-black/50 p-4 text-sm shadow-lg shadow-red-950/10 backdrop-blur" aria-label="Chronicle archive">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-red-300">Chronicle archive</p>
            <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.12em] text-red-50">Timeline and session history</h2>
            <p className="mt-1 max-w-3xl text-zinc-400">
              Read-only review of session events, highlighted beats, consequences, generated reports, and world shifts. Use this to remember what happened without digging through the full chat.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => loadArchiveJournal(selectedArchiveSession?.id)}
              disabled={archiveLoading || !campaignState?.campaign}
              className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
            >
              {archiveLoading ? 'Loading...' : 'Load session'}
            </button>
            <button
              type="button"
              onClick={openDirectorWorkspace}
              className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400"
            >
              Open curation
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-3 lg:grid-cols-[18rem_1fr]">
          <aside className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Session
              <select
                value={selectedArchiveSession?.id || ''}
                onChange={event => {
                  setArchiveSessionId(event.target.value);
                  setArchiveJournal(null);
                }}
                className="rounded bg-black p-2 text-sm normal-case text-zinc-100"
              >
                {archiveSessions.map(session => (
                  <option key={session.id} value={session.id}>
                    Session {session.sequenceNumber}: {session.title || session.status}
                  </option>
                ))}
              </select>
            </label>
            <div className="mt-3 space-y-2 text-xs text-zinc-400">
              <p><span className="text-zinc-500">Current:</span> {selectedArchiveSession?.title || 'No session selected'}</p>
              <p><span className="text-zinc-500">Status:</span> {selectedArchiveSession?.status || 'unknown'}</p>
              <p><span className="text-zinc-500">Started:</span> {compactDateTime(selectedArchiveSession?.startedAt)}</p>
              {selectedArchiveSession?.endedAt && <p><span className="text-zinc-500">Ended:</span> {compactDateTime(selectedArchiveSession.endedAt)}</p>}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded border border-zinc-800 bg-black/45 p-2">
                <p className="text-lg font-black text-red-100">{archiveJournal?.messages?.length ?? '-'}</p>
                <p className="text-[0.62rem] uppercase tracking-[0.14em] text-zinc-500">Messages</p>
              </div>
              <div className="rounded border border-zinc-800 bg-black/45 p-2">
                <p className="text-lg font-black text-red-100">{archiveJournal?.rolls?.length ?? '-'}</p>
                <p className="text-[0.62rem] uppercase tracking-[0.14em] text-zinc-500">Rolls</p>
              </div>
              <div className="rounded border border-zinc-800 bg-black/45 p-2">
                <p className="text-lg font-black text-red-100">{archiveTimeline.length || '-'}</p>
                <p className="text-[0.62rem] uppercase tracking-[0.14em] text-zinc-500">Events</p>
              </div>
            </div>
          </aside>

          <div className="space-y-3">
            <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.22em] text-red-300">Archive highlights</p>
                  <p className="mt-1 text-xs text-zinc-500">Important rolls, feeding, moral fallout, world movement, curation pins, and other high-signal beats.</p>
                </div>
                <span className="rounded-full border border-red-900/70 bg-red-950/40 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">
                  {archiveHighlights.length || 0} highlights
                </span>
              </div>
              {archiveHighlights.length > 0 ? (
                <div className="mt-3 grid gap-2 md:grid-cols-2">
                  {archiveHighlights.slice(-6).map(entry => (
                    <article key={`archive-highlight-${entry.id}`} className={`rounded border p-2 ${journalKindClass(entry.kind)}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[0.65rem] font-semibold uppercase tracking-[0.16em]">{journalKindLabel(entry.kind)}</span>
                        <span className="text-[0.65rem] opacity-70">{compactDateTime(entry.createdAt)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed">{entry.displaySummary || entry.summary}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="mt-3 rounded border border-zinc-800 bg-black/35 p-3 text-xs text-zinc-500">
                  {archiveJournal ? 'No highlights were detected for this session yet.' : 'Load a session to view archive highlights.'}
                </p>
              )}
            </section>

            <section className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-[0.22em] text-red-300">Full timeline</p>
                  <p className="mt-1 text-xs text-zinc-500">{filteredArchiveTimeline.length}/{archiveTimeline.length} entries shown.</p>
                </div>
                <div className="grid gap-2 md:grid-cols-[12rem_1fr_auto]">
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Type
                    <select
                      value={archiveFilter.kind}
                      onChange={event => setArchiveFilter(filter => ({ ...filter, kind: event.target.value }))}
                      className="rounded bg-black p-2 text-sm normal-case text-zinc-100"
                    >
                      <option value="">All types</option>
                      {archiveKindOptions.map(kind => <option key={kind} value={kind}>{journalKindLabel(kind)}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Search
                    <input
                      value={archiveFilter.query}
                      onChange={event => setArchiveFilter(filter => ({ ...filter, query: event.target.value }))}
                      placeholder="Search Ellis, Hunger, Masquerade, etc."
                      className="rounded bg-black p-2 text-sm normal-case text-zinc-100"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setArchiveFilter({ kind: '', query: '' })}
                    className="self-end rounded border border-zinc-700 bg-black px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400"
                  >
                    Clear
                  </button>
                </div>
              </div>
              {filteredArchiveTimeline.length > 0 ? (
                <div className="mt-3 max-h-[34rem] space-y-2 overflow-y-auto pr-1">
                  {filteredArchiveTimeline.map(entry => (
                    <article key={`archive-entry-${entry.id}`} className={`rounded border p-3 ${journalKindClass(entry.kind)}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-current/30 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-[0.14em]">{journalKindLabel(entry.kind)}</span>
                          <span className="text-xs font-semibold">{entry.title}</span>
                          {entry.curation?.important && <span className="rounded-full border border-amber-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-amber-100">Important</span>}
                          {entry.curation?.pinned && <span className="rounded-full border border-pink-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-pink-100">Pinned</span>}
                        </div>
                        <span className="text-[0.65rem] opacity-70">{compactDateTime(entry.createdAt)}</span>
                      </div>
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed opacity-90">{entry.displaySummary || entry.summary}</p>
                    </article>
                  ))}
                </div>
              ) : (
                <p className="mt-3 rounded border border-zinc-800 bg-black/35 p-3 text-xs text-zinc-500">
                  {archiveJournal ? 'No timeline entries match these filters.' : 'Load a session to view the archive timeline.'}
                </p>
              )}
            </section>
          </div>
        </div>

        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          <article className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Generated reports</p>
            <ul className="mt-2 space-y-2 text-xs text-zinc-300">
              <li className="rounded border border-zinc-800 bg-black/35 p-2">Chronicle Journal: {afterActionReport?.markdown ? `ready (${compactDateTime(afterActionReport.generatedAt)})` : 'not generated in this UI session'}</li>
              <li className="rounded border border-zinc-800 bg-black/35 p-2">Previously On: {previouslyOnReport?.markdown ? `ready (${compactDateTime(previouslyOnReport.generatedAt)})` : 'not generated in this UI session'}</li>
              <li className="rounded border border-zinc-800 bg-black/35 p-2">Tonight's Prep: {sessionPrepReport?.markdown ? `ready (${compactDateTime(sessionPrepReport.generatedAt)})` : 'not generated in this UI session'}</li>
            </ul>
          </article>
          <article className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Recent consequences</p>
            <div className="mt-2 space-y-2">
              {(dashboardConsequences.length ? dashboardConsequences : []).map(entry => (
                <p key={`archive-consequence-${entry.id}`} className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">{entry.title || entry.type || 'Consequence'}: {entry.summary || entry.explanation}</p>
              ))}
              {dashboardConsequences.length === 0 && <p className="rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-500">No recent consequences recorded.</p>}
            </div>
          </article>
          <article className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
            <p className="text-xs uppercase tracking-[0.22em] text-red-300">Latest world shift</p>
            {latestWorldAdvance ? (
              <div className="mt-2 rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-300">
                <p>{latestWorldAdvance.summary}</p>
                <p className="mt-1 text-zinc-500">{latestWorldAdvance.payload?.minutes ? `${latestWorldAdvance.payload.minutes} minute${latestWorldAdvance.payload.minutes === 1 ? '' : 's'}` : 'Elapsed time unknown'}{latestWorldAdvance.payload?.reason ? ` — ${latestWorldAdvance.payload.reason}` : ''}</p>
              </div>
            ) : (
              <p className="mt-2 rounded border border-zinc-800 bg-black/35 p-2 text-xs text-zinc-500">No world advancement recorded.</p>
            )}
          </article>
        </div>
      </section>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'director'}>
        <DirectorCommandBar
          currentTime={campaignState?.world?.currentTime}
          scene={sceneState}
          loading={loading || campaignLoading}
          error={requestErrorDetails(campaignError)?.message || ''}
          lastChange={latestWorldAdvance?.summary || (campaignState?.latestAction?.acceptedUpdates?.length ? `${campaignState.latestAction.acceptedUpdates.length} campaign update${campaignState.latestAction.acceptedUpdates.length === 1 ? '' : 's'} recorded.` : '')}
          activeGroup={directorGroup}
          onSelectGroup={setDirectorGroup}
          counts={{
            attention: campaignState?.world?.attentionSummary?.total || 0,
            scene: sceneState?.participants?.length || 0,
            pressure: (campaignState?.world?.agendas?.length || 0) + (campaignState?.world?.clocks?.length || 0),
            characters: campaignState?.world?.actors?.length || 0,
            knowledge: (campaignState?.world?.facts?.length || 0) + (campaignState?.world?.knowledge?.length || 0),
            planning: planningItems.length,
            advancement: offscreenProposal?.acceptedUpdates?.length || latestWorldAdvance?.payload?.acceptedUpdates?.length || 0,
            audit: consequenceTrail.length,
          }}
        />
        <div id="world-inspector" className="director-console-frame" role="region" aria-label="Director campaign controls">
          <aside className="director-console" data-director-group={directorGroup}>
            <header className="director-console__header">
              <div>
                <p className="text-xs uppercase tracking-[0.34em] text-red-300">Campaign controls</p>
                <h2 className="mt-1 text-2xl font-black uppercase tracking-[0.14em] text-red-50">Editors and audit tools</h2>
                <p className="mt-1 text-sm text-zinc-400">Campaign time: {campaignState?.world?.currentTime || 'Unknown'}</p>
              </div>
              <button type="button" onClick={() => navigateWorkspace('world')} className="ui-button ui-button--ghost">
                Return to World
              </button>
            </header>
            <div className="director-console__body">
        <div data-director-group-panel="attention">
          <AttentionInbox
            items={campaignState?.world?.attentionItems || []}
            summary={campaignState?.world?.attentionSummary || {}}
            onReview={reviewAttentionItem}
            onAcknowledge={dismissAttentionItem}
            loading={loading}
          />
        </div>
        <div className="director-group-stack" data-director-group-panel="audit">
        <section id="director-audit" className="director-console-section rounded border border-red-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Session journal</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Timeline of messages, rolls, feeding, moral consequences, agenda movement, and GM/system events for the active session.
              </p>
              {sessionJournal?.session && (
                <p className="mt-1 text-xs text-zinc-400">
                  {sessionJournal.session.title} · {sessionJournal.timeline?.length || 0} entries · {sessionJournal.highlights?.length || 0} highlights
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={loadSessionJournal}
              disabled={journalLoading || !campaignState?.campaign}
              className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
            >
              {journalLoading ? 'Loading…' : 'Refresh journal'}
            </button>
          </div>
          {sessionJournal?.highlights?.length > 0 && (
            <div className="mt-3 grid gap-2 md:grid-cols-2">
              {sessionJournal.highlights.slice(-6).map(entry => (
                <article key={entry.id} className={`rounded border p-2 ${journalKindClass(entry.kind)}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[0.65rem] font-semibold uppercase tracking-[0.16em]">{journalKindLabel(entry.kind)}</span>
                    <span className="text-[0.65rem] opacity-70">{compactDateTime(entry.createdAt)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed">{entry.displaySummary || entry.summary}</p>
                </article>
              ))}
            </div>
          )}
          {sessionJournal?.timeline?.length > 0 ? (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2" open>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Full session timeline</summary>
              <div className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1">
                {sessionJournal.timeline.map(entry => (
                  <article key={entry.id} className={`rounded border p-3 ${journalKindClass(entry.kind)}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-current/30 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-[0.14em]">{journalKindLabel(entry.kind)}</span>
                        <span className="text-xs font-semibold">{entry.title}</span>
                        {entry.curation?.important && <span className="rounded-full border border-amber-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-amber-100">Important</span>}
                        {entry.curation?.pinned && <span className="rounded-full border border-pink-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-pink-100">Pinned</span>}
                        {entry.curation?.hidden && <span className="rounded-full border border-purple-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-purple-100">Hidden</span>}
                        {entry.curation?.excluded && <span className="rounded-full border border-zinc-500 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-zinc-300">Excluded</span>}
                        {entry.curation?.correction && <span className="rounded-full border border-emerald-400/50 px-2 py-0.5 text-[0.6rem] uppercase tracking-[0.12em] text-emerald-100">Corrected</span>}
                      </div>
                      <span className="text-[0.65rem] opacity-70">{compactDateTime(entry.createdAt)}</span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed opacity-90">{entry.displaySummary || entry.summary}</p>
                    {entry.curation?.note && (
                      <p className="mt-2 rounded border border-red-950/50 bg-black/30 p-2 text-xs leading-relaxed text-red-100">
                        GM note: {entry.curation.note}
                      </p>
                    )}
                    {entry.payload?.acceptedCount > 0 || entry.payload?.rejectedCount > 0 ? (
                      <p className="mt-2 text-[0.65rem] uppercase tracking-[0.14em] opacity-70">
                        Accepted {entry.payload.acceptedCount || 0} · Rejected {entry.payload.rejectedCount || 0}
                      </p>
                    ) : null}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => saveJournalCuration(entry, { important: !entry.curation?.important })}
                        disabled={journalCurationSaving === entry.id}
                        className="rounded border border-amber-700/70 bg-black/30 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-amber-100 hover:bg-amber-950/40 disabled:opacity-50"
                      >
                        {entry.curation?.important ? 'Unmark important' : 'Mark important'}
                      </button>
                      <button
                        type="button"
                        onClick={() => saveJournalCuration(entry, { pinned: !entry.curation?.pinned })}
                        disabled={journalCurationSaving === entry.id}
                        className="rounded border border-pink-700/70 bg-black/30 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-pink-100 hover:bg-pink-950/40 disabled:opacity-50"
                      >
                        {entry.curation?.pinned ? 'Unpin hook' : 'Pin hook'}
                      </button>
                      <button
                        type="button"
                        onClick={() => saveJournalCuration(entry, { hidden: !entry.curation?.hidden })}
                        disabled={journalCurationSaving === entry.id}
                        className="rounded border border-purple-700/70 bg-black/30 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-purple-100 hover:bg-purple-950/40 disabled:opacity-50"
                      >
                        {entry.curation?.hidden ? 'Unhide' : 'Hide from recap'}
                      </button>
                      <button
                        type="button"
                        onClick={() => saveJournalCuration(entry, { excluded: !entry.curation?.excluded })}
                        disabled={journalCurationSaving === entry.id}
                        className="rounded border border-zinc-700 bg-black/30 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-200 hover:bg-zinc-900 disabled:opacity-50"
                      >
                        {entry.curation?.excluded ? 'Include' : 'Exclude'}
                      </button>
                    </div>
                    <details className="mt-2 rounded border border-zinc-800/80 bg-black/25 p-2">
                      <summary className="cursor-pointer text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-zinc-400">Correction / note</summary>
                      <form
                        className="mt-2 grid gap-2"
                        onSubmit={event => {
                          event.preventDefault();
                          saveJournalCuration(entry, {
                            correction: event.currentTarget.elements.correction.value,
                            note: event.currentTarget.elements.note.value,
                          });
                        }}
                      >
                        <textarea
                          name="correction"
                          defaultValue={entry.curation?.correction || ''}
                          placeholder="Optional corrected summary for reports..."
                          className="min-h-20 rounded border border-zinc-800 bg-zinc-950/80 p-2 text-xs text-zinc-100"
                        />
                        <textarea
                          name="note"
                          defaultValue={entry.curation?.note || ''}
                          placeholder="Optional GM note for report context..."
                          className="min-h-16 rounded border border-zinc-800 bg-zinc-950/80 p-2 text-xs text-zinc-100"
                        />
                        <button
                          type="submit"
                          disabled={journalCurationSaving === entry.id}
                          className="justify-self-start rounded border border-red-800 bg-red-950/70 px-3 py-1 text-[0.65rem] font-semibold uppercase tracking-[0.14em] text-red-100 hover:bg-red-900 disabled:opacity-50"
                        >
                          {journalCurationSaving === entry.id ? 'Saving...' : 'Save curation'}
                        </button>
                      </form>
                    </details>
                  </article>
                ))}
              </div>
            </details>
          ) : (
            <p className="mt-3 text-xs text-zinc-500">
              {journalLoading ? 'Loading journal entries…' : 'Open or refresh the journal to review this session.'}
            </p>
          )}
        </section>
        <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Session End Flow</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Wrap tonight deliberately: close the scene if needed, write the chronicle recap, prepare the next opener, then start a fresh session log when you are ready. None of these steps advance time unless you explicitly play or apply that transition.
              </p>
            </div>
            <span className="rounded-full border border-red-900/70 bg-red-950/40 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">
              Memory preserved
            </span>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-5">
            <button
              type="button"
              onClick={stageCloseScenePrompt}
              disabled={loading || hasPendingRoll}
              className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 disabled:opacity-50"
            >
              Stage close scene
            </button>
            <button
              type="button"
              onClick={handleGenerateAfterActionReport}
              disabled={afterActionLoading || !campaignState?.campaign}
              className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
            >
              {afterActionLoading ? 'Writing...' : 'Write journal'}
            </button>
            <button
              type="button"
              onClick={handleGeneratePreviouslyOn}
              disabled={previouslyOnLoading || !campaignState?.campaign}
              className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
            >
              {previouslyOnLoading ? 'Writing...' : 'Write opener'}
            </button>
            <button
              type="button"
              onClick={handleGenerateSessionPrep}
              disabled={sessionPrepLoading || !campaignState?.campaign}
              className="rounded border border-purple-700 bg-purple-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-purple-50 hover:bg-purple-900 disabled:opacity-50"
            >
              {sessionPrepLoading ? 'Preparing...' : 'Prep next'}
            </button>
            <button
              type="button"
              onClick={startNewSession}
              disabled={campaignLoading || loading || !campaignState?.campaign || hasPendingReview}
              className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 disabled:opacity-50"
            >
              New session log
            </button>
          </div>
          <ol className="mt-3 grid gap-2 text-xs text-zinc-400 md:grid-cols-4">
            <li className="rounded border border-zinc-800 bg-zinc-950/60 p-2"><span className="text-red-200">1.</span> Close unresolved fiction in chat.</li>
            <li className="rounded border border-zinc-800 bg-zinc-950/60 p-2"><span className="text-red-200">2.</span> Generate and save the chronicle journal.</li>
            <li className="rounded border border-zinc-800 bg-zinc-950/60 p-2"><span className="text-red-200">3.</span> Generate the next opener/prep.</li>
            <li className="rounded border border-zinc-800 bg-zinc-950/60 p-2"><span className="text-red-200">4.</span> Start a fresh session log.</li>
          </ol>
        </section>
        <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Chronicle Journal</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Generate a polished Markdown retelling that reads like a condensed story chapter rather than a raw event log.
              </p>
              {afterActionReport?.generatedAt && (
                <p className="mt-1 text-xs text-zinc-400">
                  Generated {compactDateTime(afterActionReport.generatedAt)} with {afterActionReport.provider} / {afterActionReport.model}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-2 rounded border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-300">
                <input
                  type="checkbox"
                  checked={afterActionIncludeMechanics}
                  onChange={event => setAfterActionIncludeMechanics(event.target.checked)}
                  className="accent-red-700"
                />
                Mechanics appendix
              </label>
              <button
                type="button"
                onClick={handleGenerateAfterActionReport}
                disabled={afterActionLoading || !campaignState?.campaign}
                className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
              >
                {afterActionLoading ? 'Writing...' : 'Generate journal'}
              </button>
              <button
                type="button"
                onClick={() => downloadAfterActionReport()}
                disabled={!afterActionReport?.markdown}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 disabled:opacity-50"
              >
                Download MD
              </button>
            </div>
          </div>
          {afterActionReport?.markdown ? (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2" open>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Preview report</summary>
              <pre className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded border border-black bg-black/60 p-3 font-serif text-sm leading-relaxed text-zinc-100">
                {afterActionReport.markdown}
              </pre>
              {afterActionReport.telemetry?.totals && (
                <p className="mt-2 text-xs text-zinc-500">
                  Report generation: ~{formatNumber(afterActionReport.telemetry.totals.totalTokensApprox || 0)} tokens
                  {afterActionReport.telemetry.totals.estimatedCostUsd !== null && afterActionReport.telemetry.totals.estimatedCostUsd !== undefined ? ` · ${formatCost(afterActionReport.telemetry.totals.estimatedCostUsd)}` : ''}
                </p>
              )}
            </details>
          ) : (
            <p className="mt-3 text-xs text-zinc-500">
              Generate a report after finishing a session, then download it as a Markdown chronicle note.
            </p>
          )}
        </section>
        <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Previously On</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Generate a short opening recap for the next session: mood, memory, and immediate pressure without the full report.
              </p>
              {previouslyOnReport?.generatedAt && (
                <p className="mt-1 text-xs text-zinc-400">
                  Generated {compactDateTime(previouslyOnReport.generatedAt)} with {previouslyOnReport.provider} / {previouslyOnReport.model}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleGeneratePreviouslyOn}
                disabled={previouslyOnLoading || !campaignState?.campaign}
                className="rounded border border-red-700 bg-red-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
              >
                {previouslyOnLoading ? 'Writing...' : 'Generate recap'}
              </button>
              <button
                type="button"
                onClick={() => downloadPreviouslyOn()}
                disabled={!previouslyOnReport?.markdown}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400 disabled:opacity-50"
              >
                Download MD
              </button>
            </div>
          </div>
          {previouslyOnReport?.markdown ? (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2" open>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Preview recap</summary>
              <pre className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap rounded border border-black bg-black/60 p-3 font-serif text-sm leading-relaxed text-zinc-100">
                {previouslyOnReport.markdown}
              </pre>
              {previouslyOnReport.telemetry?.totals && (
                <p className="mt-2 text-xs text-zinc-500">
                  Recap generation: ~{formatNumber(previouslyOnReport.telemetry.totals.totalTokensApprox || 0)} tokens
                  {previouslyOnReport.telemetry.totals.estimatedCostUsd !== null && previouslyOnReport.telemetry.totals.estimatedCostUsd !== undefined ? ` · ${formatCost(previouslyOnReport.telemetry.totals.estimatedCostUsd)}` : ''}
                </p>
              )}
            </details>
          ) : (
            <p className="mt-3 text-xs text-zinc-500">
              Use this at the end of a session or right before the next one to remind the table where the knife is currently pressed.
            </p>
          )}
        </section>
        <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Consequence Trail</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Read-only audit view for "why did this happen?" across rolls, feeding, agendas, world advancement, knowledge spread, and GM overrides.
              </p>
            </div>
            <span className="rounded-full border border-red-900/70 bg-red-950/40 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">
              {filteredConsequenceTrail.length}/{consequenceTrail.length} shown
            </span>
          </div>
          {consequenceTrail.length > 0 ? (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2" open>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Filtered causes and consequences</summary>
              <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_1.4fr_auto]">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Entity
                  <select
                    value={consequenceFilter.entity}
                    onChange={event => setConsequenceFilter(filter => ({ ...filter, entity: event.target.value }))}
                    className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                  >
                    <option value="">All entities</option>
                    {consequenceEntityOptions.map(entity => <option key={entity} value={entity}>{entity}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Category
                  <select
                    value={consequenceFilter.category}
                    onChange={event => setConsequenceFilter(filter => ({ ...filter, category: event.target.value }))}
                    className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                  >
                    <option value="">All categories</option>
                    {consequenceCategoryOptions.map(category => <option key={category} value={category}>{category.replace(/-/g, ' ')}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Search
                  <input
                    value={consequenceFilter.query}
                    onChange={event => setConsequenceFilter(filter => ({ ...filter, query: event.target.value }))}
                    placeholder="Example: Stain, Ellis, agenda, footage"
                    className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setConsequenceFilter({ entity: '', category: '', query: '' })}
                  className="self-end rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-red-400"
                >
                  Clear
                </button>
              </div>
              <div className="mt-3 grid gap-2">
                {filteredConsequenceTrail.slice(0, 18).map(entry => (
                  <article key={entry.id} className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-300">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-zinc-100">{entry.title || entry.type || 'consequence'}</p>
                        <p className="mt-1 text-zinc-300">{entry.summary}</p>
                      </div>
                      <span className={`rounded-full border px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] ${consequenceCategoryClass(entry.category)}`}>
                        {String(entry.category || 'event').replace(/-/g, ' ')}
                      </span>
                    </div>
                    {entry.relatedEntities?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {entry.relatedEntities.map(entity => (
                          <button
                            type="button"
                            key={`${entry.id}-${entity}`}
                            onClick={() => setConsequenceFilter(filter => ({ ...filter, entity }))}
                            className="rounded-full border border-zinc-700 bg-zinc-950/80 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-300 hover:border-red-500 hover:text-red-100"
                          >
                            {entity}
                          </button>
                        ))}
                      </div>
                    )}
                    {entry.explanation && (
                      <p className="mt-2 rounded border border-red-950/50 bg-red-950/15 p-2 text-xs leading-relaxed text-red-100">
                        Why: {entry.explanation}
                      </p>
                    )}
                    <p className="mt-2 text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">
                      {compactDateTime(entry.createdAt || entry.occurredAt)}
                      {entry.provenance ? ` · ${entry.provenance}` : ''}
                    </p>
                    {entry.payload && Object.keys(entry.payload).length > 0 && (
                      <details className="mt-2 rounded border border-zinc-800 bg-zinc-950/70 p-2">
                        <summary className="cursor-pointer text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-zinc-400">Details</summary>
                        <pre className="mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap text-xs text-zinc-400">
                          {JSON.stringify(entry.payload, null, 2)}
                        </pre>
                      </details>
                    )}
                  </article>
                ))}
                {filteredConsequenceTrail.length === 0 && (
                  <p className="rounded border border-zinc-800 bg-black/35 p-3 text-sm text-zinc-500">
                    No matching consequences. Try clearing the entity, category, or search filters.
                  </p>
                )}
              </div>
            </details>
          ) : (
            <p className="mt-3 text-xs text-zinc-500">
              No consequences recorded yet. Play a turn, resolve a roll, feed, or advance the world to populate this trail.
            </p>
          )}
        </section>
        <section className="mt-3 rounded border border-purple-950/70 bg-black/45 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-purple-100">Tonight's Prep</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Generate a GM-facing prep brief from current world state, active agendas, relationship tension, consequence trail, and chronicle planning items.
              </p>
              {sessionPrepReport?.generatedAt && (
                <p className="mt-1 text-xs text-zinc-400">
                  Generated {compactDateTime(sessionPrepReport.generatedAt)} with {sessionPrepReport.provider} / {sessionPrepReport.model}
                  {Number.isInteger(sessionPrepReport.planningItemCount) ? ` · ${sessionPrepReport.planningItemCount} planning items considered` : ''}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleGenerateSessionPrep}
                disabled={sessionPrepLoading || !campaignState?.campaign}
                className="rounded border border-purple-700 bg-purple-950/70 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-purple-50 hover:bg-purple-900 disabled:opacity-50"
              >
                {sessionPrepLoading ? 'Preparing...' : 'Generate prep'}
              </button>
              <button
                type="button"
                onClick={() => downloadSessionPrep()}
                disabled={!sessionPrepReport?.markdown}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-zinc-100 hover:border-purple-400 disabled:opacity-50"
              >
                Download MD
              </button>
            </div>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Focus, one per line or comma-separated
              <textarea
                rows={3}
                value={sessionPrepFocusText}
                onChange={event => setSessionPrepFocusText(event.target.value)}
                placeholder={'Campus Blood Pattern\nAna\nEvidence Containment'}
                className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
              />
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Tone / GM instruction
              <textarea
                rows={3}
                value={sessionPrepTone}
                onChange={event => setSessionPrepTone(event.target.value)}
                placeholder="Example: Lean into coterie mistrust, campus paranoia, and flexible clues instead of a fixed scene order."
                className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
              />
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Length
              <select value={sessionPrepLength} onChange={event => setSessionPrepLength(event.target.value)} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                <option value="brief">brief</option>
                <option value="standard">standard</option>
                <option value="deep">deep</option>
              </select>
            </label>
          </div>
          {sessionPrepReport?.markdown ? (
            <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2" open>
              <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Preview prep brief</summary>
              <pre className="mt-3 max-h-96 overflow-y-auto whitespace-pre-wrap rounded border border-black bg-black/60 p-3 font-serif text-sm leading-relaxed text-zinc-100">
                {sessionPrepReport.markdown}
              </pre>
              {sessionPrepReport.telemetry?.totals && (
                <p className="mt-2 text-xs text-zinc-500">
                  Prep generation: ~{formatNumber(sessionPrepReport.telemetry.totals.totalTokensApprox || 0)} tokens
                  {sessionPrepReport.telemetry.totals.estimatedCostUsd !== null && sessionPrepReport.telemetry.totals.estimatedCostUsd !== undefined ? ` · ${formatCost(sessionPrepReport.telemetry.totals.estimatedCostUsd)}` : ''}
                </p>
              )}
            </details>
          ) : (
            <p className="mt-3 text-xs text-zinc-500">
              Use this before a session to turn planning items and live-world state into a flexible GM prep sheet. It does not apply updates or change campaign state.
            </p>
          )}
        </section>
        {campaignState?.latestAction?.telemetry?.totals && (
          <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-red-100">Latest token & cost telemetry</h2>
                <p className="mt-1 text-xs text-zinc-500">Approximate usage for the last completed model-resolved turn. OpenAI costs use configured 5.4-mini pricing when usage is available or estimable.</p>
              </div>
              <span className="rounded-full border border-red-900/70 bg-red-950/40 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">
                {campaignState.latestAction.telemetry.kind || 'turn'}
              </span>
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-4">
              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <p className="text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">Total</p>
                <p className="mt-1 text-lg font-semibold text-zinc-100">{telemetryTokenText(campaignState.latestAction.telemetry)}</p>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <p className="text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">Prompt</p>
                <p className="mt-1 text-lg font-semibold text-zinc-100">~{formatNumber(campaignState.latestAction.telemetry.totals.promptTokensApprox)} tokens</p>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <p className="text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">Output</p>
                <p className="mt-1 text-lg font-semibold text-zinc-100">~{formatNumber(campaignState.latestAction.telemetry.totals.outputTokensApprox)} tokens</p>
              </div>
              <div className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <p className="text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">Estimated cost</p>
                <p className="mt-1 text-lg font-semibold text-zinc-100">{formatCost(campaignState.latestAction.telemetry.totals.estimatedCostUsd)}</p>
              </div>
            </div>
            {campaignState.latestAction.telemetry.lore && (
              <p className="mt-3 text-xs text-zinc-400">
                Lore context: {campaignState.latestAction.telemetry.lore.chunkCount} chunks, ~{formatNumber(campaignState.latestAction.telemetry.lore.promptTokensApprox)} tokens
                {campaignState.latestAction.telemetry.lore.privateChunkCount ? ` · ${campaignState.latestAction.telemetry.lore.privateChunkCount} private` : ''}
                {campaignState.latestAction.telemetry.lore.playerVisibleChunkCount ? ` · ${campaignState.latestAction.telemetry.lore.playerVisibleChunkCount} player-visible` : ''}
              </p>
            )}
            {campaignState.latestAction.telemetry.calls?.length > 0 && (
              <details className="mt-3 rounded border border-zinc-800 bg-zinc-950/70 p-2">
                <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Model call breakdown</summary>
                <div className="mt-2 grid gap-2">
                  {campaignState.latestAction.telemetry.calls.map((call, index) => (
                    <article key={`${call.purpose || 'call'}-${index}`} className="rounded border border-zinc-800 bg-black/40 p-2 text-xs text-zinc-300">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-zinc-100">{call.purpose || 'model call'}</span>
                        <span>{call.provider} · {call.model}</span>
                      </div>
                      <p className="mt-1">
                        Prompt ~{formatNumber(call.promptTokensApprox)} / output ~{formatNumber(call.outputTokensApprox)} tokens
                        {Number.isInteger(call.totalTokens) ? ` · exact ${formatNumber(call.totalTokens)}` : ''}
                        {typeof call.estimatedCostUsd === 'number' ? ` · ${formatCost(call.estimatedCostUsd)}` : ''}
                      </p>
                    </article>
                  ))}
                </div>
              </details>
            )}
          </section>
        )}
        {campaignState?.latestAction?.loreContext?.length > 0 && (
          <section className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
            <h2 className="font-semibold text-red-100">Latest retrieved lore</h2>
            <p className="mt-1 text-xs text-zinc-500">Chunks selected for the last completed Director turn.</p>
            <div className="mt-3 grid gap-2">
              {campaignState.latestAction.loreContext.map(chunk => (
                <article key={chunk.id || `${chunk.sourceId}-${chunk.sequenceNumber}`} className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-zinc-100">{chunk.title}</p>
                      <p className="text-xs text-zinc-500">{chunk.sourceTitle || chunk.logicalPath} · score {chunk.score}</p>
                    </div>
                    <span className="rounded-full border border-red-900/70 bg-red-950/40 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-red-200">{chunk.visibility || 'gm'}</span>
                  </div>
                  {chunk.disclosure && <p className="mt-2 text-xs text-amber-200">{chunk.disclosure}</p>}
                  {chunk.reasons?.length > 0 && <p className="mt-2 text-xs text-zinc-400">Why: {chunk.reasons.join('; ')}</p>}
                  {chunk.content && (
                    <details className="mt-2 rounded border border-zinc-800 bg-black/40 p-2">
                      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">View sent text</summary>
                      <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-zinc-300">{chunk.content}</p>
                    </details>
                  )}
                </article>
              ))}
            </div>
          </section>
        )}
        <LoreFreshnessPanel
          sources={campaignState?.loreSources || []}
          preview={loreRefreshPreview}
          onPreview={previewLoreRefresh}
          onApply={applyLoreRefresh}
          onCancel={() => setLoreRefreshPreview(null)}
          loading={loreRefreshLoading}
        />
        </div>
      <section id="director-planning" data-director-group-panel="planning" className="director-console-section mt-3 rounded border border-red-950/70 bg-zinc-950/70 p-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-red-100">Chronicle Planning</h2>
              <p className="mt-1 text-xs text-zinc-500">Prep material for arcs, scenes, clues, secrets, faction plans, and hooks. This does not become active world truth until play or GM action makes it real.</p>
            </div>
            <button
              type="button"
              onClick={() => setPlanningDraft(emptyPlanningDraft)}
              className="rounded border border-red-900/70 bg-black/40 px-3 py-2 text-sm text-red-100 hover:bg-red-950/40"
            >
              New planning item
            </button>
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Kind
              <select value={planningFilter.kind} onChange={event => setPlanningFilter(filter => ({ ...filter, kind: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                <option value="">all</option>
                {planningKindOptions.map(kind => <option key={kind} value={kind}>{kind}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Status
              <select value={planningFilter.status} onChange={event => setPlanningFilter(filter => ({ ...filter, status: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                <option value="">all</option>
                {planningStatusOptions.map(status => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Visibility
              <select value={planningFilter.visibility} onChange={event => setPlanningFilter(filter => ({ ...filter, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                <option value="">all</option>
                <option value="gm">gm</option>
                <option value="player">player</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
              Search
              <input value={planningFilter.query} onChange={event => setPlanningFilter(filter => ({ ...filter, query: event.target.value }))} placeholder="tag, clue, NPC, question..." className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
            </label>
          </div>
          <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(24rem,0.85fr)]">
            <div className="max-h-[38rem] overflow-y-auto rounded border border-zinc-800 bg-black/30 p-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-zinc-500">
                <span>{filteredPlanningItems.length}/{planningItems.length} planning items</span>
                {(planningFilter.kind || planningFilter.status || planningFilter.visibility || planningFilter.query) && (
                  <button type="button" onClick={() => setPlanningFilter({ kind: '', status: '', visibility: '', query: '' })} className="text-red-200 hover:text-red-100">Clear filters</button>
                )}
              </div>
              <div className="grid gap-2">
                {filteredPlanningItems.map(item => {
                  const parent = planningItems.find(candidate => candidate.id === item.parentId);
                  return (
                    <article key={item.id} className="rounded border border-zinc-800 bg-zinc-950/80 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-zinc-100">{item.title}</p>
                          <p className="mt-1 text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">
                            {item.kind} · {item.status} · {item.importance} · {item.requiredness} · {item.visibility}
                          </p>
                        </div>
                        <button type="button" onClick={() => setPlanningDraft(planningItemToDraft(item))} className="rounded border border-zinc-700 bg-black px-2 py-1 text-xs text-zinc-200 hover:border-red-500">Edit</button>
                      </div>
                      {parent && <p className="mt-2 text-xs text-zinc-500">Parent: {parent.title}</p>}
                      {item.summary && <p className="mt-2 text-sm text-zinc-300">{item.summary}</p>}
                      {item.dramaticQuestion && <p className="mt-2 text-sm text-blue-100">Question: {item.dramaticQuestion}</p>}
                      {item.tone && <p className="mt-1 text-xs text-red-200">Tone: {item.tone}</p>}
                      {item.tags?.length > 0 && <p className="mt-2 text-xs text-zinc-400">Tags: {item.tags.join(', ')}</p>}
                      {item.linkedEntities?.length > 0 && <p className="mt-1 text-xs text-zinc-400">Linked: {item.linkedEntities.join(', ')}</p>}
                      {(item.clues?.length > 0 || item.secrets?.length > 0 || item.hooks?.length > 0) && (
                        <details className="mt-2 rounded border border-zinc-800 bg-black/30 p-2">
                          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300">Prep details</summary>
                          {item.clues?.length > 0 && <p className="mt-2 text-xs text-emerald-100">Clues: {item.clues.join('; ')}</p>}
                          {item.secrets?.length > 0 && <p className="mt-1 text-xs text-purple-100">Secrets: {item.secrets.join('; ')}</p>}
                          {item.hooks?.length > 0 && <p className="mt-1 text-xs text-amber-100">Hooks: {item.hooks.join('; ')}</p>}
                        </details>
                      )}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {['active', 'used', 'skipped', 'resolved'].map(status => (
                          <button
                            key={status}
                            type="button"
                            onClick={() => savePlanningItem(planningItemToDraft(item), { status })}
                            disabled={loading || item.status === status}
                            className="rounded border border-zinc-700 bg-black px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-300 hover:border-red-500 disabled:opacity-40"
                          >
                            {status}
                          </button>
                        ))}
                      </div>
                    </article>
                  );
                })}
                {!filteredPlanningItems.length && <p className="rounded border border-zinc-800 bg-black/30 p-3 text-sm text-zinc-500">No planning items match the current filters.</p>}
              </div>
            </div>
            <div className="rounded border border-zinc-800 bg-black/35 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-zinc-100">{planningDraft.id ? 'Edit planning item' : 'Create planning item'}</h3>
                {planningDraft.id && <button type="button" onClick={() => setPlanningDraft(emptyPlanningDraft)} className="text-xs text-zinc-400 hover:text-red-100">Clear editor</button>}
              </div>
              <div className="mt-3 grid gap-2">
                <input value={planningDraft.title} onChange={event => setPlanningDraft(draft => ({ ...draft, title: event.target.value }))} placeholder="Title" className="rounded bg-zinc-900 p-2 font-semibold text-white" />
                <div className="grid gap-2 md:grid-cols-2">
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Parent
                    <select value={planningDraft.parentId} onChange={event => setPlanningDraft(draft => ({ ...draft, parentId: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      <option value="">none</option>
                      {planningParentOptions.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Kind
                    <select value={planningDraft.kind} onChange={event => setPlanningDraft(draft => ({ ...draft, kind: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      {planningKindOptions.map(kind => <option key={kind} value={kind}>{kind}</option>)}
                    </select>
                  </label>
                </div>
                <div className="grid gap-2 md:grid-cols-4">
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Status
                    <select value={planningDraft.status} onChange={event => setPlanningDraft(draft => ({ ...draft, status: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      {planningStatusOptions.map(status => <option key={status} value={status}>{status}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Importance
                    <select value={planningDraft.importance} onChange={event => setPlanningDraft(draft => ({ ...draft, importance: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      {planningImportanceOptions.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Requiredness
                    <select value={planningDraft.requiredness} onChange={event => setPlanningDraft(draft => ({ ...draft, requiredness: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      {planningRequirednessOptions.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Visibility
                    <select value={planningDraft.visibility} onChange={event => setPlanningDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                      <option value="gm">gm</option>
                      <option value="player">player</option>
                    </select>
                  </label>
                </div>
                <textarea rows={2} value={planningDraft.summary} onChange={event => setPlanningDraft(draft => ({ ...draft, summary: event.target.value }))} placeholder="Short summary" className="rounded bg-zinc-900 p-2 text-white" />
                <textarea rows={4} value={planningDraft.details} onChange={event => setPlanningDraft(draft => ({ ...draft, details: event.target.value }))} placeholder="Prep details / GM-facing description" className="rounded bg-zinc-900 p-2 text-white" />
                <div className="grid gap-2 md:grid-cols-2">
                  <input value={planningDraft.tone} onChange={event => setPlanningDraft(draft => ({ ...draft, tone: event.target.value }))} placeholder="Tone, e.g. paranoid campus gothic" className="rounded bg-zinc-900 p-2 text-white" />
                  <input value={planningDraft.dramaticQuestion} onChange={event => setPlanningDraft(draft => ({ ...draft, dramaticQuestion: event.target.value }))} placeholder="Dramatic question" className="rounded bg-zinc-900 p-2 text-white" />
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {[
                    ['tagsText', 'Tags'],
                    ['linkedEntitiesText', 'Linked entities'],
                    ['secretsText', 'Secrets'],
                    ['cluesText', 'Clues'],
                    ['hooksText', 'Hooks'],
                  ].map(([field, label]) => (
                    <label key={field} className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      {label}
                      <textarea rows={3} value={planningDraft[field]} onChange={event => setPlanningDraft(draft => ({ ...draft, [field]: event.target.value }))} placeholder="One per line or comma-separated" className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                    </label>
                  ))}
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Notes
                    <textarea rows={3} value={planningDraft.notes} onChange={event => setPlanningDraft(draft => ({ ...draft, notes: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                  </label>
                </div>
                <button onClick={() => savePlanningItem()} disabled={loading || !planningDraft.title.trim()} className="w-fit rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">
                  {planningDraft.id ? 'Save planning item' : 'Create planning item'}
                </button>
              </div>
            </div>
          </div>
        </section>
      <section id="director-advancement" data-director-group-panel="advancement" className="director-console-section director-console-section--danger mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
          <h2 className="font-semibold">GM world advancement</h2>
          <p className="mt-1 text-xs text-zinc-500">
            Manual only. Use this when time meaningfully passes through waiting, travel, cleanup, offscreen action, or a scene transition.
          </p>
          <div className="mt-3 grid gap-2 md:grid-cols-[8rem_1fr_auto]">
            <label className="grid gap-1">
              <span className="text-xs uppercase tracking-wide text-zinc-500">Minutes</span>
              <input
                type="number"
                min="1"
                max="720"
                value={worldAdvanceMinutes}
                onChange={event => setWorldAdvanceMinutes(event.target.value)}
                className="rounded bg-zinc-900 p-2 text-white"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs uppercase tracking-wide text-zinc-500">GM reason</span>
              <input
                value={worldAdvanceReason}
                onChange={event => setWorldAdvanceReason(event.target.value)}
                placeholder="Example: The player spends ten minutes investigating the scene."
                className="rounded bg-zinc-900 p-2 text-white"
              />
            </label>
            <button
              onClick={manuallyAdvanceWorld}
              disabled={loading}
              className="self-end rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50"
            >
              Advance world
            </button>
          </div>
          {latestWorldAdvance && (
            <details className="mt-3 rounded border border-emerald-900 bg-emerald-950/30 p-3" open>
              <summary className="cursor-pointer font-semibold text-emerald-100">Latest world advancement</summary>
              <div className="mt-2 space-y-2 text-zinc-200">
                <p>{latestWorldAdvance.summary}</p>
                <p className="text-xs text-zinc-500">
                  {latestWorldAdvance.payload?.minutes ? `${latestWorldAdvance.payload.minutes} minute${latestWorldAdvance.payload.minutes === 1 ? '' : 's'}` : 'Elapsed time unknown'}
                  {latestWorldAdvance.payload?.reason ? ` — ${latestWorldAdvance.payload.reason}` : ''}
                </p>
                {latestWorldAdvance.payload?.acceptedUpdates?.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-emerald-300">Accepted changes</p>
                    <ul className="mt-1 list-inside list-disc space-y-1 text-sm">
                      {latestWorldAdvance.payload.acceptedUpdates.map((update, index) => (
                        <li key={`${update.type}-${index}`}>{describeWorldUpdate(update)}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {latestWorldAdvance.payload?.rejectedUpdates?.length > 0 && (
                  <div className="rounded border border-amber-900 bg-amber-950/30 p-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">Rejected changes</p>
                    <ul className="mt-1 list-inside list-disc space-y-1 text-sm text-amber-100">
                      {latestWorldAdvance.payload.rejectedUpdates.map((update, index) => (
                        <li key={`${update.type || 'unknown'}-${index}`}>{update.type || 'unknown'}: {update.reason || 'Rejected by validation.'}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!latestWorldAdvance.payload?.acceptedUpdates?.length && !latestWorldAdvance.payload?.rejectedUpdates?.length && (
                  <p className="text-xs text-zinc-500">No validated state changes were recorded for this advancement.</p>
                )}
              </div>
            </details>
          )}
          <section className="mt-3 rounded border border-purple-900/70 bg-purple-950/20 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-purple-100">Between-session / offscreen update</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  Generate proposed offscreen changes for GM review. Nothing is applied until you press Apply proposal.
                </p>
              </div>
              <span className="rounded-full border border-purple-800 bg-purple-950/60 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.16em] text-purple-100">
                proposal first
              </span>
            </div>
            <div className="mt-3 grid gap-2 md:grid-cols-[8rem_10rem_1fr]">
              <label className="grid gap-1">
                <span className="text-xs uppercase tracking-wide text-zinc-500">Minutes</span>
                <input
                  type="number"
                  min="1"
                  max="43200"
                  value={offscreenMinutes}
                  onChange={event => setOffscreenMinutes(event.target.value)}
                  className="rounded bg-zinc-900 p-2 text-white"
                />
              </label>
              <label className="grid gap-1">
                <span className="text-xs uppercase tracking-wide text-zinc-500">Intensity</span>
                <select value={offscreenIntensity} onChange={event => setOffscreenIntensity(event.target.value)} className="rounded bg-zinc-900 p-2 text-white">
                  <option value="quiet">quiet</option>
                  <option value="normal">normal</option>
                  <option value="volatile">volatile</option>
                </select>
              </label>
              <label className="grid gap-1">
                <span className="text-xs uppercase tracking-wide text-zinc-500">Reason / scope</span>
                <input
                  value={offscreenReason}
                  onChange={event => setOffscreenReason(event.target.value)}
                  placeholder="Example: Three nights pass while the player lays low."
                  className="rounded bg-zinc-900 p-2 text-white"
                />
              </label>
            </div>
            <label className="mt-2 grid gap-1">
              <span className="text-xs uppercase tracking-wide text-zinc-500">Focus, one per line or comma-separated</span>
              <textarea
                rows={3}
                value={offscreenFocusText}
                onChange={event => setOffscreenFocusText(event.target.value)}
                placeholder={'Nora\nElena\nEvidence Containment\nlate-night lounge staff'}
                className="rounded bg-zinc-900 p-2 text-white"
              />
            </label>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={generateOffscreenProposal}
                disabled={offscreenLoading || loading}
                className="rounded bg-purple-800 px-3 py-2 hover:bg-purple-700 disabled:opacity-50"
              >
                {offscreenLoading ? 'Thinking...' : 'Generate proposal'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOffscreenProposal(null);
                  setSelectedOffscreenUpdateIndexes([]);
                }}
                disabled={!offscreenProposal || offscreenLoading}
                className="rounded border border-zinc-700 bg-zinc-950 px-3 py-2 hover:border-purple-400 disabled:opacity-50"
              >
                Clear proposal
              </button>
            </div>
            {offscreenProposal && (
              <details className="mt-3 rounded border border-purple-800/70 bg-black/35 p-3" open>
                <summary className="cursor-pointer font-semibold text-purple-100">Review proposed offscreen update</summary>
                <div className="mt-3 space-y-3 text-sm text-zinc-300">
                  <p>{offscreenProposal.summary}</p>
                  <p className="text-xs text-zinc-500">
                    {offscreenProposal.minutes} minute{offscreenProposal.minutes === 1 ? '' : 's'} · {offscreenProposal.intensity} · {offscreenProposal.reason}
                  </p>
                  {offscreenProposal.focus?.length > 0 && (
                    <p className="text-xs text-zinc-400">Focus: {offscreenProposal.focus.join(', ')}</p>
                  )}
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="rounded border border-emerald-900/70 bg-emerald-950/20 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-300">
                          Valid updates selected ({selectedOffscreenUpdateIndexes.length}/{offscreenProposal.acceptedUpdates?.length || 0})
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOffscreenUpdateIndexes((offscreenProposal.acceptedUpdates || []).map((_, index) => index))}
                            className="rounded border border-emerald-800 bg-emerald-950/40 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-emerald-100 hover:bg-emerald-900"
                          >
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedOffscreenUpdateIndexes([])}
                            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-200 hover:border-emerald-500"
                          >
                            None
                          </button>
                        </div>
                      </div>
                      <ul className="mt-2 space-y-2">
                        {(offscreenProposal.acceptedUpdates || []).map((update, index) => (
                          <li key={`${update.type}-${index}`} className="rounded border border-emerald-900/50 bg-black/25 p-2">
                            <label className="flex gap-2">
                              <input
                                type="checkbox"
                                checked={selectedOffscreenUpdateIndexes.includes(index)}
                                onChange={event => setSelectedOffscreenUpdateIndexes(current => (
                                  event.target.checked
                                    ? Array.from(new Set([...current, index])).sort((a, b) => a - b)
                                    : current.filter(item => item !== index)
                                ))}
                                className="mt-1"
                              />
                              <span>
                                <span className="block">{describeWorldUpdate(update)}</span>
                                <span className="mt-1 block text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">{update.type}</span>
                              </span>
                            </label>
                          </li>
                        ))}
                        {!offscreenProposal.acceptedUpdates?.length && <li className="list-none text-zinc-500">No valid updates proposed.</li>}
                      </ul>
                    </div>
                    <div className="rounded border border-amber-900/70 bg-amber-950/20 p-3">
                      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-300">Rejected by validation ({offscreenProposal.rejectedUpdates?.length || 0})</p>
                      <ul className="mt-2 space-y-2">
                        {(offscreenProposal.rejectedUpdates || []).map((update, index) => (
                          <li key={`${update.type || 'unknown'}-${index}`} className="rounded border border-amber-900/50 bg-black/25 p-2">
                            <p className="font-medium text-amber-100">{update.type || 'unknown'}: {update.reason || 'Rejected by validation.'}</p>
                            <p className="mt-1 text-xs text-amber-50/80">{validationHintForRejectedUpdate(update)}</p>
                            <details className="mt-2 rounded border border-zinc-800 bg-zinc-950/70 p-2">
                              <summary className="cursor-pointer text-[0.65rem] font-semibold uppercase tracking-[0.16em] text-zinc-400">Attempted update</summary>
                              <pre className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap text-xs text-zinc-400">{JSON.stringify(update, null, 2)}</pre>
                            </details>
                          </li>
                        ))}
                        {!offscreenProposal.rejectedUpdates?.length && <li className="list-none text-zinc-500">No rejected updates.</li>}
                      </ul>
                    </div>
                  </div>
                  {offscreenProposal.telemetry?.totals && (
                    <p className="text-xs text-zinc-500">
                      Proposal generation: ~{formatNumber(offscreenProposal.telemetry.totals.totalTokensApprox || 0)} tokens
                      {offscreenProposal.telemetry.totals.estimatedCostUsd !== null && offscreenProposal.telemetry.totals.estimatedCostUsd !== undefined ? ` · ${formatCost(offscreenProposal.telemetry.totals.estimatedCostUsd)}` : ''}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={applyCurrentOffscreenProposal}
                      disabled={offscreenLoading || !selectedOffscreenUpdateIndexes.length}
                      className="rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50"
                    >
                      Apply selected
                    </button>
                    <button
                      type="button"
                      onClick={generateOffscreenProposal}
                      disabled={offscreenLoading}
                      className="rounded border border-purple-700 bg-purple-950/40 px-3 py-2 hover:bg-purple-900 disabled:opacity-50"
                    >
                      Regenerate
                    </button>
                  </div>
                </div>
              </details>
            )}
          </section>
        </section>
      <section id="director-characters" data-director-group-panel="characters" className="director-console-section mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
          <h2 className="font-semibold">Characters and actors</h2>
          <p className="mt-1 text-xs text-zinc-500">Detailed actor/resource inspector. The compact player sheet above the chat is the primary table view.</p>
          <div className="mt-3 rounded border border-red-950 bg-red-950/20 p-3">
            <p className="font-semibold text-red-100">{playerActor?.name || 'Player character'}</p>
            <div className="mt-2 grid gap-2 md:grid-cols-5">
              {[
                ['hunger', hungerUi.label, hungerUi.min ?? 0, hungerUi.max ?? 5],
                ['superficialHealth', healthUi.superficialLabel || 'Superficial health', 0, playerMaxHealth],
                ['aggravatedHealth', healthUi.aggravatedLabel || 'Aggravated health', 0, playerMaxHealth],
                ['superficialWillpower', willpowerUi.superficialLabel || 'Superficial willpower', 0, playerMaxWillpower],
                ['aggravatedWillpower', willpowerUi.aggravatedLabel || 'Aggravated willpower', 0, playerMaxWillpower],
              ].map(([field, label, min, max]) => (
                <label key={field} className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  {label}
                  <input
                    type="number"
                    min={min}
                    max={max}
                    value={playerResourceDraft[field]}
                    onChange={event => setPlayerResourceDraft(draft => ({ ...draft, [field]: Number(event.target.value) }))}
                    className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                  />
                </label>
              ))}
            </div>
            <button onClick={savePlayerResources} disabled={loading} className="mt-3 rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save {playerActor?.name || 'player'} resources</button>
            {playerActor?.traits?.length > 0 && (
              <div className="mt-3 rounded border border-red-900/60 bg-zinc-950/60 p-2 text-xs text-zinc-300">
                <p className="font-semibold uppercase tracking-wide text-red-200">Stored sheet traits</p>
                {traitSummary(playerActor.traits, 'attribute') && (
                  <p className="mt-1"><span className="text-zinc-500">Attributes:</span> {traitSummary(playerActor.traits, 'attribute')}</p>
                )}
                {traitSummary(playerActor.traits, 'skill') && (
                  <p className="mt-1"><span className="text-zinc-500">Skills:</span> {traitSummary(playerActor.traits, 'skill')}</p>
                )}
                <p className="mt-1 text-zinc-500">Roll requests now use these stored traits when the pool description matches Attribute + Skill.</p>
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {(campaignState?.world?.actors || []).filter(actor => actor.id !== playerActor?.id).map(actor => (
              <div key={actor.id} className="rounded border border-zinc-800 bg-zinc-900/60 p-2">
                <p className="font-medium">{actor.name} <span className="text-xs text-zinc-500">({actor.type})</span></p>
                <p className="text-xs text-zinc-500">Status: {actor.status}</p>
                {actor.resources ? (
                  <p className="mt-1 text-xs text-zinc-400">
                    {hungerUi.shortLabel || hungerUi.label} {actor.resources.hunger} · {healthUi.shortLabel || healthUi.label} {formatDamagePair(actor.resources, healthUi, 'superficialHealth', 'aggravatedHealth')} · {willpowerUi.shortLabel || willpowerUi.label} {formatDamagePair(actor.resources, willpowerUi, 'superficialWillpower', 'aggravatedWillpower')}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-zinc-600">No tracked resources yet.</p>
                )}
              </div>
            ))}
          </div>
        </section>
        {campaignState?.world?.sceneState && (
      <section id="director-scene" data-director-group-panel="scene" className="director-console-section mt-3 rounded border border-zinc-700 bg-zinc-900/70 p-3">
            <h2 className="font-semibold">Current scene state</h2>
            <p className="mt-1 text-zinc-300">
              <span className="text-zinc-500">Location:</span> {campaignState.world.sceneState.location || 'Unspecified'}
            </p>
            {campaignState.world.sceneState.summary && <p className="mt-1 text-zinc-300">{campaignState.world.sceneState.summary}</p>}
            {campaignState.world.sceneState.zones?.length > 0 && (
              <div className="mt-2 text-zinc-300">
                <p className="font-medium">Zones</p>
                <ul className="mt-1 space-y-1">
                  {campaignState.world.sceneState.zones.map((zone, index) => (
                    <li key={`${zone.name}-${index}`}>
                      <span className="font-medium">{zone.name}</span>
                      {zone.description && <span> — {zone.description}</span>}
                      {zone.status && <span className="text-zinc-500"> ({zone.status})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {campaignState.world.sceneState.routes?.length > 0 && (
              <div className="mt-2 text-zinc-300">
                <p className="font-medium">Routes and exits</p>
                <ul className="mt-1 space-y-1">
                  {campaignState.world.sceneState.routes.map((route, index) => (
                    <li key={`${route.name}-${index}`}>
                      <span className="font-medium">{route.name}</span>
                      {(route.from || route.to) && <span className="text-zinc-500"> [{route.from || '?'} → {route.to || '?'}]</span>}
                      {route.status && <span> — {route.status}</span>}
                      {route.visibility === 'gm' && <span className="text-amber-300"> (GM)</span>}
                      {route.knownBy?.length > 0 && <span className="block pl-3 text-xs text-zinc-500">known by: {route.knownBy.join(', ')}</span>}
                      {route.details && <span className="block pl-3 text-xs text-zinc-500">{route.details}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {campaignState.world.sceneState.participants?.length > 0 && (
              <ul className="mt-2 space-y-1 text-zinc-300">
                {campaignState.world.sceneState.participants.map((participant, index) => (
                  <li key={`${participant.name}-${index}`} className={participant.visibility === 'gm' ? 'rounded border border-amber-900 bg-amber-950/20 p-2' : ''}>
                    <span className="font-medium">{participant.name}</span>
                    {participant.visibility === 'gm' && <span className="ml-2 rounded bg-amber-900 px-1.5 py-0.5 text-[0.65rem] uppercase tracking-wide text-amber-100">GM hidden</span>}
                    {participant.zone && <span className="text-zinc-500"> [{participant.zone}]</span>}
                    {awarenessLine(participant) && <span className="block pl-3 text-xs text-zinc-500">{awarenessLine(participant)}</span>}
                    {participant.position && <span> — {participant.position}</span>}
                    {participant.activity && <span className="text-zinc-500"> ({participant.activity})</span>}
                  </li>
                ))}
              </ul>
            )}
            {campaignState.world.sceneState.visibleThreats?.length > 0 && (
              <p className="mt-2 text-amber-200">Visible threats: {campaignState.world.sceneState.visibleThreats.join('; ')}</p>
            )}
            {campaignState.world.sceneState.openQuestions?.length > 0 && (
              <p className="mt-1 text-blue-200">Open questions: {campaignState.world.sceneState.openQuestions.join('; ')}</p>
            )}
            {campaignState.world.sceneState.recentBeats?.length > 0 && (
              <div className="mt-2 text-zinc-300">
                <p className="font-medium">Recent scene beats</p>
                <ol className="mt-1 list-inside list-decimal space-y-1 text-zinc-400">
                  {campaignState.world.sceneState.recentBeats.map((beat, index) => <li key={`${beat}-${index}`}>{beat}</li>)}
                </ol>
              </div>
            )}
            {sceneDraft && (
              <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
                <summary className="cursor-pointer font-semibold text-zinc-200">GM scene override</summary>
                <div className="mt-3 grid gap-3">
                  <label className="grid gap-1">
                    <span className="text-xs uppercase tracking-wide text-zinc-500">Location</span>
                    <input
                      value={sceneDraft.location}
                      onChange={event => setSceneDraft(draft => ({ ...draft, location: event.target.value }))}
                      className="rounded bg-zinc-900 p-2 text-white"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs uppercase tracking-wide text-zinc-500">Summary</span>
                    <textarea
                      rows={2}
                      value={sceneDraft.summary}
                      onChange={event => setSceneDraft(draft => ({ ...draft, summary: event.target.value }))}
                      className="rounded bg-zinc-900 p-2 text-white"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs uppercase tracking-wide text-zinc-500">Zones JSON</span>
                    <textarea
                      rows={6}
                      value={sceneDraft.zonesJson}
                      onChange={event => setSceneDraft(draft => ({ ...draft, zonesJson: event.target.value }))}
                      className="font-mono rounded bg-zinc-900 p-2 text-xs text-white"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs uppercase tracking-wide text-zinc-500">Routes JSON</span>
                    <textarea
                      rows={5}
                      value={sceneDraft.routesJson}
                      onChange={event => setSceneDraft(draft => ({ ...draft, routesJson: event.target.value }))}
                      className="font-mono rounded bg-zinc-900 p-2 text-xs text-white"
                    />
                  </label>
                  <label className="grid gap-1">
                    <span className="text-xs uppercase tracking-wide text-zinc-500">Participants JSON</span>
                    <textarea
                      rows={8}
                      value={sceneDraft.participantsJson}
                      onChange={event => setSceneDraft(draft => ({ ...draft, participantsJson: event.target.value }))}
                      className="font-mono rounded bg-zinc-900 p-2 text-xs text-white"
                    />
                  </label>
                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="grid gap-1">
                      <span className="text-xs uppercase tracking-wide text-zinc-500">Visible threats, one per line</span>
                      <textarea
                        rows={5}
                        value={sceneDraft.visibleThreatsText}
                        onChange={event => setSceneDraft(draft => ({ ...draft, visibleThreatsText: event.target.value }))}
                        className="rounded bg-zinc-900 p-2 text-white"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-xs uppercase tracking-wide text-zinc-500">Recent beats, one per line</span>
                      <textarea
                        rows={5}
                        value={sceneDraft.recentBeatsText}
                        onChange={event => setSceneDraft(draft => ({ ...draft, recentBeatsText: event.target.value }))}
                        className="rounded bg-zinc-900 p-2 text-white"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-xs uppercase tracking-wide text-zinc-500">Open questions, one per line</span>
                      <textarea
                        rows={5}
                        value={sceneDraft.openQuestionsText}
                        onChange={event => setSceneDraft(draft => ({ ...draft, openQuestionsText: event.target.value }))}
                        className="rounded bg-zinc-900 p-2 text-white"
                      />
                    </label>
                    <label className="grid gap-1">
                      <span className="text-xs uppercase tracking-wide text-zinc-500">GM notes, one per line</span>
                      <textarea
                        rows={5}
                        value={sceneDraft.gmNotesText}
                        onChange={event => setSceneDraft(draft => ({ ...draft, gmNotesText: event.target.value }))}
                        className="rounded bg-zinc-900 p-2 text-white"
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={saveSceneStateOverride} disabled={loading} className="rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save scene override</button>
                    <button onClick={() => setSceneDraft(sceneStateToDraft(campaignState.world.sceneState))} disabled={loading} className="rounded bg-zinc-700 px-3 py-2 hover:bg-zinc-600 disabled:opacity-50">Reset draft</button>
                  </div>
                </div>
              </details>
            )}
          </section>
        )}
        {selectedDossierEntity && (
      <section id="director-dossier" data-director-group-panel="characters" className="director-console-section mt-3 rounded border border-red-950/70 bg-black/45 p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-red-100">World Dossier</h2>
                <p className="mt-1 text-xs text-zinc-500">
                  Focused record for one actor, faction, location, or object: facts, knowledge, pressure, relationships, and recent consequences.
                </p>
              </div>
              <label className="grid min-w-56 gap-1 text-xs uppercase tracking-wide text-zinc-500">
                Subject
                <select
                  value={selectedDossierEntity.id}
                  onChange={event => setSelectedDossierEntityId(event.target.value)}
                  className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                >
                  {dossierEntities.map(entity => <option key={entity.id} value={entity.id}>{entity.name} ({entity.type})</option>)}
                </select>
              </label>
            </div>
            <div className="mt-3 rounded border border-red-950/60 bg-zinc-950/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-lg font-semibold text-zinc-100">{selectedDossierEntity.name}</p>
                  <p className="text-xs uppercase tracking-[0.16em] text-zinc-500">{selectedDossierEntity.type} · {selectedDossierEntity.status}</p>
                </div>
                {selectedDossierActor?.resources && (
                  <p className="rounded border border-red-900/60 bg-red-950/30 px-3 py-1 text-xs text-red-100">
                    {hungerUi.shortLabel || hungerUi.label} {selectedDossierActor.resources.hunger} · {healthUi.shortLabel || healthUi.label} {formatDamagePair(selectedDossierActor.resources, healthUi, 'superficialHealth', 'aggravatedHealth')} · {willpowerUi.shortLabel || willpowerUi.label} {formatDamagePair(selectedDossierActor.resources, willpowerUi, 'superficialWillpower', 'aggravatedWillpower')}
                  </p>
                )}
              </div>
              {selectedDossierActor?.metadata?.intentProfile && (
                <div className="mt-3 rounded border border-purple-900/60 bg-purple-950/20 p-3 text-sm text-zinc-300">
                  <p className="font-semibold text-purple-100">Intent profile</p>
                  <p className="mt-1 text-xs uppercase tracking-[0.16em] text-zinc-500">
                    {selectedDossierActor.metadata.intentProfile.disposition || 'unknown'} · {selectedDossierActor.metadata.intentProfile.priority || 'medium'} priority · {selectedDossierActor.metadata.intentProfile.visibility || 'gm'}
                  </p>
                  {selectedDossierActor.metadata.intentProfile.motivation && <p className="mt-2"><span className="text-zinc-500">Motive:</span> {selectedDossierActor.metadata.intentProfile.motivation}</p>}
                  {selectedDossierActor.metadata.intentProfile.currentPlan && <p className="mt-1"><span className="text-zinc-500">Plan:</span> {selectedDossierActor.metadata.intentProfile.currentPlan}</p>}
                  {selectedDossierActor.metadata.intentProfile.nextMoves?.length > 0 && <p className="mt-1"><span className="text-zinc-500">Next:</span> {selectedDossierActor.metadata.intentProfile.nextMoves.join('; ')}</p>}
                </div>
              )}
              {dossierSceneParticipant && (
                <div className="mt-3 rounded border border-blue-900/60 bg-blue-950/20 p-3 text-sm text-zinc-300">
                  <p className="font-semibold text-blue-100">Current scene presence</p>
                  <p className="mt-1">{dossierSceneParticipant.zone || 'scene'}{dossierSceneParticipant.position ? ` — ${dossierSceneParticipant.position}` : ''}{dossierSceneParticipant.activity ? ` (${dossierSceneParticipant.activity})` : ''}</p>
                  {awarenessLine(dossierSceneParticipant) && <p className="mt-1 text-xs text-zinc-500">{awarenessLine(dossierSceneParticipant)}</p>}
                </div>
              )}
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <article className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <h3 className="font-semibold text-zinc-100">Facts about {selectedDossierEntity.name}</h3>
                <ul className="mt-2 space-y-2 text-sm text-zinc-300">
                  {[...dossierSubjectFacts, ...dossierMentionedFacts].slice(0, 8).map(fact => (
                    <li key={fact.id} className="rounded border border-zinc-800 bg-black/35 p-2">
                      <p>{fact.content}</p>
                      <p className="mt-1 text-[0.65rem] uppercase tracking-[0.16em] text-zinc-500">{fact.predicate} · {fact.visibility} · {fact.provenance}</p>
                    </li>
                  ))}
                  {dossierSubjectFacts.length + dossierMentionedFacts.length === 0 && <li className="text-zinc-500">No focused facts recorded yet.</li>}
                </ul>
              </article>
              <article className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <h3 className="font-semibold text-zinc-100">Knowledge map</h3>
                <div className="mt-2 grid gap-2 text-sm text-zinc-300">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">What they know</p>
                    <ul className="mt-1 space-y-1">
                      {dossierKnowledgeHeld.slice(0, 5).map(item => <li key={item.id}>{item.content} <span className="text-zinc-500">({item.confidence}, {item.visibility})</span></li>)}
                      {dossierKnowledgeHeld.length === 0 && <li className="text-zinc-500">No held knowledge recorded.</li>}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Who knows about them</p>
                    <ul className="mt-1 space-y-1">
                      {dossierKnowledgeAbout.slice(0, 5).map(item => <li key={`${item.id}-about`}>{item.entity}: {item.content} <span className="text-zinc-500">({item.confidence})</span></li>)}
                      {dossierKnowledgeAbout.length === 0 && <li className="text-zinc-500">No knowledge about this subject recorded.</li>}
                    </ul>
                  </div>
                </div>
              </article>
              <article className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <h3 className="font-semibold text-zinc-100">Recent consequences</h3>
                <ul className="mt-2 space-y-2 text-sm text-zinc-300">
                  {dossierConsequences.slice(0, 6).map(entry => (
                    <li key={entry.id} className="rounded border border-zinc-800 bg-black/35 p-2">
                      <div className="flex flex-wrap justify-between gap-2">
                        <p className="font-medium text-zinc-100">{entry.title}</p>
                        <span className={`rounded-full border px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.12em] ${consequenceCategoryClass(entry.category)}`}>{String(entry.category || 'event').replace(/-/g, ' ')}</span>
                      </div>
                      <p className="mt-1">{entry.summary}</p>
                      {entry.explanation && <p className="mt-1 text-xs text-red-100">Why: {entry.explanation}</p>}
                    </li>
                  ))}
                  {dossierConsequences.length === 0 && <li className="text-zinc-500">No recent consequences mention this subject.</li>}
                </ul>
              </article>
              <article className="rounded border border-zinc-800 bg-zinc-950/70 p-3">
                <h3 className="font-semibold text-zinc-100">Pressure and ties</h3>
                <div className="mt-2 grid gap-3 text-sm text-zinc-300">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Agendas</p>
                    <ul className="mt-1 space-y-1">
                      {dossierAgendas.slice(0, 5).map(agenda => <li key={agenda.id}>{agenda.name}: pressure {agenda.pressure}/6 <span className="text-zinc-500">({agenda.status})</span></li>)}
                      {dossierAgendas.length === 0 && <li className="text-zinc-500">No agendas directly mention this subject.</li>}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Relationships</p>
                    <ul className="mt-1 space-y-1">
                      {dossierRelationships.slice(0, 6).map((relationship, index) => <li key={`${relationship.from}-${relationship.to}-${relationship.kind}-${index}`}>{relationship.from} → {relationship.to}: {relationship.kind}{relationship.value !== null && relationship.value !== undefined ? ` ${relationship.value}` : ''} <span className="text-zinc-500">({relationship.visibility})</span></li>)}
                      {dossierRelationships.length === 0 && <li className="text-zinc-500">No relationships recorded.</li>}
                    </ul>
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-500">Relationship memories</p>
                    <ul className="mt-1 space-y-2">
                      {dossierRelationshipMemories.slice(0, 6).map(memory => (
                        <li key={memory.id || `${memory.source}-${memory.target}`} className="rounded border border-zinc-800 bg-black/35 p-2">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="font-medium text-zinc-100">{memory.source} → {memory.target}</p>
                            <button type="button" onClick={() => setRelationshipMemoryDraft(relationshipMemoryToDraft(memory))} className="rounded border border-red-900/70 px-2 py-0.5 text-[0.65rem] uppercase tracking-[0.14em] text-red-100 hover:bg-red-950/50">Edit</button>
                          </div>
                          <p className="mt-1 text-red-100">{memory.currentFeeling || 'No current feeling recorded.'}</p>
                          {memory.reason && <p className="mt-1 text-xs text-zinc-400">Why: {memory.reason}</p>}
                          {memory.scores && Object.keys(memory.scores).length > 0 && <p className="mt-1 text-[0.65rem] uppercase tracking-[0.12em] text-zinc-500">{Object.entries(memory.scores).map(([key, value]) => `${key} ${value}`).join(' / ')}</p>}
                        </li>
                      ))}
                      {dossierRelationshipMemories.length === 0 && <li className="text-zinc-500">No relationship memories recorded.</li>}
                    </ul>
                  </div>
                </div>
              </article>
            </div>
            <details className="mt-3 rounded border border-red-950/70 bg-black/45 p-3">
              <summary className="cursor-pointer font-semibold text-red-100">GM relationship memory editor</summary>
              <p className="mt-2 text-sm text-zinc-400">Directional emotional continuity. Source is whose feelings changed; target is who they feel that way about. Hidden/private feelings should usually stay GM-visible.</p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Source
                  <select value={relationshipMemoryDraft.source} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, source: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                    <option value="">Choose source</option>
                    {dossierEntities.map(entity => <option key={entity.id} value={entity.name}>{entity.name}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Target
                  <select value={relationshipMemoryDraft.target} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, target: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                    <option value="">Choose target</option>
                    {dossierEntities.map(entity => <option key={entity.id} value={entity.name}>{entity.name}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500 md:col-span-2">
                  Current feeling
                  <input value={relationshipMemoryDraft.currentFeeling} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, currentFeeling: event.target.value }))} placeholder="loyal but alarmed" className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500 md:col-span-2">
                  Reason
                  <textarea rows={3} value={relationshipMemoryDraft.reason} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, reason: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Scores JSON
                  <textarea rows={7} value={relationshipMemoryDraft.scoresJson} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, scoresJson: event.target.value }))} className="rounded bg-zinc-900 p-2 font-mono text-xs normal-case text-white" />
                </label>
                <div className="grid gap-2">
                  {[
                    ['debtsText', 'Debts'],
                    ['promisesText', 'Promises'],
                    ['leverageText', 'Leverage'],
                    ['boundariesText', 'Boundaries'],
                    ['sharedHistoryText', 'Shared history'],
                  ].map(([field, label]) => (
                    <label key={field} className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      {label}
                      <textarea rows={2} value={relationshipMemoryDraft[field]} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, [field]: event.target.value }))} placeholder="One per line" className="rounded bg-zinc-900 p-2 text-sm normal-case text-white" />
                    </label>
                  ))}
                </div>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Visibility
                  <select value={relationshipMemoryDraft.visibility} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                    <option value="gm">GM hidden</option>
                    <option value="player">Player visible</option>
                  </select>
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Notes
                  <textarea rows={3} value={relationshipMemoryDraft.notes} onChange={event => setRelationshipMemoryDraft(draft => ({ ...draft, notes: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
              </div>
              <button onClick={saveRelationshipMemory} disabled={loading || !relationshipMemoryDraft.source || !relationshipMemoryDraft.target} className="mt-3 rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save relationship memory</button>
            </details>
          </section>
        )}
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div id="director-entities" data-director-group-panel="characters">
            <h2 className="font-semibold">Entities ({campaignState?.world?.entities?.length || 0})</h2>
            <ul className="mt-1 space-y-1 text-zinc-300">
              {(campaignState?.world?.entities || []).map(entity => <li key={entity.id}>{entity.name} <span className="text-zinc-500">({entity.type})</span></li>)}
            </ul>
            <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
              <summary className="cursor-pointer font-semibold text-zinc-200">NPC intent profiles</summary>
              <p className="mt-2 text-sm text-zinc-400">GM-only motivation layer for simulated-world behavior. These profiles guide future offscreen action but do not make NPCs act automatically yet.</p>
              {intentActors.length > 0 ? (
                <div className="mt-3 space-y-3">
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Actor
                    <select
                      value={selectedIntentActor?.id || ''}
                      onChange={event => {
                        const actor = intentActors.find(item => item.id === event.target.value);
                        setSelectedIntentActorId(event.target.value);
                        setIntentProfileDraft(intentProfileToDraft(actor?.metadata?.intentProfile));
                      }}
                      className="rounded bg-zinc-900 p-2 text-base normal-case text-white"
                    >
                      {intentActors.map(actor => <option key={actor.id} value={actor.id}>{actor.name} ({actor.type})</option>)}
                    </select>
                  </label>
                  {selectedIntentActor?.metadata?.intentProfile && (
                    <div className="rounded border border-red-950/60 bg-black/40 p-3 text-sm text-zinc-300">
                      <p className="font-semibold text-red-100">{selectedIntentActor.name}: {selectedIntentActor.metadata.intentProfile.disposition || 'unknown'} / {selectedIntentActor.metadata.intentProfile.priority || 'medium'} priority</p>
                      {selectedIntentActor.metadata.intentProfile.motivation && <p className="mt-1"><span className="text-zinc-500">Motive:</span> {selectedIntentActor.metadata.intentProfile.motivation}</p>}
                      {selectedIntentActor.metadata.intentProfile.currentPlan && <p className="mt-1"><span className="text-zinc-500">Plan:</span> {selectedIntentActor.metadata.intentProfile.currentPlan}</p>}
                      {selectedIntentActor.metadata.intentProfile.nextMoves?.length > 0 && <p className="mt-1"><span className="text-zinc-500">Next:</span> {selectedIntentActor.metadata.intentProfile.nextMoves.join('; ')}</p>}
                    </div>
                  )}
                  <div className="grid gap-2 md:grid-cols-3">
                    <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      Disposition
                      <select value={intentProfileDraft.disposition} onChange={event => setIntentProfileDraft(draft => ({ ...draft, disposition: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                        {['unknown', 'ally', 'friendly', 'neutral', 'wary', 'hostile', 'afraid', 'dependent'].map(value => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      Priority
                      <select value={intentProfileDraft.priority} onChange={event => setIntentProfileDraft(draft => ({ ...draft, priority: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                        {['low', 'medium', 'high'].map(value => <option key={value} value={value}>{value}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      Visibility
                      <select value={intentProfileDraft.visibility} onChange={event => setIntentProfileDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                        <option value="gm">gm</option>
                        <option value="player">player</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2">
                    <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      Motivation
                      <textarea rows={3} value={intentProfileDraft.motivation} onChange={event => setIntentProfileDraft(draft => ({ ...draft, motivation: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                    </label>
                    <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                      Current plan
                      <textarea rows={3} value={intentProfileDraft.currentPlan} onChange={event => setIntentProfileDraft(draft => ({ ...draft, currentPlan: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                    </label>
                    {[
                      ['goalsText', 'Goals'],
                      ['fearsText', 'Fears'],
                      ['leverageText', 'Leverage'],
                      ['loyaltiesText', 'Loyalties'],
                      ['resourcesText', 'Resources'],
                      ['boundariesText', 'Boundaries'],
                      ['nextMovesText', 'Next moves'],
                      ['secretsText', 'Secrets'],
                    ].map(([field, label]) => (
                      <label key={field} className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                        {label}
                        <textarea rows={3} value={intentProfileDraft[field]} onChange={event => setIntentProfileDraft(draft => ({ ...draft, [field]: event.target.value }))} placeholder="One per line" className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                      </label>
                    ))}
                  </div>
                  <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                    Notes
                    <textarea rows={4} value={intentProfileDraft.notes} onChange={event => setIntentProfileDraft(draft => ({ ...draft, notes: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                  </label>
                  <button onClick={saveIntentProfile} disabled={loading || !selectedIntentActor?.id} className="rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save intent profile</button>
                </div>
              ) : (
                <p className="mt-2 text-zinc-500">No actors available yet. Add scene participants or import/create NPCs first.</p>
              )}
            </details>
          </div>
          <div id="director-pressure" data-director-group-panel="pressure">
            <h2 className="font-semibold">Clocks</h2>
            <ul className="mt-1 space-y-2 text-zinc-300">
              {(campaignState?.world?.clocks || []).map(clock => <li key={clock.id}><span className="font-medium">{clock.name}</span>: {clock.currentValue}/{clock.targetValue}<span className="block text-zinc-500">{clock.description}</span></li>)}
            </ul>
          </div>
          <div data-director-group-panel="pressure">
            <h2 className="font-semibold">Agendas</h2>
            <ul className="mt-1 space-y-2 text-zinc-300">
              {(campaignState?.world?.agendas || []).map(agenda => (
                <li key={agenda.id}>
                  <span className="font-medium">{agenda.name}</span>: pressure {agenda.pressure}/6 <span className="text-zinc-500">({agenda.pressureBand || 'low'}, {agenda.status}, {agenda.visibility})</span>
                  <span className="block text-zinc-500">{agenda.goal}</span>
                  <span className="block text-zinc-400">{agenda.currentStep}</span>
                  {agenda.currentConsequence && <span className="block text-amber-200">{agenda.currentConsequence}</span>}
                </li>
              ))}
            </ul>
            <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
              <summary className="cursor-pointer font-semibold text-zinc-200">GM agenda override</summary>
              <div className="mt-3 space-y-4">
                {agendaDrafts.map(agenda => (
                  <section key={agenda.id} className="rounded border border-zinc-800 p-3">
                    <div className="grid gap-2">
                      <input value={agenda.name} onChange={event => updateAgendaDraft(agenda.id, { name: event.target.value })} className="rounded bg-zinc-900 p-2 font-semibold text-white" />
                      <textarea rows={2} value={agenda.goal} onChange={event => updateAgendaDraft(agenda.id, { goal: event.target.value })} className="rounded bg-zinc-900 p-2 text-white" />
                      <textarea rows={2} value={agenda.currentStep} onChange={event => updateAgendaDraft(agenda.id, { currentStep: event.target.value })} className="rounded bg-zinc-900 p-2 text-white" />
                      <label className="grid gap-1">
                        <span className="text-xs uppercase tracking-wide text-zinc-500">Consequences JSON</span>
                        <textarea rows={5} value={agenda.consequencesJson} onChange={event => updateAgendaDraft(agenda.id, { consequencesJson: event.target.value })} className="font-mono rounded bg-zinc-900 p-2 text-xs text-white" />
                      </label>
                      <div className="grid gap-2 md:grid-cols-3">
                        <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                          Pressure
                          <input type="number" min="0" max="6" value={agenda.pressure} onChange={event => updateAgendaDraft(agenda.id, { pressure: Number(event.target.value) })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                        </label>
                        <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                          Status
                          <select value={agenda.status} onChange={event => updateAgendaDraft(agenda.id, { status: event.target.value })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                            <option value="active">active</option>
                            <option value="paused">paused</option>
                            <option value="resolved">resolved</option>
                            <option value="failed">failed</option>
                          </select>
                        </label>
                        <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                          Visibility
                          <select value={agenda.visibility} onChange={event => updateAgendaDraft(agenda.id, { visibility: event.target.value })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white">
                            <option value="gm">gm</option>
                            <option value="player">player</option>
                          </select>
                        </label>
                      </div>
                      <button onClick={() => saveAgendaOverride(agenda)} disabled={loading} className="w-fit rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save agenda</button>
                    </div>
                  </section>
                ))}
                <section className="rounded border border-zinc-800 p-3">
                  <p className="mb-2 font-semibold">Create agenda</p>
                  <div className="grid gap-2">
                    <input value={newAgendaDraft.name} onChange={event => setNewAgendaDraft(draft => ({ ...draft, name: event.target.value }))} placeholder="Name" className="rounded bg-zinc-900 p-2 text-white" />
                    <textarea rows={2} value={newAgendaDraft.goal} onChange={event => setNewAgendaDraft(draft => ({ ...draft, goal: event.target.value }))} placeholder="Goal" className="rounded bg-zinc-900 p-2 text-white" />
                    <textarea rows={2} value={newAgendaDraft.currentStep} onChange={event => setNewAgendaDraft(draft => ({ ...draft, currentStep: event.target.value }))} placeholder="Current step" className="rounded bg-zinc-900 p-2 text-white" />
                    <textarea rows={5} value={newAgendaDraft.consequencesJson} onChange={event => setNewAgendaDraft(draft => ({ ...draft, consequencesJson: event.target.value }))} placeholder="Consequences JSON" className="font-mono rounded bg-zinc-900 p-2 text-xs text-white" />
                    <div className="grid gap-2 md:grid-cols-3">
                      <input type="number" min="0" max="6" value={newAgendaDraft.pressure} onChange={event => setNewAgendaDraft(draft => ({ ...draft, pressure: Number(event.target.value) }))} className="rounded bg-zinc-900 p-2 text-white" />
                      <select value={newAgendaDraft.status} onChange={event => setNewAgendaDraft(draft => ({ ...draft, status: event.target.value }))} className="rounded bg-zinc-900 p-2 text-white">
                        <option value="active">active</option>
                        <option value="paused">paused</option>
                        <option value="resolved">resolved</option>
                        <option value="failed">failed</option>
                      </select>
                      <select value={newAgendaDraft.visibility} onChange={event => setNewAgendaDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-white">
                        <option value="gm">gm</option>
                        <option value="player">player</option>
                      </select>
                    </div>
                    <button onClick={() => saveAgendaOverride(newAgendaDraft)} disabled={loading} className="w-fit rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Create agenda</button>
                  </div>
                </section>
              </div>
            </details>
          </div>
        </div>
        <div className="mt-3" data-director-group-panel="knowledge">
          <h2 className="font-semibold">Current facts</h2>
          <ul className="mt-1 space-y-1 text-zinc-300">
            {(campaignState?.world?.facts || []).map(fact => (
              <li key={fact.id}>
                {fact.content}
                <span className="text-zinc-500"> ({fact.subject}, {fact.visibility}, {fact.status})</span>
              </li>
            ))}
          </ul>
        </div>
        <section id="director-knowledge" data-director-group-panel="knowledge" className="director-console-section mt-3 rounded border border-zinc-700 bg-zinc-900/70 p-3">
          <h2 className="font-semibold">Knowledge and secrets</h2>
          <p className="mt-1 text-zinc-400">Tracks who knows, suspects, or privately believes specific facts.</p>
          <ul className="mt-2 space-y-2 text-zinc-300">
            {(campaignState?.world?.knowledge || []).map(item => (
              <li key={item.id}>
                <span className="font-medium">{item.entity}</span>
                <span className="text-zinc-500"> {item.confidence} </span>
                <span>{item.content}</span>
                <span className="text-zinc-500"> ({item.visibility}; fact {item.factVisibility})</span>
              </li>
            ))}
            {(campaignState?.world?.knowledge || []).length === 0 && <li className="text-zinc-500">No entity-specific knowledge recorded yet.</li>}
          </ul>
          <FactContradictionPanel
            contradictions={campaignState?.world?.factContradictions || []}
            onRetire={retireConflictingFact}
            loading={loading}
          />
          <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
            <summary className="cursor-pointer font-semibold text-zinc-200">GM fact review</summary>
            <div className="mt-3 space-y-4">
              {factDrafts.map(fact => (
                <section key={fact.id} className="rounded border border-zinc-800 p-3">
                  <div className="grid gap-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-300">
                      {fact.status === 'stale' ? 'Stale — review recommended' : fact.status === 'scheduled' ? 'Scheduled fact' : 'Current fact'}
                    </p>
                    <input value={fact.subject} onChange={event => updateFactDraft(fact.id, { subject: event.target.value })} placeholder="Subject entity" className="rounded bg-zinc-900 p-2 text-white" />
                    <input value={fact.predicate} onChange={event => updateFactDraft(fact.id, { predicate: event.target.value })} placeholder="Predicate" className="rounded bg-zinc-900 p-2 text-white" />
                    <textarea rows={2} value={fact.content} onChange={event => updateFactDraft(fact.id, { content: event.target.value })} placeholder="Fact content" className="rounded bg-zinc-900 p-2 text-white" />
                    <textarea rows={3} value={fact.knownByText} onChange={event => updateFactDraft(fact.id, { knownByText: event.target.value })} placeholder="Known by entities, one per line or comma-separated" className="rounded bg-zinc-900 p-2 text-white" />
                    <div className="grid gap-2 md:grid-cols-3">
                      <select value={fact.confidence} onChange={event => updateFactDraft(fact.id, { confidence: event.target.value })} className="rounded bg-zinc-900 p-2 text-white">
                        <option value="known">known</option>
                        <option value="suspected">suspected</option>
                        <option value="uncertain">uncertain</option>
                        <option value="false">false</option>
                      </select>
                      <select value={fact.visibility} onChange={event => updateFactDraft(fact.id, { visibility: event.target.value })} className="rounded bg-zinc-900 p-2 text-white">
                        <option value="gm">fact gm</option>
                        <option value="player">fact player</option>
                      </select>
                      <select value={fact.knowledgeVisibility} onChange={event => updateFactDraft(fact.id, { knowledgeVisibility: event.target.value })} className="rounded bg-zinc-900 p-2 text-white">
                        <option value="gm">knowledge gm</option>
                        <option value="player">knowledge player</option>
                      </select>
                    </div>
                    <div className="grid gap-2 md:grid-cols-3">
                      <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                        Effective from
                        <input type="datetime-local" value={fact.effectiveFrom} onChange={event => updateFactDraft(fact.id, { effectiveFrom: event.target.value })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                      </label>
                      <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                        Effective until
                        <input type="datetime-local" value={fact.effectiveUntil} onChange={event => updateFactDraft(fact.id, { effectiveUntil: event.target.value })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                      </label>
                      <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                        Mark stale at
                        <input type="datetime-local" value={fact.staleAt} onChange={event => updateFactDraft(fact.id, { staleAt: event.target.value })} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                      </label>
                    </div>
                    <input value={fact.staleReason} onChange={event => updateFactDraft(fact.id, { staleReason: event.target.value })} placeholder="Why this may become stale (optional)" className="rounded bg-zinc-900 p-2 text-white" />
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => saveFactReview(fact)} disabled={loading} className="rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save revision</button>
                      <button onClick={() => saveFactReview(fact, 'reveal')} disabled={loading} className="rounded bg-blue-800 px-3 py-2 hover:bg-blue-700 disabled:opacity-50">Reveal to player</button>
                      <button onClick={() => saveFactReview(fact, 'retire')} disabled={loading} className="rounded bg-zinc-700 px-3 py-2 hover:bg-zinc-600 disabled:opacity-50">Retire fact</button>
                    </div>
                  </div>
                </section>
              ))}
              {factDrafts.length === 0 && <p className="text-zinc-500">No facts available to review.</p>}
            </div>
          </details>
          <FactHistoryPanel facts={campaignState?.world?.factHistory || []} />
          <details className="mt-3 rounded border border-zinc-700 bg-zinc-950/70 p-3">
            <summary className="cursor-pointer font-semibold text-zinc-200">GM known fact override</summary>
            <div className="mt-3 grid gap-2">
              <input value={knowledgeDraft.subject} onChange={event => setKnowledgeDraft(draft => ({ ...draft, subject: event.target.value }))} placeholder="Subject entity, e.g. Night Dispatcher" className="rounded bg-zinc-900 p-2 text-white" />
              <input value={knowledgeDraft.predicate} onChange={event => setKnowledgeDraft(draft => ({ ...draft, predicate: event.target.value }))} placeholder="Predicate, e.g. caused_brawl" className="rounded bg-zinc-900 p-2 text-white" />
              <textarea rows={2} value={knowledgeDraft.content} onChange={event => setKnowledgeDraft(draft => ({ ...draft, content: event.target.value }))} placeholder="Fact content" className="rounded bg-zinc-900 p-2 text-white" />
              <textarea rows={3} value={knowledgeDraft.knownByText} onChange={event => setKnowledgeDraft(draft => ({ ...draft, knownByText: event.target.value }))} placeholder="Known by entities, one per line or comma-separated" className="rounded bg-zinc-900 p-2 text-white" />
              <div className="grid gap-2 md:grid-cols-3">
                <select value={knowledgeDraft.confidence} onChange={event => setKnowledgeDraft(draft => ({ ...draft, confidence: event.target.value }))} className="rounded bg-zinc-900 p-2 text-white">
                  <option value="known">known</option>
                  <option value="suspected">suspected</option>
                  <option value="uncertain">uncertain</option>
                  <option value="false">false</option>
                </select>
                <select value={knowledgeDraft.visibility} onChange={event => setKnowledgeDraft(draft => ({ ...draft, visibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-white">
                  <option value="gm">fact gm</option>
                  <option value="player">fact player</option>
                </select>
                <select value={knowledgeDraft.knowledgeVisibility} onChange={event => setKnowledgeDraft(draft => ({ ...draft, knowledgeVisibility: event.target.value }))} className="rounded bg-zinc-900 p-2 text-white">
                  <option value="gm">knowledge gm</option>
                  <option value="player">knowledge player</option>
                </select>
              </div>
              <div className="grid gap-2 md:grid-cols-3">
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Effective from
                  <input type="datetime-local" value={knowledgeDraft.effectiveFrom} onChange={event => setKnowledgeDraft(draft => ({ ...draft, effectiveFrom: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Effective until
                  <input type="datetime-local" value={knowledgeDraft.effectiveUntil} onChange={event => setKnowledgeDraft(draft => ({ ...draft, effectiveUntil: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
                <label className="grid gap-1 text-xs uppercase tracking-wide text-zinc-500">
                  Mark stale at
                  <input type="datetime-local" value={knowledgeDraft.staleAt} onChange={event => setKnowledgeDraft(draft => ({ ...draft, staleAt: event.target.value }))} className="rounded bg-zinc-900 p-2 text-base normal-case text-white" />
                </label>
              </div>
              <input value={knowledgeDraft.staleReason} onChange={event => setKnowledgeDraft(draft => ({ ...draft, staleReason: event.target.value }))} placeholder="Why this may become stale (optional)" className="rounded bg-zinc-900 p-2 text-white" />
              <button onClick={saveKnownFact} disabled={loading} className="w-fit rounded bg-red-800 px-3 py-2 hover:bg-red-700 disabled:opacity-50">Save known fact</button>
            </div>
          </details>
        </section>
            </div>
          </aside>
        </div>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'settings'}>
      <RecoveryPanel
        campaignId={campaignState?.campaign?.id}
        campaignName={campaignState?.campaign?.name}
        disabled={loading || campaignLoading}
        onRestored={applyRestoredCampaign}
      />
      <section className="mb-4 rounded-xl border border-amber-900/60 bg-amber-950/15 p-4 backdrop-blur" aria-labelledby="turn-review-setting-title">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-amber-300">Director safety</p>
            <h2 id="turn-review-setting-title" className="mt-1 text-lg font-semibold text-zinc-100">Review High-Risk Turns</h2>
            <p className="mt-1 text-sm leading-6 text-zinc-400">
              Pause proposed character death or torpor, major moral consequences, lethal feeding, triggered agendas, private revelations, and major scene moves so the GM can approve them before they enter the chronicle.
            </p>
          </div>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-zinc-700 bg-black/50 px-4 py-3 text-sm text-zinc-100">
            <input
              type="checkbox"
              checked={campaignState?.campaign?.metadata?.settings?.reviewHighRiskTurns === true}
              onChange={event => changeHighRiskReviewSetting(event.target.checked)}
              disabled={loading || campaignLoading || !campaignState?.campaign}
              className="h-4 w-4 accent-red-600"
            />
            Pause high-risk turns
          </label>
        </div>
      </section>
      <section className="mb-4 rounded-xl border border-red-950/50 bg-black/35 p-4 backdrop-blur" aria-labelledby="storyteller-runtime-title">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-red-300">Model runtime</p>
        <h2 id="storyteller-runtime-title" className="mt-1 text-lg font-semibold text-zinc-100">Storyteller provider and cost warnings</h2>
        <p className="mt-1 text-sm leading-6 text-zinc-400">Choose the model used for new Director calls. Warning thresholds are advisory and never stop or alter a turn.</p>
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
            Provider
            <select
              id="provider-select"
              value={provider}
              onChange={(event) => {
                const nextProvider = event.target.value;
                const nextOption = providerOptions.find(option => option.id === nextProvider);
                setProvider(nextProvider);
                setModel(nextOption?.defaultModel || '');
              }}
              disabled={loading || runtimeSettingsSaving || !campaignState}
              className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950/90 p-2 text-white disabled:opacity-50"
            >
              {(providerOptions.length ? providerOptions : [
                { id: 'gemini', label: 'Gemini', available: true },
                { id: 'openai', label: 'OpenAI', available: true },
              ]).map(option => (
                <option key={option.id} value={option.id} disabled={option.available === false}>
                  {option.label}{option.available === false ? ' (not configured)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
            Model
            <select
              value={model}
              onChange={event => setModel(event.target.value)}
              disabled={loading || runtimeSettingsSaving || !selectedProviderOption}
              className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950/90 p-2 text-white disabled:opacity-50"
            >
              {(selectedProviderOption?.models || []).map(option => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
            Per-turn warning (USD)
            <input
              type="number"
              min="0.0001"
              step="0.01"
              value={turnCostWarningUsd}
              onChange={event => setTurnCostWarningUsd(event.target.value)}
              placeholder="Disabled"
              className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950/90 p-2 text-white"
            />
          </label>
          <label className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400">
            Per-session warning (USD)
            <input
              type="number"
              min="0.0001"
              step="0.10"
              value={sessionCostWarningUsd}
              onChange={event => setSessionCostWarningUsd(event.target.value)}
              placeholder="Disabled"
              className="mt-1 w-full rounded border border-zinc-700 bg-zinc-950/90 p-2 text-white"
            />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4">
          <p className="text-xs text-zinc-400">
            Current session estimate: {campaignState.costSummary?.sessionEstimatedCostUsd === null
              ? 'unavailable for this model'
              : `$${Number(campaignState.costSummary?.sessionEstimatedCostUsd || 0).toFixed(4)}`}
          </p>
          <button
            type="button"
            onClick={saveRuntimeSettings}
            disabled={loading || runtimeSettingsSaving || !model}
            className="rounded border border-red-700 bg-red-950/70 px-4 py-2 text-xs font-semibold uppercase tracking-[0.16em] text-red-50 hover:bg-red-900 disabled:opacity-50"
          >
            {runtimeSettingsSaving ? 'Saving…' : 'Save runtime settings'}
          </button>
        </div>
      </section>
      </WorkspaceGate>

      <WorkspaceGate active={activeWorkspace === 'play'}>
        <PlayWorkspace
          context={(
            <PlayContextRail
              scene={{
                location: sceneLocation,
                summary: sceneSummary,
                time: campaignTimeLabel,
                participants: playParticipants,
                beats: sceneUpdateBeats,
                threats: sceneUpdateThreats,
                questions: sceneUpdateQuestions,
              }}
              character={{
                name: playerActor?.name || 'No player character',
                subtitle: playCharacterSubtitle,
                resources: [
                  { label: hungerUi.shortLabel || hungerUi.label, value: `${playerActor?.resources?.hunger ?? '-'} / ${hungerUi.max ?? 5}`, tone: 'warning' },
                  { label: healthUi.shortLabel || healthUi.label, value: formatDamagePair(playerActor?.resources, healthUi, 'superficialHealth', 'aggravatedHealth') },
                  { label: willpowerUi.shortLabel || willpowerUi.label, value: formatDamagePair(playerActor?.resources, willpowerUi, 'superficialWillpower', 'aggravatedWillpower') },
                  { label: humanityUi.shortLabel || humanityUi.label, value: playerSheet?.identity?.humanity ?? '-' },
                ],
              }}
              pressure={playPressure}
              resourceNotice={resourceNotices[0] ? { ...resourceNotices[0], heading: systemUi.resourceNoticeHeading || 'Resource changed' } : null}
              chapterControl={usesBundledChronicle && (
                <ChronicleSelector onSelect={(chapter) => {
                  setCurrentScene(chapter);
                  setSceneIndex(1);
                }} />
              )}
              onOpenCharacter={openPlayCharacterSheet}
              onOpenDice={openPlayDiceTools}
            />
          )}
        >
          <div className="play-session-heading">
            <div>
              <p>Live transcript</p>
              <h2>The current scene</h2>
            </div>
            {hasPendingReview ? <span>GM review pending</span> : hasPendingRoll ? <span>Roll pending</span> : hasPendingBeastTrigger && <span>Beast review pending</span>}
          </div>
          <ConflictPanel
            actors={intentActors}
            conflict={campaignState?.world?.activeConflict || null}
            configuration={selectedGameSystem?.conflict || null}
            pendingRoll={pendingRoll}
            disabled={loading || campaignLoading || !campaignState?.campaign}
            onStart={beginConflict}
            onRequestCheck={requestConflictCheck}
            onResolveDamage={decideConflictDamage}
            onAdvance={moveConflictTurn}
            onEnd={closeConflict}
          />
          <StoryStage
            messages={chatLog}
            loading={loading}
            progress={turnProgress}
            onCancel={cancelActiveTurn}
            onRetry={retryFailedTurn}
            endRef={chatEndRef}
          >
            {showSceneUpdateCard && (
              <SceneTransitionEvent
                location={sceneLocation}
                summary={sceneSummary}
                worldShift={latestWorldAdvance?.summary}
                onDismiss={() => setDismissedSceneUpdateId(latestSceneUpdateId)}
              />
            )}
            <PendingRollEvent
              pendingRoll={pendingRoll}
              labels={{ specialCheck: rouseLabel, specialDie: rouseDieLabel, hungerDice: hungerDiceLabel }}
              values={{ normal: rollNormal, hunger: rollHunger, difficulty: rollDifficulty }}
              onChange={(field, value) => {
                if (field === 'normal') setRollNormal(value);
                if (field === 'hunger') setRollHunger(value);
                if (field === 'difficulty') setRollDifficulty(value);
              }}
              onSubmit={submitPhysicalRoll}
              loading={loading}
            />
            <PendingBeastTriggerEvent
              trigger={pendingBeastTrigger}
              onReview={trigger => {
                setSelectedSheetActorId(trigger.actorEntityId);
                navigateWorkspace('characters');
              }}
            />
            <PendingTurnReviewEvent
              review={pendingReview}
              describeUpdate={describeWorldUpdate}
              onApprove={() => resolveHighRiskReview('approve')}
              onReject={() => resolveHighRiskReview('reject')}
              loading={loading}
            />
          </StoryStage>
          {usesBundledChronicle && <SceneNavigation
            sceneIndex={sceneIndex}
            sceneCount={sceneCount}
            onPrevious={() => setSceneIndex(index => Math.max(index - 1, 1))}
            onNext={() => setSceneIndex(index => index + 1)}
          />}
          <div className="play-composer-dock">
            <StoryComposer
              value={input}
              onChange={setInput}
              onSend={sendMessage}
              disabled={loading || !campaignState || hasPendingRoll || hasPendingReview || hasPendingBeastTrigger}
              pendingRoll={hasPendingRoll}
              pendingReview={hasPendingReview}
              pendingBeast={hasPendingBeastTrigger}
              loading={loading}
            />
          </div>
        </PlayWorkspace>
      </WorkspaceGate>
    </AppShell>
  );
}
