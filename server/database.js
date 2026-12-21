import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import { defaultStarterId, getCampaignStarter, sharedLoreSources } from './campaignStarters/index.js';
import { getGameSystem, listGameSystems, VAMPIRE_THE_MASQUERADE_5TH_ID } from './gameSystems/index.js';

dotenv.config();

const DATABASE_PATH = process.env.STORYTELLER_DATABASE_PATH
  || path.join(process.cwd(), 'data', 'storyteller-brain.db');
const DATABASE_DIRECTORY = path.dirname(DATABASE_PATH);
const V5_PACKAGE_ID = VAMPIRE_THE_MASQUERADE_5TH_ID;
const DEFAULT_INTRO = 'The session begins. How does your tale start?';
const PLANNING_ITEM_KINDS = new Set([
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
]);
const PLANNING_ITEM_STATUSES = new Set(['planned', 'active', 'used', 'skipped', 'improvised', 'resolved', 'archived']);
const PLANNING_ITEM_IMPORTANCE = new Set(['core', 'flexible', 'background']);
const PLANNING_ITEM_REQUIREDNESS = new Set(['required', 'optional', 'floating']);
const CAMPAIGN_NOTE_CATEGORIES = new Set(['general', 'session', 'hook', 'reminder', 'npc', 'location', 'faction', 'mystery', 'downtime']);
const CAMPAIGN_NOTE_STATUSES = new Set(['active', 'archived']);

const defaultStarter = getCampaignStarter();

let database;

function now() {
  return new Date().toISOString();
}

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function campaignStarter(db, campaignId) {
  const row = db.prepare('SELECT metadata_json FROM campaigns WHERE id = ?').get(campaignId);
  return getCampaignStarter(parseJsonObject(row?.metadata_json).starterProfile);
}

function parseChronicleName(starter) {
  const source = starter.loreSources.find(([logicalPath]) => logicalPath === 'chronicle');
  if (!source) return starter.defaultName;
  const chroniclePath = path.join(process.cwd(), source[1]);
  if (!existsSync(chroniclePath)) return starter.defaultName;

  const match = readFileSync(chroniclePath, 'utf8').match(/^Chronicle:\s*(.+)$/mi);
  return match?.[1]?.trim() || starter.defaultName;
}

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS game_packages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      version TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      game_package_id TEXT NOT NULL REFERENCES game_packages(id),
      status TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS application_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      sequence_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, sequence_number)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      sequence_number INTEGER NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('player', 'storyteller', 'system')),
      content TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      status TEXT NOT NULL DEFAULT 'complete' CHECK(status IN ('pending', 'complete', 'failed')),
      created_at TEXT NOT NULL,
      UNIQUE(session_id, sequence_number)
    );

    CREATE TABLE IF NOT EXISTS memory_snapshots (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      content TEXT NOT NULL,
      through_message_id TEXT REFERENCES messages(id),
      created_at TEXT NOT NULL,
      superseded_at TEXT
    );

    CREATE TABLE IF NOT EXISTS lore_sources (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      logical_path TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      source_type TEXT NOT NULL DEFAULT 'text',
      visibility TEXT NOT NULL DEFAULT 'gm',
      tags_json TEXT NOT NULL DEFAULT '[]',
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      source_priority TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS lore_chunks (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      source_id TEXT NOT NULL REFERENCES lore_sources(id) ON DELETE CASCADE,
      sequence_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      aliases_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      priority TEXT NOT NULL DEFAULT 'normal',
      visibility TEXT NOT NULL DEFAULT 'gm',
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(source_id, sequence_number)
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_campaign ON sessions(campaign_id, sequence_number);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, sequence_number);
    CREATE INDEX IF NOT EXISTS idx_memory_campaign ON memory_snapshots(campaign_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_lore_campaign ON lore_sources(campaign_id, logical_path);
    CREATE INDEX IF NOT EXISTS idx_lore_chunks_campaign ON lore_chunks(campaign_id, source_id, sequence_number);
  `);

  const loreColumns = db.prepare('PRAGMA table_info(lore_sources)').all().map(column => column.name);
  if (!loreColumns.includes('title')) db.exec("ALTER TABLE lore_sources ADD COLUMN title TEXT NOT NULL DEFAULT ''");
  if (!loreColumns.includes('source_type')) db.exec("ALTER TABLE lore_sources ADD COLUMN source_type TEXT NOT NULL DEFAULT 'text'");
  if (!loreColumns.includes('visibility')) db.exec("ALTER TABLE lore_sources ADD COLUMN visibility TEXT NOT NULL DEFAULT 'gm'");
  if (!loreColumns.includes('tags_json')) db.exec("ALTER TABLE lore_sources ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'");
  if (!loreColumns.includes('updated_at')) db.exec("ALTER TABLE lore_sources ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");

  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('001_persistent_campaign_foundation', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS campaign_worlds (
      campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
      current_time TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, slug)
    );
    CREATE TABLE IF NOT EXISTS relationships (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      from_entity_id TEXT NOT NULL REFERENCES entities(id),
      to_entity_id TEXT NOT NULL REFERENCES entities(id),
      kind TEXT NOT NULL,
      value INTEGER,
      visibility TEXT NOT NULL DEFAULT 'gm',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS relationship_memories (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      source_entity_id TEXT NOT NULL REFERENCES entities(id),
      target_entity_id TEXT NOT NULL REFERENCES entities(id),
      current_feeling TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      scores_json TEXT NOT NULL DEFAULT '{}',
      debts_json TEXT NOT NULL DEFAULT '[]',
      promises_json TEXT NOT NULL DEFAULT '[]',
      leverage_json TEXT NOT NULL DEFAULT '[]',
      boundaries_json TEXT NOT NULL DEFAULT '[]',
      shared_history_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      visibility TEXT NOT NULL DEFAULT 'gm',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS relationship_memories_unique_pair
      ON relationship_memories(campaign_id, source_entity_id, target_entity_id);
    CREATE TABLE IF NOT EXISTS facts (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      subject_entity_id TEXT REFERENCES entities(id),
      predicate TEXT NOT NULL,
      content TEXT NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'player',
      provenance TEXT NOT NULL,
      source TEXT,
      created_at TEXT NOT NULL,
      retired_at TEXT
    );
    CREATE TABLE IF NOT EXISTS entity_knowledge (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      fact_id TEXT NOT NULL REFERENCES facts(id),
      confidence TEXT NOT NULL DEFAULT 'known',
      visibility TEXT NOT NULL DEFAULT 'gm',
      created_at TEXT NOT NULL,
      UNIQUE(entity_id, fact_id)
    );
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      occurred_at TEXT NOT NULL,
      type TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clocks (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      name TEXT NOT NULL,
      current_value INTEGER NOT NULL DEFAULT 0,
      target_value INTEGER NOT NULL,
      visibility TEXT NOT NULL DEFAULT 'gm',
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_entities_campaign ON entities(campaign_id, type, name);
    CREATE INDEX IF NOT EXISTS idx_facts_campaign ON facts(campaign_id, visibility);
    CREATE INDEX IF NOT EXISTS idx_events_campaign ON events(campaign_id, occurred_at DESC);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('002_simulation_kernel', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS action_records (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      player_message_id TEXT NOT NULL REFERENCES messages(id),
      input_text TEXT NOT NULL,
      lore_context_json TEXT NOT NULL DEFAULT '[]',
      telemetry_json TEXT NOT NULL DEFAULT '{}',
      proposal_json TEXT NOT NULL DEFAULT '[]',
      accepted_json TEXT NOT NULL DEFAULT '[]',
      rejected_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_actions_campaign ON action_records(campaign_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS roll_records (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      actor_entity_id TEXT REFERENCES entities(id),
      label TEXT NOT NULL,
      pool_description TEXT NOT NULL,
      result_json TEXT NOT NULL,
      ownership TEXT NOT NULL CHECK(ownership IN ('player_physical', 'server')),
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rolls_campaign ON roll_records(campaign_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS character_states (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      hunger INTEGER NOT NULL DEFAULT 1 CHECK(hunger BETWEEN 0 AND 5),
      superficial_health INTEGER NOT NULL DEFAULT 0,
      aggravated_health INTEGER NOT NULL DEFAULT 0,
      superficial_willpower INTEGER NOT NULL DEFAULT 0,
      aggravated_willpower INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, entity_id)
    );
    CREATE TABLE IF NOT EXISTS roll_requests (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      actor_entity_id TEXT NOT NULL REFERENCES entities(id),
      label TEXT NOT NULL,
      pool_description TEXT NOT NULL,
      normal_dice INTEGER NOT NULL,
      hunger_dice INTEGER NOT NULL,
      difficulty INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_roll_requests_campaign ON roll_requests(campaign_id, status, created_at DESC);
    CREATE TABLE IF NOT EXISTS journal_entry_curation (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      entry_id TEXT NOT NULL,
      important INTEGER NOT NULL DEFAULT 0,
      hidden INTEGER NOT NULL DEFAULT 0,
      excluded INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      correction TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, session_id, entry_id)
    );
    CREATE INDEX IF NOT EXISTS idx_journal_curation_session ON journal_entry_curation(campaign_id, session_id);
    CREATE TABLE IF NOT EXISTS campaign_notes (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT REFERENCES sessions(id),
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      visibility TEXT NOT NULL CHECK(visibility IN ('player', 'gm')),
      status TEXT NOT NULL DEFAULT 'active',
      pinned INTEGER NOT NULL DEFAULT 0,
      related_entities_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_notes_campaign ON campaign_notes(campaign_id, status, pinned, updated_at DESC);
    CREATE TABLE IF NOT EXISTS character_progression_records (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT REFERENCES sessions(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      kind TEXT NOT NULL CHECK(kind IN ('award', 'spend', 'adjust')),
      amount INTEGER NOT NULL,
      reason TEXT NOT NULL,
      trait_category TEXT,
      trait_name TEXT,
      from_value INTEGER,
      to_value INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_character_progression_campaign ON character_progression_records(campaign_id, created_at DESC);
  `);
  const actionRecordColumns = db.prepare('PRAGMA table_info(action_records)').all().map(column => column.name);
  if (!actionRecordColumns.includes('lore_context_json')) db.exec("ALTER TABLE action_records ADD COLUMN lore_context_json TEXT NOT NULL DEFAULT '[]'");
  if (!actionRecordColumns.includes('telemetry_json')) db.exec("ALTER TABLE action_records ADD COLUMN telemetry_json TEXT NOT NULL DEFAULT '{}'");
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('003_validated_action_updates', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('004_v5_manual_rolls', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('005_v5_trackers_and_roll_requests', now());
  const rollRequestColumns = db.prepare('PRAGMA table_info(roll_requests)').all().map(column => column.name);
  if (!rollRequestColumns.includes('request_kind')) db.exec("ALTER TABLE roll_requests ADD COLUMN request_kind TEXT NOT NULL DEFAULT 'roll'");
  if (!rollRequestColumns.includes('player_message_id')) db.exec('ALTER TABLE roll_requests ADD COLUMN player_message_id TEXT');
  if (!rollRequestColumns.includes('provider')) db.exec('ALTER TABLE roll_requests ADD COLUMN provider TEXT');
  if (!rollRequestColumns.includes('prompt')) db.exec('ALTER TABLE roll_requests ADD COLUMN prompt TEXT');
  if (!rollRequestColumns.includes('scene_index')) db.exec('ALTER TABLE roll_requests ADD COLUMN scene_index INTEGER');
  if (!rollRequestColumns.includes('setup_narration')) db.exec('ALTER TABLE roll_requests ADD COLUMN setup_narration TEXT');
  if (!rollRequestColumns.includes('activation_json')) db.exec("ALTER TABLE roll_requests ADD COLUMN activation_json TEXT NOT NULL DEFAULT '{}'");
  const rollRecordColumns = db.prepare('PRAGMA table_info(roll_records)').all().map(column => column.name);
  if (!rollRecordColumns.includes('roll_request_id')) db.exec('ALTER TABLE roll_records ADD COLUMN roll_request_id TEXT');
  if (!rollRecordColumns.includes('consumed_at')) db.exec('ALTER TABLE roll_records ADD COLUMN consumed_at TEXT');
  if (!rollRecordColumns.includes('consumed_by_message_id')) db.exec('ALTER TABLE roll_records ADD COLUMN consumed_by_message_id TEXT');
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('006_roll_pause_resume', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS character_traits (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      category TEXT NOT NULL CHECK(category IN ('attribute', 'skill', 'discipline', 'advantage', 'other')),
      name TEXT NOT NULL,
      value INTEGER NOT NULL CHECK(value BETWEEN 0 AND 10),
      source TEXT NOT NULL DEFAULT 'manual',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, entity_id, category, name)
    );
    CREATE INDEX IF NOT EXISTS idx_character_traits_entity ON character_traits(campaign_id, entity_id, category, name);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS character_sheets (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      name TEXT NOT NULL,
      schema_version INTEGER,
      character_version INTEGER,
      sheet_json TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, entity_id)
    );
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('012_character_traits', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS scene_states (
      campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
      location TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL DEFAULT '',
      participants_json TEXT NOT NULL DEFAULT '[]',
      visible_threats_json TEXT NOT NULL DEFAULT '[]',
      open_questions_json TEXT NOT NULL DEFAULT '[]',
      gm_notes_json TEXT NOT NULL DEFAULT '[]',
      provenance TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const sceneStateColumns = db.prepare('PRAGMA table_info(scene_states)').all().map(column => column.name);
  if (!sceneStateColumns.includes('zones_json')) db.exec("ALTER TABLE scene_states ADD COLUMN zones_json TEXT NOT NULL DEFAULT '[]'");
  if (!sceneStateColumns.includes('routes_json')) db.exec("ALTER TABLE scene_states ADD COLUMN routes_json TEXT NOT NULL DEFAULT '[]'");
  if (!sceneStateColumns.includes('recent_beats_json')) db.exec("ALTER TABLE scene_states ADD COLUMN recent_beats_json TEXT NOT NULL DEFAULT '[]'");
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('007_structured_scene_state', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('008_scene_zones', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('009_scene_routes', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('011_scene_continuity', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS agendas (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      owner_entity_id TEXT REFERENCES entities(id),
      name TEXT NOT NULL,
      goal TEXT NOT NULL,
      current_step TEXT NOT NULL,
      pressure INTEGER NOT NULL DEFAULT 0 CHECK(pressure BETWEEN 0 AND 6),
      status TEXT NOT NULL DEFAULT 'active',
      visibility TEXT NOT NULL DEFAULT 'gm',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(campaign_id, name)
    );
    CREATE INDEX IF NOT EXISTS idx_agendas_campaign ON agendas(campaign_id, status, visibility);
  `);
  const agendaColumns = db.prepare('PRAGMA table_info(agendas)').all().map(column => column.name);
  if (!agendaColumns.includes('consequence_json')) db.exec("ALTER TABLE agendas ADD COLUMN consequence_json TEXT NOT NULL DEFAULT '{}'");
  if (!agendaColumns.includes('last_pressure_band')) db.exec("ALTER TABLE agendas ADD COLUMN last_pressure_band TEXT NOT NULL DEFAULT 'low'");
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('009_agendas_and_pressure', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('010_agenda_thresholds', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS chronicle_planning_items (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      parent_id TEXT REFERENCES chronicle_planning_items(id),
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned',
      importance TEXT NOT NULL DEFAULT 'flexible',
      visibility TEXT NOT NULL DEFAULT 'gm',
      requiredness TEXT NOT NULL DEFAULT 'optional',
      tone TEXT NOT NULL DEFAULT '',
      dramatic_question TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      linked_entities_json TEXT NOT NULL DEFAULT '[]',
      secrets_json TEXT NOT NULL DEFAULT '[]',
      clues_json TEXT NOT NULL DEFAULT '[]',
      hooks_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      provenance TEXT NOT NULL DEFAULT 'gm_planning',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_chronicle_planning_campaign ON chronicle_planning_items(campaign_id, status, kind, visibility);
    CREATE INDEX IF NOT EXISTS idx_chronicle_planning_parent ON chronicle_planning_items(campaign_id, parent_id);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('013_chronicle_planning_items', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS idempotency_requests (
      request_id TEXT NOT NULL,
      operation TEXT NOT NULL,
      campaign_id TEXT,
      request_hash TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'completed', 'failed')),
      response_status INTEGER,
      response_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      PRIMARY KEY (request_id, operation)
    );
    CREATE INDEX IF NOT EXISTS idx_idempotency_campaign
      ON idempotency_requests(campaign_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_idempotency_status
      ON idempotency_requests(status, updated_at DESC);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('014_request_idempotency', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS turn_reviews (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      session_id TEXT NOT NULL REFERENCES sessions(id),
      player_message_id TEXT NOT NULL REFERENCES messages(id),
      storyteller_reply TEXT NOT NULL,
      summary_content TEXT NOT NULL,
      provider TEXT,
      model TEXT,
      input_text TEXT NOT NULL,
      lore_context_json TEXT NOT NULL DEFAULT '[]',
      telemetry_json TEXT NOT NULL DEFAULT '{}',
      proposal_json TEXT NOT NULL DEFAULT '[]',
      accepted_json TEXT NOT NULL DEFAULT '[]',
      rejected_json TEXT NOT NULL DEFAULT '[]',
      risks_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected')),
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      UNIQUE(player_message_id)
    );
    CREATE INDEX IF NOT EXISTS idx_turn_reviews_campaign
      ON turn_reviews(campaign_id, status, created_at DESC);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('015_high_risk_turn_review', now());

  const factColumns = db.prepare('PRAGMA table_info(facts)').all().map(column => column.name);
  if (!factColumns.includes('supersedes_fact_id')) db.exec('ALTER TABLE facts ADD COLUMN supersedes_fact_id TEXT REFERENCES facts(id)');
  if (!factColumns.includes('effective_from')) db.exec('ALTER TABLE facts ADD COLUMN effective_from TEXT');
  if (!factColumns.includes('effective_until')) db.exec('ALTER TABLE facts ADD COLUMN effective_until TEXT');
  if (!factColumns.includes('stale_at')) db.exec('ALTER TABLE facts ADD COLUMN stale_at TEXT');
  if (!factColumns.includes('stale_reason')) db.exec("ALTER TABLE facts ADD COLUMN stale_reason TEXT NOT NULL DEFAULT ''");
  if (!factColumns.includes('retirement_reason')) db.exec("ALTER TABLE facts ADD COLUMN retirement_reason TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_facts_supersedes
      ON facts(campaign_id, supersedes_fact_id);
    CREATE INDEX IF NOT EXISTS idx_facts_temporal
      ON facts(campaign_id, effective_from, effective_until, stale_at);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('016_fact_history_and_temporal_state', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS gm_attention_acknowledgements (
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      item_id TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      acknowledged_at TEXT NOT NULL,
      PRIMARY KEY (campaign_id, item_id)
    );
    CREATE INDEX IF NOT EXISTS idx_gm_attention_acknowledgements_campaign
      ON gm_attention_acknowledgements(campaign_id, acknowledged_at DESC);
  `);
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('017_gm_attention_inbox', now());

  const loreSourceColumns = db.prepare('PRAGMA table_info(lore_sources)').all().map(column => column.name);
  if (!loreSourceColumns.includes('source_file_path')) db.exec('ALTER TABLE lore_sources ADD COLUMN source_file_path TEXT');
  const backfillLoreSourcePath = db.prepare(`UPDATE lore_sources
    SET source_file_path = ?
    WHERE logical_path = ? AND (source_file_path IS NULL OR source_file_path = '')
      AND (? = 0 OR campaign_id IN (
        SELECT id FROM campaigns WHERE coalesce(
          CASE WHEN json_valid(metadata_json) THEN json_extract(metadata_json, '$.starterProfile') END, ?
        ) = ?
      ))`);
  for (const [logicalPath, relativePath, kind] of [...defaultStarter.loreSources, ...sharedLoreSources]) {
    backfillLoreSourcePath.run(relativePath, logicalPath, Number(kind === 'campaign'), defaultStarterId, defaultStarterId);
  }
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('018_lore_source_freshness', now());

  db.exec(`
    CREATE TABLE IF NOT EXISTS character_effects (
      id TEXT PRIMARY KEY,
      campaign_id TEXT NOT NULL REFERENCES campaigns(id),
      entity_id TEXT NOT NULL REFERENCES entities(id),
      definition_key TEXT NOT NULL DEFAULT 'custom',
      kind TEXT NOT NULL CHECK(kind IN ('condition', 'temporary_effect')),
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL,
      visibility TEXT NOT NULL CHECK(visibility IN ('player', 'gm')),
      status TEXT NOT NULL CHECK(status IN ('active', 'resolved', 'expired')),
      duration_kind TEXT NOT NULL CHECK(duration_kind IN ('manual', 'uses', 'campaign_time', 'derived')),
      remaining_uses INTEGER,
      expires_at TEXT,
      end_condition TEXT NOT NULL DEFAULT '',
      modifiers_json TEXT NOT NULL DEFAULT '[]',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      provenance TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      ended_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_character_effects_campaign
      ON character_effects(campaign_id, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_character_effects_actor
      ON character_effects(campaign_id, entity_id, status, updated_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_character_effects_active_derived
      ON character_effects(campaign_id, entity_id, definition_key)
      WHERE status = 'active' AND duration_kind = 'derived';
  `);
  const rollRequestEffectColumns = db.prepare('PRAGMA table_info(roll_requests)').all().map(column => column.name);
  if (!rollRequestEffectColumns.includes('effect_snapshot_json')) db.exec("ALTER TABLE roll_requests ADD COLUMN effect_snapshot_json TEXT NOT NULL DEFAULT '[]'");
  if (!rollRequestEffectColumns.includes('base_dice')) db.exec('ALTER TABLE roll_requests ADD COLUMN base_dice INTEGER');
  const rollRecordEffectColumns = db.prepare('PRAGMA table_info(roll_records)').all().map(column => column.name);
  if (!rollRecordEffectColumns.includes('effect_snapshot_json')) db.exec("ALTER TABLE roll_records ADD COLUMN effect_snapshot_json TEXT NOT NULL DEFAULT '[]'");
  if (!rollRecordEffectColumns.includes('base_dice')) db.exec('ALTER TABLE roll_records ADD COLUMN base_dice INTEGER');
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('019_character_conditions_and_effects', now());
  db.prepare('INSERT OR IGNORE INTO schema_migrations (id, applied_at) VALUES (?, ?)')
    .run('020_campaign_library_selection', now());
}

function seedPackage(db) {
  const insert = db.prepare(`
    INSERT OR IGNORE INTO game_packages (id, name, version, status, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const system of listGameSystems()) {
    insert.run(system.id, system.label, '0.1.0', 'active', now());
  }
}

export function getDatabase() {
  if (database) return database;

  mkdirSync(DATABASE_DIRECTORY, { recursive: true });
  database = new Database(DATABASE_PATH);
  database.pragma('foreign_keys = ON');
  database.pragma('journal_mode = WAL');
  runMigrations(database);
  seedPackage(database);
  return database;
}

export function getDatabasePath() {
  return DATABASE_PATH;
}

export function closeDatabase() {
  if (database) {
    database.close();
    database = undefined;
  }
}

export function closeDatabaseForTests() {
  closeDatabase();
}

const IDEMPOTENCY_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

function normalizeIdempotencyInput({ requestId, operation, campaignId = null, requestHash }) {
  const normalizedRequestId = String(requestId || '').trim();
  const normalizedOperation = String(operation || '').trim().slice(0, 180);
  const normalizedHash = String(requestHash || '').trim().toLowerCase();
  if (!IDEMPOTENCY_REQUEST_ID_PATTERN.test(normalizedRequestId)) {
    throw new Error('Request id must be 8-128 letters, numbers, dots, underscores, colons, or dashes.');
  }
  if (!normalizedOperation) throw new Error('Idempotent operation name is required.');
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) throw new Error('Idempotent request hash is invalid.');
  return {
    requestId: normalizedRequestId,
    operation: normalizedOperation,
    campaignId: campaignId || null,
    requestHash: normalizedHash,
  };
}

function mapIdempotencyRequest(row, requestHash) {
  if (!row) return { state: 'missing' };
  if (row.request_hash !== requestHash) {
    return {
      state: 'conflict',
      requestId: row.request_id,
      operation: row.operation,
      reason: 'This request id was already used with different request data.',
    };
  }
  return {
    state: row.status,
    requestId: row.request_id,
    operation: row.operation,
    campaignId: row.campaign_id,
    requestHash: row.request_hash,
    responseStatus: row.response_status,
    response: row.response_json ? parseJsonObject(row.response_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export function inspectIdempotencyRequest(input) {
  const normalized = normalizeIdempotencyInput(input);
  const row = getDatabase().prepare(`SELECT * FROM idempotency_requests
    WHERE request_id = ? AND operation = ?`)
    .get(normalized.requestId, normalized.operation);
  return mapIdempotencyRequest(row, normalized.requestHash);
}

export function beginIdempotencyRequest(input) {
  const normalized = normalizeIdempotencyInput(input);
  const db = getDatabase();
  const reserve = db.transaction(() => {
    const timestamp = now();
    const result = db.prepare(`INSERT OR IGNORE INTO idempotency_requests
      (request_id, operation, campaign_id, request_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)`)
      .run(
        normalized.requestId,
        normalized.operation,
        normalized.campaignId,
        normalized.requestHash,
        timestamp,
        timestamp,
      );
    if (result.changes === 1) {
      return {
        state: 'reserved',
        ...normalized,
        createdAt: timestamp,
      };
    }
    const existing = db.prepare(`SELECT * FROM idempotency_requests
      WHERE request_id = ? AND operation = ?`)
      .get(normalized.requestId, normalized.operation);
    return mapIdempotencyRequest(existing, normalized.requestHash);
  });
  return reserve();
}

function settleIdempotencyRequest(input, status) {
  const normalized = normalizeIdempotencyInput(input);
  const responseStatus = Number(input.responseStatus);
  if (!Number.isInteger(responseStatus) || responseStatus < 100 || responseStatus > 599) {
    throw new Error('Idempotent response status is invalid.');
  }
  const timestamp = now();
  const responseJson = JSON.stringify(input.response ?? {});
  const result = getDatabase().prepare(`UPDATE idempotency_requests
    SET status = ?, response_status = ?, response_json = ?, updated_at = ?, completed_at = ?
    WHERE request_id = ? AND operation = ? AND request_hash = ? AND status = 'pending'`)
    .run(
      status,
      responseStatus,
      responseJson,
      timestamp,
      timestamp,
      normalized.requestId,
      normalized.operation,
      normalized.requestHash,
    );
  if (result.changes !== 1) {
    const existing = inspectIdempotencyRequest(normalized);
    if (existing.state !== status) throw new Error('Idempotent request could not be settled.');
    return existing;
  }
  return inspectIdempotencyRequest(normalized);
}

export function completeIdempotencyRequest(input) {
  return settleIdempotencyRequest(input, 'completed');
}

export function failIdempotencyRequest(input) {
  return settleIdempotencyRequest(input, 'failed');
}

export function recordRecoveryEvent({
  campaignId,
  checkpointId,
  checkpointCreatedAt,
  safetyCheckpointId,
  restoredAt = now(),
  type = 'checkpoint_restored',
  summary,
  payload = {},
}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Restored campaign not found.');
  if (!['checkpoint_restored', 'turn_undone'].includes(type)) {
    throw new Error('Unsupported recovery event type.');
  }

  const id = randomUUID();
  const occurredAt = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?')
    .get(campaignId)?.current_time || restoredAt;
  const eventSummary = summary || `Campaign restored to checkpoint from ${checkpointCreatedAt || 'an earlier state'}.`;
  const eventPayload = {
    ...payload,
    checkpointId,
    checkpointCreatedAt: checkpointCreatedAt || null,
    safetyCheckpointId: safetyCheckpointId || null,
    restoredAt,
  };

  db.prepare(`INSERT INTO events
    (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'recovery_restore', ?)`)
    .run(id, campaignId, occurredAt, type, eventSummary, JSON.stringify(eventPayload), restoredAt);

  return {
    id,
    campaignId,
    occurredAt,
    type,
    summary: eventSummary,
    payload: eventPayload,
    provenance: 'recovery_restore',
    createdAt: restoredAt,
  };
}

export function listRecoveryAuditEvents() {
  return getDatabase().prepare(`SELECT * FROM events
    WHERE provenance = 'recovery_restore'
    ORDER BY created_at, id`).all().map(row => ({
    id: row.id,
    campaignId: row.campaign_id,
    occurredAt: row.occurred_at,
    type: row.type,
    summary: row.summary,
    payload: parseJsonObject(row.payload_json),
    provenance: row.provenance,
    createdAt: row.created_at,
  }));
}

export function restoreRecoveryAuditEvents(events = [], fallbackCampaignId = null) {
  const db = getDatabase();
  const insert = db.prepare(`INSERT OR IGNORE INTO events
    (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'recovery_restore', ?)`);
  const campaignExists = db.prepare('SELECT id FROM campaigns WHERE id = ?');
  const restore = db.transaction(() => {
    for (const event of events) {
      const targetCampaignId = campaignExists.get(event.campaignId)?.id || fallbackCampaignId;
      if (!targetCampaignId || !campaignExists.get(targetCampaignId)) continue;
      insert.run(
        event.id,
        targetCampaignId,
        event.occurredAt || event.createdAt,
        event.type,
        event.summary,
        JSON.stringify({
          ...event.payload,
          ...(targetCampaignId !== event.campaignId ? { originalCampaignId: event.campaignId } : {}),
        }),
        event.createdAt,
      );
    }
  });
  restore();
}

function mapMessage(row) {
  return {
    id: row.id,
    sequenceNumber: row.sequence_number,
    role: row.role,
    content: row.content,
    provider: row.provider,
    model: row.model,
    status: row.status,
    createdAt: row.created_at,
  };
}

function mapSession(row) {
  return {
    id: row.id,
    sequenceNumber: row.sequence_number,
    title: row.title,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

function mapCampaign(row) {
  const gameSystem = listGameSystems().find(system => system.id === row.game_package_id) || listGameSystems()[0] || null;
  const metadata = parseJsonObject(row.metadata_json);
  return {
    id: row.id,
    name: row.name,
    gamePackageId: row.game_package_id,
    gameSystem,
    status: row.status,
    metadata,
    usesBundledChronicle: getCampaignStarter(metadata.starterProfile).loreSources.some(([key]) => key === 'chronicle'),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function selectedCampaignId(db) {
  const selected = db.prepare("SELECT value FROM application_settings WHERE key = 'selected_campaign_id'").get();
  if (selected?.value) {
    const campaign = db.prepare("SELECT id FROM campaigns WHERE id = ? AND status = 'active'").get(selected.value);
    if (campaign) return campaign.id;
  }
  const fallback = db.prepare("SELECT id FROM campaigns WHERE status = 'active' ORDER BY updated_at DESC, created_at DESC LIMIT 1").get();
  if (!fallback) return null;
  setSelectedCampaignId(db, fallback.id);
  return fallback.id;
}

function setSelectedCampaignId(db, campaignId) {
  if (!campaignId) {
    db.prepare("DELETE FROM application_settings WHERE key = 'selected_campaign_id'").run();
    return;
  }
  db.prepare(`INSERT INTO application_settings (key, value, updated_at)
    VALUES ('selected_campaign_id', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(campaignId, now());
}

function campaignHasSystemBoundActivity(db, campaignId) {
  const playerMessages = db.prepare(`SELECT COUNT(*) AS count FROM messages
    WHERE session_id IN (SELECT id FROM sessions WHERE campaign_id = ?) AND role = 'player'`).get(campaignId)?.count || 0;
  const rolls = db.prepare('SELECT COUNT(*) AS count FROM roll_records WHERE campaign_id = ?').get(campaignId)?.count || 0;
  const sheetImports = db.prepare("SELECT COUNT(*) AS count FROM events WHERE campaign_id = ? AND type = 'character_sheet_imported'").get(campaignId)?.count || 0;
  const sessionCount = db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE campaign_id = ?').get(campaignId)?.count || 0;
  return playerMessages > 0 || rolls > 0 || sheetImports > 0 || sessionCount > 1;
}

function campaignLibraryRow(db, row, selectedId) {
  const summary = db.prepare(`SELECT
      COUNT(*) AS session_count,
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_session_count
    FROM sessions WHERE campaign_id = ?`).get(row.id);
  const messageCount = db.prepare(`SELECT COUNT(*) AS count FROM messages
    WHERE session_id IN (SELECT id FROM sessions WHERE campaign_id = ?)`).get(row.id)?.count || 0;
  const latestSession = db.prepare(`SELECT title FROM sessions WHERE campaign_id = ?
    ORDER BY status = 'active' DESC, sequence_number DESC LIMIT 1`).get(row.id);
  const mapped = mapCampaign(row);
  return {
    ...mapped,
    isSelected: row.id === selectedId,
    gameSystemLabel: mapped.gameSystem?.label || row.game_package_id,
    sessionCount: summary?.session_count || 0,
    activeSessionCount: summary?.active_session_count || 0,
    messageCount,
    latestSessionTitle: latestSession?.title || '',
    gamePackageLocked: campaignHasSystemBoundActivity(db, row.id),
  };
}

function mapEvent(row) {
  return {
    id: row.id,
    occurredAt: row.occurred_at,
    type: row.type,
    summary: row.summary,
    payload: parseJsonObject(row.payload_json),
    provenance: row.provenance,
    createdAt: row.created_at,
  };
}

function mapRollRecord(row) {
  return {
    id: row.id,
    rollRequestId: row.roll_request_id || null,
    label: row.label,
    poolDescription: row.pool_description,
    baseDice: row.base_dice ?? null,
    effectSnapshot: parseJsonArray(row.effect_snapshot_json),
    result: parseJsonObject(row.result_json),
    ownership: row.ownership,
    actor: row.actor_name || null,
    activation: parseJsonObject(row.request_activation_json || row.activation_json),
    createdAt: row.created_at,
    consumedAt: row.consumed_at || null,
    consumedByMessageId: row.consumed_by_message_id || null,
  };
}

function mapActionRecord(row) {
  return {
    id: row.id,
    inputText: row.input_text,
    loreContext: parseJsonArray(row.lore_context_json),
    telemetry: parseJsonObject(row.telemetry_json),
    proposals: parseJsonArray(row.proposal_json),
    acceptedUpdates: parseJsonArray(row.accepted_json),
    rejectedUpdates: parseJsonArray(row.rejected_json),
    status: row.status,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function mapTurnReview(row) {
  return {
    id: row.id,
    playerMessageId: row.player_message_id,
    storytellerReply: row.storyteller_reply,
    summaryContent: row.summary_content,
    provider: row.provider,
    model: row.model,
    playerMessage: row.input_text,
    loreContext: parseJsonArray(row.lore_context_json),
    telemetry: parseJsonObject(row.telemetry_json),
    proposals: parseJsonArray(row.proposal_json),
    acceptedUpdates: parseJsonArray(row.accepted_json),
    rejectedUpdates: parseJsonArray(row.rejected_json),
    risks: parseJsonArray(row.risks_json),
    status: row.status,
    resolutionNote: row.resolution_note || '',
    createdAt: row.created_at,
    resolvedAt: row.resolved_at || null,
  };
}

function consequenceCategoryForEvent(type = '') {
  if (['checkpoint_restored', 'turn_undone', 'campaign_forked'].includes(type)) return 'recovery';
  if (['turn_review_requested', 'turn_review_approved', 'turn_review_rejected', 'turn_review_setting_changed', 'turn_failed', 'gm_attention_acknowledged'].includes(type)) return 'review';
  if (['roll_resolved', 'rouse_check_resolved', 'npc_roll_resolved', 'manual_roll_consumed', 'sheet_activation_noted'].includes(type)) return 'mechanic';
  if (CONFLICT_EVENT_TYPES.includes(type)) return 'conflict';
  if ([
    'feeding_resolved',
    'moral_consequence_recorded',
    'character_state_updated',
    'superficial_health_mended',
    'aggravated_health_mended',
    'willpower_recovered',
    'character_damage_applied',
    'character_effect_added',
    'character_effect_resolved',
    'character_effect_expired',
    'beast_trigger_created',
    'beast_trigger_dismissed',
    'beast_trigger_activated',
    'beast_resistance_requested',
    'beast_resistance_resolved',
  ].includes(type)) return 'character';
  if (['relationship_memory_updated'].includes(type)) return 'relationship';
  if (['chronicle_planning_item_upserted', 'chronicle_planning_item_status_changed'].includes(type)) return 'planning';
  if (['lore_source_refreshed'].includes(type)) return 'lore';
  if (['agenda_updated', 'agenda_threshold', 'clock_updated', 'clock_advanced', 'world_advanced', 'world_event'].includes(type)) return 'world-pressure';
  if (['knowledge_propagated', 'gm_known_fact_override', 'gm_known_fact_updated', 'gm_known_fact_superseded', 'gm_known_fact_retired'].includes(type)) return 'knowledge';
  if (type.startsWith('gm_') || ['character_sheet_updated', 'gm_intent_profile_updated'].includes(type)) return 'gm-override';
  return 'event';
}

function consequenceExplanationForEvent(event) {
  const payload = event.payload || {};
  if (event.type === 'turn_failed') {
    return `The Storyteller turn was not committed${payload.provider ? ` after a ${payload.provider} provider failure` : ''}${payload.error ? `: ${payload.error}` : '.'}`;
  }
  if (event.type === 'gm_attention_acknowledged') {
    return `The GM dismissed an inbox notice${payload.note ? ` with the note: ${payload.note}` : ''}. The underlying audit history remains available.`;
  }
  if (event.type === 'lore_source_refreshed') {
    return `A reviewed project lore change replaced the campaign copy and rebuilt its chunks from ${payload.previousChunkCount ?? 'the previous count'} to ${payload.nextChunkCount ?? 'the new count'}.`;
  }
  if (event.type === 'turn_undone') {
    const messageCount = payload.reversedChanges?.messages?.length || 0;
    const eventCount = payload.reversedChanges?.events?.length || 0;
    return `The active timeline was rewound while preserving ${messageCount} message${messageCount === 1 ? '' : 's'} and ${eventCount} event${eventCount === 1 ? '' : 's'} in this reversal audit.`;
  }
  if (event.type === 'checkpoint_restored') {
    return 'The complete campaign database was restored from a verified checkpoint after creating an emergency backup.';
  }
  if (event.type === 'campaign_forked') {
    return `This alternate timeline was created from ${payload.sourceCampaignName || 'another campaign'} without changing its source timeline.`;
  }
  if (event.type === 'knowledge_propagated') {
    const holders = Array.isArray(payload.propagatedTo) && payload.propagatedTo.length ? payload.propagatedTo.join(', ') : 'new holders';
    return `Existing knowledge spread to ${holders} instead of creating a duplicate fact.`;
  }
  if (event.type === 'world_advanced') {
    const minutes = payload.minutes ? `${payload.minutes} minute${payload.minutes === 1 ? '' : 's'}` : 'time';
    return `Manual world advancement moved ${minutes}${payload.reason ? ` because ${payload.reason}` : ''}.`;
  }
  if (event.type === 'agenda_updated') {
    return `Agenda pressure changed${payload.pressureDelta ? ` by ${payload.pressureDelta}` : ''}${payload.currentStep ? `: ${payload.currentStep}` : ''}.`;
  }
  if (event.type === 'agenda_threshold') {
    return 'An agenda crossed a pressure band, so the world now has permission to show stronger consequences.';
  }
  if (event.type === 'feeding_resolved') {
    return `Feeding changed Hunger${payload.beforeHunger !== undefined && payload.afterHunger !== undefined ? ` from ${payload.beforeHunger} to ${payload.afterHunger}` : ''}${payload.vesselHarmed ? ' and harmed the vessel' : ''}.`;
  }
  if (event.type === 'moral_consequence_recorded') {
    return `A moral consequence was recorded${payload.stains !== undefined ? ` with ${payload.stains} Stain${payload.stains === 1 ? '' : 's'}` : ''}.`;
  }
  if (event.type === 'character_state_updated') {
    return `Character resources were updated${payload.reason ? `: ${payload.reason}` : ''}.`;
  }
  if (event.type === 'character_damage_applied') {
    const raw = payload.rawDamage ?? payload.markedDamage ?? 0;
    const marked = payload.markedDamage ?? raw;
    const conversion = payload.convertedToAggravated
      ? ` ${payload.convertedToAggravated} existing superficial damage converted to aggravated damage.`
      : '';
    const overflow = payload.overflow ? ` ${payload.overflow} damage could not be marked because the tracker was full.` : '';
    return `${payload.actor || 'A character'} took ${raw} raw ${payload.damageType || ''} ${payload.tracker || ''} damage, resulting in ${marked} tracker mark${marked === 1 ? '' : 's'}${payload.reason ? ` from ${payload.reason}` : ''}.${conversion}${overflow}`;
  }
  if (event.type === 'willpower_recovered') {
    return `${payload.actor || 'A character'} recovered ${payload.amount || 1} ${payload.resource === 'aggravatedWillpower' ? 'aggravated' : 'superficial'} Willpower damage through ${payload.label || 'a confirmed recovery procedure'}${payload.reason ? `: ${payload.reason}` : '.'}`;
  }
  if (event.type === 'aggravated_health_mended') {
    return `${payload.actor || 'A character'} completed three Rouse checks and mended ${payload.amount || 1} aggravated Health damage for ${payload.nightKey || 'the current night'}.`;
  }
  if (event.type === 'character_effect_added') {
    return `${payload.name || 'An ongoing state'} became active${payload.source ? ` from ${payload.source}` : ''}${payload.durationLabel ? ` (${payload.durationLabel})` : ''}.`;
  }
  if (event.type === 'character_effect_resolved') {
    return `${payload.name || 'An ongoing state'} was resolved${payload.resolution ? `: ${payload.resolution}` : '.'}`;
  }
  if (event.type === 'character_effect_expired') {
    return `${payload.name || 'A temporary effect'} expired${payload.reason ? ` because ${payload.reason}` : ''}.`;
  }
  if (event.type === 'beast_trigger_created') {
    return `${payload.actor || 'A character'} reached a possible ${payload.beastKind || 'Beast'} trigger from ${payload.source || 'the fiction'}. The Storyteller must resolve it before any loss-of-control state becomes active.`;
  }
  if (event.type === 'beast_trigger_dismissed') {
    return `The Storyteller dismissed ${payload.actor || 'the character'}'s possible ${payload.beastKind || 'Beast'} trigger${payload.resolution ? `: ${payload.resolution}` : '.'}`;
  }
  if (event.type === 'beast_trigger_activated') {
    return `${payload.actor || 'A character'} entered ${payload.effectName || payload.beastKind || 'a Beast state'} after Storyteller confirmation.`;
  }
  if (event.type === 'beast_resistance_requested') {
    return `${payload.actor || 'A character'} must make a player-owned frenzy resistance roll at Difficulty ${payload.difficulty}.`;
  }
  if (event.type === 'beast_resistance_resolved') {
    return `${payload.actor || 'A character'} ${payload.resisted ? 'resisted the frenzy trigger' : 'failed to resist and entered frenzy'} with ${payload.result?.successes ?? 0} success${payload.result?.successes === 1 ? '' : 'es'}.`;
  }
  if (event.type === 'conflict_started') {
    return `${payload.title || 'A conflict'} began with ${payload.participants?.length || 0} participant${payload.participants?.length === 1 ? '' : 's'} and the stakes: ${payload.stakes || 'not recorded'}.`;
  }
  if (event.type === 'conflict_turn_advanced') {
    return `Conflict order advanced to round ${payload.round}, with ${payload.activeActor || 'the next participant'} acting next${payload.note ? `: ${payload.note}` : '.'}`;
  }
  if (event.type === 'conflict_check_resolved') {
    return `${payload.actor || 'One side'} scored ${payload.actorResult?.successes ?? 0} against ${payload.target || 'the opposition'}'s ${payload.targetResult?.successes ?? 0}; ${payload.result === 'tie' ? 'the opposed check tied' : `${payload.winner || 'one side'} won by ${payload.margin}`}.`;
  }
  if (event.type === 'conflict_damage_applied') {
    return `${payload.actor || 'A participant'} took the reviewed conflict damage from ${payload.source || 'an opposed check'}.`;
  }
  if (event.type === 'conflict_damage_waived') {
    return `The Storyteller waived suggested damage for ${payload.actor || 'a participant'}${payload.reason ? `: ${payload.reason}` : '.'}`;
  }
  if (event.type === 'conflict_ended') {
    return `${payload.title || 'The conflict'} ended as ${payload.outcome || 'resolved'}: ${payload.consequences || 'no consequence recorded'}.`;
  }
  if (event.type === 'relationship_memory_updated') {
    return `${payload.source || 'An actor'}'s feelings toward ${payload.target || 'another actor'} changed${payload.reason ? ` because ${payload.reason}` : ''}.`;
  }
  if (event.type === 'chronicle_planning_item_status_changed') {
    return `Planning item "${payload.title || 'Untitled'}" moved from ${payload.previousStatus || 'unknown'} to ${payload.status || 'unknown'}${payload.reason ? ` because ${payload.reason}` : ''}.`;
  }
  if (event.type === 'chronicle_planning_item_upserted') {
    return `GM planning material was ${payload.id ? 'saved' : 'updated'} for ${payload.title || 'an item'}.`;
  }
  if (event.type === 'roll_resolved' || event.type === 'npc_roll_resolved') {
    return `A resolved roll was committed to the world state${payload.result?.outcome ? ` as ${payload.result.outcome}` : ''}.`;
  }
  if (event.type === 'rouse_check_resolved') {
    return `A Rouse check was committed${payload.result?.success === false ? ', increasing Hunger on failure' : ''}.`;
  }
  if (event.type === 'manual_roll_consumed') {
    return 'A stored manual roll was consumed by a matching requested roll.';
  }
  if (event.type === 'gm_intent_profile_updated') {
    return `GM-authored motive data for ${payload.actor || 'an actor'} changed future simulation context.`;
  }
  if (event.type.startsWith('gm_')) {
    return 'A GM override changed the durable campaign state.';
  }
  return event.provenance ? `Recorded from ${event.provenance}.` : 'Recorded campaign event.';
}

function flattenSearchableValues(value, output = []) {
  if (value === null || value === undefined) return output;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    output.push(String(value));
    return output;
  }
  if (Array.isArray(value)) {
    for (const item of value) flattenSearchableValues(item, output);
    return output;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) flattenSearchableValues(item, output);
  }
  return output;
}

function relatedEntityNamesForText(entityNames = [], ...values) {
  const haystack = values
    .flatMap(value => flattenSearchableValues(value))
    .join('\n')
    .toLowerCase();
  if (!haystack) return [];
  return entityNames
    .filter(name => name && haystack.includes(name.toLowerCase()))
    .slice(0, 12);
}

function buildConsequenceTrail(db, campaignId) {
  const entityNames = db.prepare(`SELECT name FROM entities
    WHERE campaign_id = ?
    ORDER BY length(name) DESC, name`).all(campaignId).map(row => row.name);
  const events = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ?
    ORDER BY created_at DESC, occurred_at DESC
    LIMIT 40`).all(campaignId).map(mapEvent);
  const actions = db.prepare(`SELECT * FROM action_records
    WHERE campaign_id = ?
    ORDER BY created_at DESC
    LIMIT 10`).all(campaignId).map(mapActionRecord);

  const eventEntries = events.map(event => {
    const explanation = consequenceExplanationForEvent(event);
    return {
      id: `event:${event.id}`,
      source: 'event',
      category: consequenceCategoryForEvent(event.type),
      type: event.type,
      title: event.type.replace(/_/g, ' '),
      summary: event.summary,
      explanation,
      relatedEntities: relatedEntityNamesForText(entityNames, event.summary, explanation, event.payload),
      occurredAt: event.occurredAt,
      createdAt: event.createdAt,
      provenance: event.provenance,
      payload: event.payload,
    };
  });

  const actionEntries = actions.map(action => {
    const narrationValidation = action.telemetry?.narrationValidation;
    const validationExplanation = narrationValidation?.status === 'repaired'
      ? ' Player-facing narration was repaired before it was shown.'
      : narrationValidation?.status === 'blocked'
        ? ' An unsafe generated continuation was withheld and replaced with a safe fallback.'
        : narrationValidation?.status === 'passed'
          ? ' Player-facing narration passed the safety guard.'
          : '';
    const explanation = `The Director accepted ${action.acceptedUpdates.length} update${action.acceptedUpdates.length === 1 ? '' : 's'} and rejected ${action.rejectedUpdates.length}.${validationExplanation}`;
    const payload = {
      acceptedUpdates: action.acceptedUpdates,
      rejectedUpdates: action.rejectedUpdates,
      loreContextCount: action.loreContext.length,
      narrationValidation,
    };
    return {
      id: `action:${action.id}`,
      source: 'action',
      category: 'player-action',
      type: 'action_record',
      title: 'player action resolved',
      summary: action.inputText,
      explanation,
      relatedEntities: relatedEntityNamesForText(entityNames, action.inputText, explanation, payload),
      occurredAt: action.completedAt || action.createdAt,
      createdAt: action.completedAt || action.createdAt,
      provenance: action.status,
      payload,
    };
  });

  return [...eventEntries, ...actionEntries]
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || a.id.localeCompare(b.id))
    .slice(0, 36);
}

function mapJournalCuration(row) {
  return {
    entryId: row.entry_id,
    important: Boolean(row.important),
    hidden: Boolean(row.hidden),
    excluded: Boolean(row.excluded),
    pinned: Boolean(row.pinned),
    correction: row.correction || '',
    note: row.note || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function uniqueEntitySlug(db, campaignId, name) {
  const base = slugify(name) || 'scene-actor';
  let slug = base;
  let index = 2;
  while (db.prepare('SELECT id FROM entities WHERE campaign_id = ? AND slug = ?').get(campaignId, slug)) {
    slug = `${base}-${index}`;
    index += 1;
  }
  return slug;
}

function upsertSceneActorEntity(db, campaignId, name, timestamp = now()) {
  const cleanName = compactString(name, 120);
  if (!cleanName) return null;
  const existing = findEntityId(db, campaignId, cleanName);
  if (existing) return existing;

  const entityId = randomUUID();
  db.prepare(`INSERT INTO entities
    (id, campaign_id, type, name, slug, metadata_json, source, created_at, updated_at)
    VALUES (?, ?, 'scene-actor', ?, ?, ?, 'scene_state', ?, ?)`)
    .run(entityId, campaignId, cleanName, uniqueEntitySlug(db, campaignId, cleanName), JSON.stringify({ role: 'scene participant' }), timestamp, timestamp);
  return entityId;
}

function sceneActorNamesFromState(db, campaignId) {
  const scene = db.prepare('SELECT participants_json FROM scene_states WHERE campaign_id = ?').get(campaignId);
  return new Set(parseJsonArray(scene?.participants_json).map(participant => participant.name).filter(Boolean));
}

function participantAliasNames(participant) {
  return [
    participant?.name,
    ...(Array.isArray(participant?.aliases) ? participant.aliases : []),
  ].map(name => compactString(name, 120)).filter(Boolean);
}

function normalizeActorName(name) {
  return compactString(name, 120).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function actorTokens(name) {
  return new Set(normalizeActorName(name).split(/\s+/).filter(token => token && !['the', 'a', 'an', 'in', 'red', 'silver', 'dressed', 'elegant', 'hidden', 'unknown'].includes(token)));
}

function canonicalParticipantName(participants, name) {
  const cleanName = compactString(name, 120);
  if (!cleanName) return cleanName;
  const normalized = normalizeActorName(cleanName);
  const participantList = Array.isArray(participants) ? participants : [];
  for (const participant of participantList) {
    for (const alias of participantAliasNames(participant)) {
      if (normalizeActorName(alias) === normalized) return participant.name || cleanName;
    }
  }
  for (const participant of participantList) {
    const canonical = normalizeActorName(participant?.name);
    if (canonical && (normalized.includes(canonical) || canonical.includes(normalized))) return participant.name;
  }
  const tokens = actorTokens(cleanName);
  if (!tokens.size) return cleanName;
  const matches = participantList.filter(participant => {
    const participantTokens = actorTokens(participant?.name);
    return [...tokens].some(token => participantTokens.has(token));
  });
  return matches.length === 1 ? matches[0].name : cleanName;
}

function canonicalizeNames(names, participants) {
  return compactStringList(names, 8, 80).map(name => canonicalParticipantName(participants, name));
}

function mergeAliases(existing = [], incoming = [], canonicalName = '') {
  const seen = new Set();
  return [canonicalName, ...existing, ...incoming]
    .map(alias => compactString(alias, 80))
    .filter(alias => {
      const normalized = normalizeActorName(alias);
      if (!alias || !normalized || normalizeActorName(canonicalName) === normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .slice(0, 8);
}

function participantReferenceSet(participant) {
  const values = [
    participant?.name,
    ...(Array.isArray(participant?.aliases) ? participant.aliases : []),
  ];
  return new Set(values.map(normalizeActorName).filter(Boolean));
}

function participantListReferencesActor(values, actor) {
  const actorReferences = participantReferenceSet(actor);
  return compactStringList(values, 16, 120).some(value => actorReferences.has(normalizeActorName(value)));
}

function cleanContradictorySceneVisibility(participants = []) {
  const participantList = Array.isArray(participants) ? participants : [];
  return participantList.map(participant => {
    if (!Array.isArray(participant?.hiddenFrom) || !participant.hiddenFrom.length) return participant;
    const hiddenFrom = participant.hiddenFrom.filter(observerName => {
      const observer = participantList.find(candidate => normalizeActorName(candidate?.name) === normalizeActorName(observerName));
      if (!observer) return true;
      const observerTracksParticipant =
        participantListReferencesActor(observer.awareOf, participant) ||
        participantListReferencesActor(observer.watching, participant) ||
        participantListReferencesActor(observer.canSee, participant);
      return !observerTracksParticipant;
    });
    return hiddenFrom.length === participant.hiddenFrom.length ? participant : { ...participant, hiddenFrom };
  });
}

function mergeSceneParticipants(currentParticipants = [], incomingParticipants = [], { replace = false } = {}) {
  const merged = new Map();
  if (!replace) {
    for (const participant of currentParticipants) {
      if (participant?.name) merged.set(normalizeActorName(participant.name), participant);
    }
  }
  for (const participant of incomingParticipants) {
    if (!participant?.name) continue;
    const canonicalName = canonicalParticipantName([...merged.values(), ...currentParticipants], participant.name);
    const key = normalizeActorName(canonicalName);
    const existing = merged.get(key);
    merged.set(key, {
      ...(existing || {}),
      ...participant,
      name: canonicalName,
      aliases: mergeAliases(existing?.aliases, [participant.name, ...(Array.isArray(participant.aliases) ? participant.aliases : [])], canonicalName),
    });
  }
  return cleanContradictorySceneVisibility([...merged.values()].slice(0, 12));
}

function sceneActorNamesFromProposals(proposals) {
  const names = new Set();
  for (const proposal of Array.isArray(proposals) ? proposals : []) {
    if (proposal?.type !== 'scene_state' || !Array.isArray(proposal.participants)) continue;
    for (const participant of proposal.participants) {
      const name = compactString(participant?.name, 120);
      if (name) names.add(name);
    }
  }
  return names;
}

function resolveEntityReference(db, campaignId, name, allowedSceneActors = new Set()) {
  const scene = db.prepare('SELECT participants_json FROM scene_states WHERE campaign_id = ?').get(campaignId);
  const currentParticipants = parseJsonArray(scene?.participants_json);
  const cleanName = canonicalParticipantName(currentParticipants, name);
  if (!cleanName) return null;
  const entityId = findEntityId(db, campaignId, cleanName);
  if (entityId) return { name: cleanName, entityId, sceneActor: false };
  if ([...allowedSceneActors].some(actorName => actorName.toLowerCase() === cleanName.toLowerCase())) {
    return { name: cleanName, entityId: null, sceneActor: true };
  }
  return null;
}

function materializeEntityReference(db, campaignId, reference, timestamp) {
  if (!reference) return null;
  return reference.entityId || upsertSceneActorEntity(db, campaignId, reference.name, timestamp);
}



function normalizeTraitName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function titleCaseTraitName(name) {
  return String(name || '')
    .trim()
    .split(/\s+/)
    .map(part => part ? `${part[0].toUpperCase()}${part.slice(1)}` : '')
    .join(' ');
}

function validateTraitObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Character sheet ${label} must be an object.`);
  }
  return Object.entries(value).map(([name, rawValue]) => {
    const score = Number(rawValue);
    if (!name.trim() || !Number.isInteger(score) || score < 0 || score > 10) {
      throw new Error(`Character sheet ${label} contains an invalid trait value.`);
    }
    return [titleCaseTraitName(name), score];
  });
}

function maxDisciplineLevels(db, campaignId, sheet) {
  return getCampaignGameSystem(db, campaignId).sheet.maxDisciplineLevels(sheet);
}

function ensureStarterCharacterSheet(db, campaignId, starter) {
  const playerId = findEntityId(db, campaignId, starter.playerName);
  if (!playerId) return;
  const importedSheet = db.prepare('SELECT entity_id FROM character_sheets WHERE campaign_id = ? AND entity_id = ?').get(campaignId, playerId);
  if (importedSheet) return;
  const timestamp = now();
  const insertTrait = db.prepare(`INSERT OR IGNORE INTO character_traits
    (campaign_id, entity_id, category, name, value, source, updated_at)
    VALUES (?, ?, ?, ?, ?, 'starter_default', ?)`);
  for (const [category, name, value] of starter.starterTraits) {
    insertTrait.run(campaignId, playerId, category, name, value, timestamp);
  }
}

function upsertRelationshipMemoryRecord(db, campaignId, {
  sourceName,
  targetName,
  currentFeeling = '',
  reason = '',
  scores = {},
  debts = [],
  promises = [],
  leverage = [],
  boundaries = [],
  sharedHistory = [],
  notes = '',
  visibility = 'gm',
  provenance = 'authored_lore',
  timestamp = now(),
} = {}) {
  const sourceId = findEntityId(db, campaignId, sourceName);
  const targetId = findEntityId(db, campaignId, targetName);
  if (!sourceId || !targetId || sourceId === targetId) return null;
  const existing = db.prepare(`SELECT id FROM relationship_memories
    WHERE campaign_id = ? AND source_entity_id = ? AND target_entity_id = ?`).get(campaignId, sourceId, targetId);
  const updatePayload = [
    compactString(currentFeeling, 220),
    compactString(reason, 500),
    JSON.stringify(scores && typeof scores === 'object' && !Array.isArray(scores) ? scores : {}),
    JSON.stringify(compactStringList(debts, 12, 220)),
    JSON.stringify(compactStringList(promises, 12, 220)),
    JSON.stringify(compactStringList(leverage, 12, 220)),
    JSON.stringify(compactStringList(boundaries, 12, 220)),
    JSON.stringify(compactStringList(sharedHistory, 16, 240)),
    compactString(notes, 800),
    visibility === 'player' ? 'player' : 'gm',
    provenance,
    timestamp,
  ];
  if (existing) {
    db.prepare(`UPDATE relationship_memories
      SET current_feeling = ?, reason = ?, scores_json = ?, debts_json = ?, promises_json = ?,
          leverage_json = ?, boundaries_json = ?, shared_history_json = ?, notes = ?,
          visibility = ?, provenance = ?, updated_at = ?
      WHERE id = ? AND campaign_id = ?`)
      .run(...updatePayload, existing.id, campaignId);
    return existing.id;
  }
  const id = randomUUID();
  const insertPayload = [
    ...updatePayload.slice(0, -1),
    timestamp,
    timestamp,
  ];
  db.prepare(`INSERT INTO relationship_memories
    (id, campaign_id, source_entity_id, target_entity_id, current_feeling, reason,
     scores_json, debts_json, promises_json, leverage_json, boundaries_json,
     shared_history_json, notes, visibility, provenance, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, campaignId, sourceId, targetId, ...insertPayload);
  return id;
}

function ensureRelationshipMemorySeed(db, campaignId, starter) {
  const existing = db.prepare('SELECT id FROM relationship_memories WHERE campaign_id = ? LIMIT 1').get(campaignId);
  if (existing) return;
  const timestamp = now();
  for (const memory of starter.relationshipMemories) {
    upsertRelationshipMemoryRecord(db, campaignId, { ...memory, timestamp });
  }
}

function ensureWorldSeed(db, campaignId, starter = campaignStarter(db, campaignId)) {
  const existing = db.prepare('SELECT campaign_id FROM campaign_worlds WHERE campaign_id = ?').get(campaignId);
  if (existing) return;

  const timestamp = now();
  db.prepare(`INSERT INTO campaign_worlds (campaign_id, current_time, created_at, updated_at)
    VALUES (?, ?, ?, ?)`)
    .run(campaignId, starter.initialTime, timestamp, timestamp);

  const entityIds = new Map();
  const insertEntity = db.prepare(`INSERT INTO entities
    (id, campaign_id, type, name, slug, metadata_json, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'authored_lore', ?, ?)`);
  for (const [type, name, metadata] of starter.entities) {
    const id = randomUUID();
    entityIds.set(name, id);
    insertEntity.run(id, campaignId, type, name, slugify(name), JSON.stringify(metadata), timestamp, timestamp);
  }

  const insertRelationship = db.prepare(`INSERT INTO relationships
    (id, campaign_id, from_entity_id, to_entity_id, kind, value, visibility, provenance, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'authored_lore', ?)`);
  for (const [from, to, ...fields] of starter.relationships) {
    insertRelationship.run(randomUUID(), campaignId, entityIds.get(from), entityIds.get(to), ...fields, timestamp);
  }
  db.prepare(`INSERT INTO character_states (campaign_id, entity_id, hunger, updated_at)
    VALUES (?, ?, ?, ?)`)
    .run(campaignId, entityIds.get(starter.playerName), starter.initialHunger, timestamp);

  const insertFact = db.prepare(`INSERT INTO facts
    (id, campaign_id, subject_entity_id, predicate, content, visibility, provenance, source, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 'authored_lore', ?, ?)`);
  for (const [subject, ...fields] of starter.facts) {
    insertFact.run(randomUUID(), campaignId, entityIds.get(subject), ...fields, timestamp);
  }

  const insertClock = db.prepare(`INSERT INTO clocks
    (id, campaign_id, name, current_value, target_value, visibility, description, provenance, created_at, updated_at)
    VALUES (?, ?, ?, 0, ?, ?, ?, 'authored_lore', ?, ?)`);
  for (const clock of starter.clocks) insertClock.run(randomUUID(), campaignId, ...clock, timestamp, timestamp);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, provenance, created_at)
    VALUES (?, ?, ?, 'campaign_seeded', ?, 'authored_lore', ?)`)
    .run(randomUUID(), campaignId, starter.initialTime, starter.seedSummary, timestamp);
  ensureStarterCharacterSheet(db, campaignId, starter);
}

function ensureWorldTimeShape(db, campaignId) {
  const world = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?').get(campaignId);
  if (world?.current_time && /^\d{2}:\d{2}:\d{2}$/.test(world.current_time)) {
    db.prepare('UPDATE campaign_worlds SET "current_time" = ?, updated_at = ? WHERE campaign_id = ?')
      .run(`2026-01-01T${world.current_time}-08:00`, now(), campaignId);
  } else if (world?.current_time && /^2000-01-01 \d{2}:\d{2}:\d{2}$/.test(world.current_time)) {
    db.prepare('UPDATE campaign_worlds SET "current_time" = ?, updated_at = ? WHERE campaign_id = ?')
      .run(`2026-01-01T${world.current_time.slice(11)}-08:00`, now(), campaignId);
  } else if (world?.current_time && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(world.current_time)) {
    db.prepare('UPDATE campaign_worlds SET "current_time" = ?, updated_at = ? WHERE campaign_id = ?')
      .run(`${world.current_time.replace(' ', 'T')}-08:00`, now(), campaignId);
  }
}

function parseCampaignTime(value) {
  const normalized = typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(' ', 'T')}-08:00`
    : value;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-])(\d{2}):(\d{2})$/.exec(normalized || '');
  if (!match) return null;
  const [, year, month, day, hour, minute, second, sign, offsetHour, offsetMinute] = match;
  const offsetMinutes = (sign === '-' ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute));
  const localUtcMs = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
  return {
    utcMs: localUtcMs - offsetMinutes * 60_000,
    offsetMinutes,
  };
}

function formatCampaignTime(utcMs, offsetMinutes) {
  const local = new Date(utcMs + offsetMinutes * 60_000);
  const pad = value => String(value).padStart(2, '0');
  const sign = offsetMinutes < 0 ? '-' : '+';
  const absoluteOffset = Math.abs(offsetMinutes);
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}${sign}${pad(Math.floor(absoluteOffset / 60))}:${pad(absoluteOffset % 60)}`;
}

function addCampaignMinutes(currentTime, minutes) {
  const parsed = parseCampaignTime(currentTime) || parseCampaignTime('2026-01-01T20:00:00-08:00');
  return formatCampaignTime(parsed.utcMs + minutes * 60_000, parsed.offsetMinutes);
}

function ensureAgendaSeed(db, campaignId, starter) {
  const existing = db.prepare('SELECT id FROM agendas WHERE campaign_id = ? LIMIT 1').get(campaignId);
  if (existing) {
    ensureAgendaThresholdDefaults(db, campaignId);
    return;
  }

  const timestamp = now();
  const insertAgenda = db.prepare(`INSERT OR IGNORE INTO agendas
    (id, campaign_id, owner_entity_id, name, goal, current_step, pressure, status, visibility, provenance, consequence_json, last_pressure_band, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, 'system_seed', ?, ?, ?, ?)`);
  for (const [name, goal, step, pressure, visibility] of starter.agendas) {
    insertAgenda.run(
      randomUUID(), campaignId, null, name, goal, step, pressure, visibility,
      JSON.stringify(defaultAgendaConsequences(name, starter)), agendaPressureBand(pressure), timestamp, timestamp,
    );
  }
}

function agendaPressureBand(pressure) {
  if (pressure >= 6) return 'triggered';
  if (pressure >= 4) return 'imminent';
  if (pressure >= 2) return 'active';
  return 'low';
}

function defaultAgendaConsequences(name, starter) {
  const consequences = starter.agendaConsequences || {};
  if (Object.hasOwn(consequences, name)) return consequences[name];
  return {
    active: 'This agenda is exerting pressure on the scene.',
    imminent: 'This agenda is close to forcing a visible consequence.',
    triggered: 'This agenda forces a consequence into the fiction.',
  };
}

function parseJsonObject(value) {
  try {
    const parsed = JSON.parse(value || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeEnum(value, allowed, fallback) {
  return allowed.has(value) ? value : fallback;
}

function normalizePlanningItemInput(input = {}, existing = {}) {
  const title = compactString(input.title ?? existing.title, 180);
  if (!title) throw new Error('Planning item requires a title.');
  const status = normalizeEnum(input.status ?? existing.status, PLANNING_ITEM_STATUSES, 'planned');
  return {
    parentId: compactString(input.parentId ?? input.parent_id ?? existing.parent_id, 80) || null,
    kind: normalizeEnum(input.kind ?? existing.kind, PLANNING_ITEM_KINDS, 'other'),
    title,
    summary: compactString(input.summary ?? existing.summary, 800),
    details: compactString(input.details ?? existing.details, 4000),
    status,
    importance: normalizeEnum(input.importance ?? existing.importance, PLANNING_ITEM_IMPORTANCE, 'flexible'),
    visibility: (input.visibility ?? existing.visibility) === 'player' ? 'player' : 'gm',
    requiredness: normalizeEnum(input.requiredness ?? existing.requiredness, PLANNING_ITEM_REQUIREDNESS, 'optional'),
    tone: compactString(input.tone ?? existing.tone, 240),
    dramaticQuestion: compactString(input.dramaticQuestion ?? input.dramatic_question ?? existing.dramatic_question, 500),
    tags: compactUniqueStringList(input.tags ?? parseJsonArray(existing.tags_json), 16, 80),
    linkedEntities: compactUniqueStringList(input.linkedEntities ?? input.linked_entities ?? parseJsonArray(existing.linked_entities_json), 24, 120),
    secrets: compactUniqueStringList(input.secrets ?? parseJsonArray(existing.secrets_json), 24, 300),
    clues: compactUniqueStringList(input.clues ?? parseJsonArray(existing.clues_json), 24, 300),
    hooks: compactUniqueStringList(input.hooks ?? parseJsonArray(existing.hooks_json), 24, 300),
    notes: compactString(input.notes ?? existing.notes, 1600),
    provenance: compactString(input.provenance ?? existing.provenance, 120) || 'gm_planning',
    usedAt: input.usedAt ?? input.used_at ?? existing.used_at ?? (status === 'used' ? now() : null),
  };
}

function mapPlanningItem(row) {
  return {
    id: row.id,
    parentId: row.parent_id,
    kind: row.kind,
    title: row.title,
    summary: row.summary,
    details: row.details,
    status: row.status,
    importance: row.importance,
    visibility: row.visibility,
    requiredness: row.requiredness,
    tone: row.tone,
    dramaticQuestion: row.dramatic_question,
    tags: parseJsonArray(row.tags_json),
    linkedEntities: parseJsonArray(row.linked_entities_json),
    secrets: parseJsonArray(row.secrets_json),
    clues: parseJsonArray(row.clues_json),
    hooks: parseJsonArray(row.hooks_json),
    notes: row.notes,
    provenance: row.provenance,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    usedAt: row.used_at,
  };
}

function mapCampaignNote(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    title: row.title,
    body: row.body,
    category: row.category,
    visibility: row.visibility,
    status: row.status,
    pinned: Boolean(row.pinned),
    relatedEntities: parseJsonArray(row.related_entities_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

function mapProgressionRecord(row) {
  return {
    id: row.id,
    sessionId: row.session_id,
    entityId: row.entity_id,
    actor: row.actor_name || null,
    kind: row.kind,
    amount: row.amount,
    reason: row.reason,
    traitCategory: row.trait_category,
    traitName: row.trait_name,
    fromValue: row.from_value,
    toValue: row.to_value,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

function summarizeCharacterSheet(metadata, traits) {
  const byCategory = category => traits
    .filter(trait => trait.category === category)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const attributes = byCategory('attribute');
  const skills = byCategory('skill');
  const disciplines = byCategory('discipline');
  const traitValues = new Map(traits.map(trait => [normalizeTraitName(trait.name), trait.value]));
  const derivedMaxHealth = Number.isInteger(traitValues.get('stamina')) ? traitValues.get('stamina') + 3 : null;
  const derivedMaxWillpower = Number.isInteger(traitValues.get('composure')) && Number.isInteger(traitValues.get('resolve'))
    ? traitValues.get('composure') + traitValues.get('resolve')
    : null;
  const powers = Array.isArray(metadata.disciplines)
    ? metadata.disciplines.map(power => ({
      name: power.name,
      discipline: power.discipline,
      level: power.level,
      dicePool: power.dicePool,
      rouseChecks: power.rouseChecks,
      summary: power.summary,
      description: power.description,
      amalgamPrerequisites: Array.isArray(power.amalgamPrerequisites) ? power.amalgamPrerequisites : [],
    })).slice(0, 12)
    : [];
  const rituals = Array.isArray(metadata.rituals)
    ? metadata.rituals.map(ritual => ({
      name: ritual.name,
      level: ritual.level,
      dicePool: ritual.dicePool,
      rouseChecks: ritual.rouseChecks,
      requiredTime: ritual.requiredTime,
      summary: ritual.summary,
      description: ritual.description,
      ingredients: ritual.ingredients,
    })).slice(0, 12)
    : [];
  return {
    editable: {
      humanity: Number.isInteger(metadata.humanity) ? metadata.humanity : null,
      stains: Number.isInteger(metadata.stains) ? metadata.stains : 0,
      experience: Number.isInteger(metadata.experience) ? metadata.experience : null,
      ambition: metadata.ambition || '',
      desire: metadata.desire || '',
      notes: metadata.notes || '',
      sessionNotes: metadata.sessionNotes || '',
    },
    identity: {
      clan: metadata.clan || '',
      sect: metadata.sect || '',
      sire: metadata.sire || '',
      predatorType: metadata.predatorType?.name || '',
      generation: metadata.generation ?? null,
      bloodPotency: metadata.bloodPotency ?? null,
      humanity: metadata.humanity ?? null,
      stains: Number.isInteger(metadata.stains) ? metadata.stains : 0,
      ambition: metadata.ambition || '',
      desire: metadata.desire || '',
    },
    limits: {
      maxHealth: metadata.maxHealth ?? derivedMaxHealth,
      maxWillpower: metadata.maxWillpower ?? derivedMaxWillpower,
    },
    topAttributes: attributes.filter(trait => trait.value > 0).slice(0, 6),
    topSkills: skills.filter(trait => trait.value > 0).slice(0, 8),
    disciplines: disciplines.filter(trait => trait.value > 0),
    powers,
    rituals,
    specialties: Array.isArray(metadata.skillSpecialties)
      ? metadata.skillSpecialties.filter(item => item?.skill && item?.name).slice(0, 12)
      : [],
    merits: Array.isArray(metadata.merits) ? metadata.merits.map(item => ({ name: item.name, level: item.level, summary: item.summary })).slice(0, 10) : [],
    flaws: Array.isArray(metadata.flaws) ? metadata.flaws.map(item => ({ name: item.name, level: item.level, summary: item.summary })).slice(0, 10) : [],
    touchstones: Array.isArray(metadata.touchstones) ? metadata.touchstones.slice(0, 6) : [],
  };
}

function currentAgendaConsequence(consequences, band) {
  if (band === 'low') return '';
  return consequences[band] || '';
}

function ensureAgendaThresholdDefaults(db, campaignId) {
  const timestamp = now();
  const agendas = db.prepare('SELECT id, name, pressure, consequence_json, last_pressure_band FROM agendas WHERE campaign_id = ?').all(campaignId);
  const update = db.prepare('UPDATE agendas SET consequence_json = ?, last_pressure_band = ?, updated_at = ? WHERE id = ?');
  for (const agenda of agendas) {
    const consequences = parseJsonObject(agenda.consequence_json);
    const hasConsequences = Object.keys(consequences).length > 0;
    const band = agendaPressureBand(agenda.pressure);
    if (!hasConsequences || !agenda.last_pressure_band) {
      update.run(JSON.stringify(hasConsequences ? consequences : defaultAgendaConsequences(agenda.name, campaignStarter(db, campaignId))), band, timestamp, agenda.id);
    }
  }
}

function ensureSceneState(db, campaignId) {
  const existing = db.prepare('SELECT campaign_id FROM scene_states WHERE campaign_id = ?').get(campaignId);
  if (existing) return;

  const timestamp = now();
  db.prepare(`INSERT INTO scene_states
    (campaign_id, location, summary, participants_json, visible_threats_json, open_questions_json, gm_notes_json, zones_json, routes_json, recent_beats_json, provenance, created_at, updated_at)
    VALUES (?, '', '', '[]', '[]', '[]', '[]', '[]', '[]', '[]', 'system', ?, ?)`)
    .run(campaignId, timestamp, timestamp);
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function compactString(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

function compactStringList(value, limit, itemLimit = 160) {
  return Array.isArray(value)
    ? value.map(item => compactString(item, itemLimit)).filter(Boolean).slice(0, limit)
    : [];
}

function compactUniqueStringList(value, limit, itemLimit = 160) {
  const seen = new Set();
  const items = [];
  for (const item of Array.isArray(value) ? value : []) {
    const clean = compactString(item, itemLimit);
    const key = clean.toLowerCase().replace(/\s+/g, ' ').replace(/[^\w\s]+/g, '').trim();
    if (!clean || !key || seen.has(key)) continue;
    seen.add(key);
    items.push(clean);
    if (items.length >= limit) break;
  }
  return items;
}

const EFFECT_KINDS = new Set(['condition', 'temporary_effect']);
const EFFECT_DURATIONS = new Set(['manual', 'uses', 'campaign_time', 'derived']);
const EFFECT_SCOPES = new Set(['all', 'physical', 'social', 'mental']);

function mapCharacterEffect(row) {
  if (!row) return null;
  const durationKind = row.duration_kind || 'manual';
  const durationLabel = durationKind === 'uses'
    ? `${row.remaining_uses ?? 0} relevant roll${row.remaining_uses === 1 ? '' : 's'} remaining`
    : durationKind === 'campaign_time'
      ? `until ${row.expires_at}`
      : durationKind === 'derived'
        ? 'while its rules trigger remains true'
        : row.end_condition || 'until the Storyteller resolves it';
  return {
    id: row.id,
    actorId: row.entity_id,
    actor: row.actor_name || '',
    definitionKey: row.definition_key,
    kind: row.kind,
    name: row.name,
    description: row.description,
    source: row.source,
    visibility: row.visibility,
    status: row.status,
    durationKind,
    durationLabel,
    remainingUses: row.remaining_uses,
    expiresAt: row.expires_at || null,
    endCondition: row.end_condition || '',
    modifiers: parseJsonArray(row.modifiers_json),
    metadata: parseJsonObject(row.metadata_json),
    provenance: row.provenance,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    endedAt: row.ended_at || null,
  };
}

function characterEffectDefinitions(db, campaignId) {
  return getCampaignGameSystem(db, campaignId).conditions.definitions || [];
}

function characterEffectDefinition(db, campaignId, key) {
  return characterEffectDefinitions(db, campaignId).find(definition => definition.key === key) || null;
}

function normalizeEffectModifiers(value, fallback = []) {
  const raw = Array.isArray(value) ? value : fallback;
  return raw.slice(0, 4).map(modifier => {
    const scope = EFFECT_SCOPES.has(modifier?.scope) ? modifier.scope : 'all';
    const amount = Number(modifier?.value);
    const reason = compactString(modifier?.reason, 240);
    if (!Number.isInteger(amount) || amount < -5 || amount > 5 || amount === 0) return null;
    return { scope, value: amount, reason };
  }).filter(Boolean);
}

function insertCharacterEffectEvent(db, campaignId, type, summary, payload, provenance, timestamp) {
  db.prepare(`INSERT INTO events
    (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, ?, ?)`)
    .run(randomUUID(), campaignId, campaignId, type, summary, JSON.stringify(payload), provenance, timestamp);
}

function createCharacterEffectRecord(db, campaignId, actor, input, {
  provenance = 'gm_tool',
  timestamp = now(),
  allowDerived = false,
} = {}) {
  const definition = characterEffectDefinition(db, campaignId, input.definitionKey);
  if (definition?.systemManaged && !allowDerived) {
    throw new Error(`${definition.name} is managed automatically by the rules engine.`);
  }

  const definitionKey = definition?.key || 'custom';
  const kind = EFFECT_KINDS.has(input.kind) ? input.kind : definition?.kind || 'condition';
  const name = compactString(input.name, 120) || definition?.name || '';
  const description = compactString(input.description, 600) || definition?.description || '';
  const source = compactString(input.source, 240);
  const visibility = input.visibility === 'gm' ? 'gm' : 'player';
  const durationKind = EFFECT_DURATIONS.has(input.durationKind)
    ? input.durationKind
    : definition?.defaultDurationKind || 'manual';
  const endCondition = compactString(input.endCondition, 300);
  const modifiers = normalizeEffectModifiers(input.modifiers, definition?.defaultModifiers || []);
  const remainingUses = durationKind === 'uses'
    ? Number(input.remainingUses ?? definition?.defaultUses ?? 1)
    : null;
  const expiresAt = durationKind === 'campaign_time' ? compactString(input.expiresAt, 80) : null;

  if (!actor?.id || !name || source.length < 3) {
    throw new Error('Condition or effect requires a known actor, name, and source.');
  }
  if (durationKind === 'derived' && !allowDerived) {
    throw new Error('Derived conditions can only be managed by the rules engine.');
  }
  if (durationKind === 'uses' && (!Number.isInteger(remainingUses) || remainingUses < 1 || remainingUses > 99)) {
    throw new Error('Use-based effects require 1-99 remaining relevant rolls.');
  }
  if (durationKind === 'campaign_time' && !Number.isFinite(Date.parse(expiresAt))) {
    throw new Error('Campaign-time effects require a valid expiry timestamp.');
  }

  const id = randomUUID();
  db.prepare(`INSERT INTO character_effects
    (id, campaign_id, entity_id, definition_key, kind, name, description, source,
     visibility, status, duration_kind, remaining_uses, expires_at, end_condition,
     modifiers_json, metadata_json, provenance, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      id,
      campaignId,
      actor.id,
      definitionKey,
      kind,
      name,
      description,
      source,
      visibility,
      durationKind,
      remainingUses,
      expiresAt,
      endCondition,
      JSON.stringify(modifiers),
      JSON.stringify(input.metadata && typeof input.metadata === 'object' ? input.metadata : {}),
      provenance,
      timestamp,
      timestamp,
    );
  const effect = mapCharacterEffect(db.prepare(`SELECT ce.*, e.name AS actor_name
    FROM character_effects ce JOIN entities e ON e.id = ce.entity_id
    WHERE ce.id = ?`).get(id));
  insertCharacterEffectEvent(
    db,
    campaignId,
    'character_effect_added',
    `${actor.name} gained ${name}.`,
    {
      effectId: id,
      actorId: actor.id,
      actor: actor.name,
      name,
      source,
      durationKind,
      durationLabel: effect.durationLabel,
      modifiers,
    },
    provenance,
    timestamp,
  );
  return effect;
}

function endCharacterEffectRecord(db, campaignId, row, {
  status = 'resolved',
  resolution = '',
  provenance = 'gm_tool',
  timestamp = now(),
} = {}) {
  if (!row || row.campaign_id !== campaignId || row.status !== 'active') return null;
  const nextStatus = status === 'expired' ? 'expired' : 'resolved';
  db.prepare(`UPDATE character_effects
    SET status = ?, metadata_json = ?, updated_at = ?, ended_at = ?
    WHERE id = ? AND campaign_id = ? AND status = 'active'`)
    .run(
      nextStatus,
      JSON.stringify({ ...parseJsonObject(row.metadata_json), resolution: compactString(resolution, 500) }),
      timestamp,
      timestamp,
      row.id,
      campaignId,
    );
  const actor = db.prepare('SELECT name FROM entities WHERE id = ? AND campaign_id = ?').get(row.entity_id, campaignId);
  const eventType = nextStatus === 'expired' ? 'character_effect_expired' : 'character_effect_resolved';
  insertCharacterEffectEvent(
    db,
    campaignId,
    eventType,
    `${actor?.name || 'Actor'}: ${row.name} ${nextStatus}.`,
    {
      effectId: row.id,
      actorId: row.entity_id,
      actor: actor?.name || '',
      name: row.name,
      resolution: compactString(resolution, 500),
      reason: compactString(resolution, 500),
    },
    provenance,
    timestamp,
  );
  return mapCharacterEffect(db.prepare(`SELECT ce.*, e.name AS actor_name
    FROM character_effects ce JOIN entities e ON e.id = ce.entity_id
    WHERE ce.id = ?`).get(row.id));
}

function expireTimedCharacterEffects(db, campaignId, timestamp = now()) {
  const campaignTime = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?')
    .get(campaignId)?.current_time;
  const campaignMillis = Date.parse(campaignTime || '');
  if (!Number.isFinite(campaignMillis)) return;
  const due = db.prepare(`SELECT * FROM character_effects
    WHERE campaign_id = ? AND status = 'active' AND duration_kind = 'campaign_time' AND expires_at IS NOT NULL`)
    .all(campaignId)
    .filter(row => {
      const expiry = Date.parse(row.expires_at);
      return Number.isFinite(expiry) && expiry <= campaignMillis;
    });
  for (const row of due) {
    endCharacterEffectRecord(db, campaignId, row, {
      status: 'expired',
      resolution: `Campaign time reached ${row.expires_at}.`,
      provenance: 'rules',
      timestamp,
    });
  }
}

function activeCharacterEffects(db, campaignId, entityId) {
  expireTimedCharacterEffects(db, campaignId);
  return db.prepare(`SELECT ce.*, e.name AS actor_name
    FROM character_effects ce
    JOIN entities e ON e.id = ce.entity_id
    WHERE ce.campaign_id = ? AND ce.entity_id = ? AND ce.status = 'active'
    ORDER BY ce.kind, ce.created_at`)
    .all(campaignId, entityId)
    .map(mapCharacterEffect);
}

function syncDerivedCharacterEffects(db, campaignId, entityId, timestamp = now()) {
  const gameSystem = getCampaignGameSystem(db, campaignId);
  const actor = db.prepare('SELECT id, name FROM entities WHERE id = ? AND campaign_id = ?').get(entityId, campaignId);
  if (!actor) return;
  const resources = getCharacterResourceState(db, campaignId, entityId);
  const limits = getCharacterResourceLimits(db, campaignId, entityId);
  const desired = gameSystem.conditions.derive(resources, limits) || [];
  const desiredByKey = new Map(desired.map(item => [item.definitionKey, item]));
  const activeDerived = db.prepare(`SELECT * FROM character_effects
    WHERE campaign_id = ? AND entity_id = ? AND status = 'active' AND duration_kind = 'derived'`)
    .all(campaignId, entityId);
  const activeKeys = new Set(activeDerived.map(row => row.definition_key));

  for (const item of desired) {
    if (activeKeys.has(item.definitionKey)) continue;
    const definition = characterEffectDefinition(db, campaignId, item.definitionKey);
    if (!definition?.systemManaged) continue;
    createCharacterEffectRecord(db, campaignId, actor, {
      definitionKey: item.definitionKey,
      source: item.source || definition.description,
      visibility: 'player',
      durationKind: 'derived',
      endCondition: 'The underlying tracker is no longer filled.',
    }, { provenance: 'rules', timestamp, allowDerived: true });
  }

  for (const row of activeDerived) {
    if (desiredByKey.has(row.definition_key)) continue;
    endCharacterEffectRecord(db, campaignId, row, {
      status: 'resolved',
      resolution: 'The underlying rules trigger no longer applies.',
      provenance: 'rules',
      timestamp,
    });
  }
}

function applyCharacterEffectsToPool(db, campaignId, entityId, poolDescription, baseTotal) {
  const effects = activeCharacterEffects(db, campaignId, entityId);
  const evaluation = getCampaignGameSystem(db, campaignId).conditions.applyPoolModifiers({
    poolDescription,
    effects,
  });
  const totalDice = clampResource(baseTotal + evaluation.totalModifier, 1, 20);
  const effectIds = [...new Set(evaluation.applied.map(modifier => modifier.effectId).filter(Boolean))];
  return {
    baseDice: baseTotal,
    totalDice,
    domain: evaluation.domain,
    totalModifier: evaluation.totalModifier,
    appliedModifiers: evaluation.applied,
    effectSnapshot: effects
      .filter(effect => effectIds.includes(effect.id))
      .map(effect => ({
        id: effect.id,
        name: effect.name,
        durationKind: effect.durationKind,
        remainingUses: effect.remainingUses,
        modifiers: evaluation.applied.filter(modifier => modifier.effectId === effect.id),
      })),
  };
}

function effectModifierDescription(evaluation) {
  if (!evaluation?.appliedModifiers?.length) return '';
  const parts = evaluation.appliedModifiers.map(modifier => (
    `${modifier.effectName} ${modifier.value > 0 ? '+' : ''}${modifier.value}`
  ));
  return `; states ${parts.join(', ')}`;
}

function consumeCharacterEffectUses(db, campaignId, snapshot = [], timestamp = now()) {
  for (const item of Array.isArray(snapshot) ? snapshot : []) {
    if (item?.durationKind !== 'uses' || !item.id) continue;
    const row = db.prepare(`SELECT * FROM character_effects
      WHERE id = ? AND campaign_id = ? AND status = 'active' AND duration_kind = 'uses'`)
      .get(item.id, campaignId);
    if (!row) continue;
    const remaining = Math.max(0, Number(row.remaining_uses || 0) - 1);
    if (remaining > 0) {
      db.prepare('UPDATE character_effects SET remaining_uses = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
        .run(remaining, timestamp, row.id, campaignId);
    } else {
      endCharacterEffectRecord(db, campaignId, row, {
        status: 'expired',
        resolution: 'Its final relevant roll was resolved.',
        provenance: 'rules',
        timestamp,
      });
    }
  }
}

export function createCharacterEffect(campaignId, input = {}) {
  const db = getDatabase();
  const actor = input.actorId
    ? db.prepare('SELECT id, name FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : db.prepare('SELECT id, name FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)')
      .get(campaignId, input.actor || input.actorName || '');
  if (!actor) throw new Error('Condition or effect actor not found.');
  const timestamp = now();
  createCharacterEffectRecord(db, campaignId, actor, input, { provenance: 'gm_tool', timestamp });
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function resolveCharacterEffect(campaignId, effectId, input = {}) {
  const db = getDatabase();
  const row = db.prepare('SELECT * FROM character_effects WHERE id = ? AND campaign_id = ?').get(effectId, campaignId);
  if (!row) throw new Error('Condition or effect not found.');
  if (row.duration_kind === 'derived') {
    throw new Error('Rules-managed conditions resolve when their underlying trigger no longer applies.');
  }
  if (row.status !== 'active') throw new Error('Condition or effect is already closed.');
  const resolution = compactString(input.resolution, 500);
  if (resolution.length < 3) throw new Error('Resolving a condition or effect requires a short explanation.');
  const timestamp = now();
  endCharacterEffectRecord(db, campaignId, row, {
    status: 'resolved',
    resolution,
    provenance: 'gm_tool',
    timestamp,
  });
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

const BEAST_EVENT_TYPES = [
  'beast_trigger_created',
  'beast_trigger_dismissed',
  'beast_trigger_activated',
  'beast_resistance_requested',
  'beast_resistance_resolved',
];

function beastTriggerHistory(db, campaignId) {
  const rows = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type IN (${BEAST_EVENT_TYPES.map(() => '?').join(', ')})
    ORDER BY created_at, rowid`).all(campaignId, ...BEAST_EVENT_TYPES);
  const triggers = new Map();
  for (const row of rows) {
    const payload = parseJsonObject(row.payload_json);
    const triggerId = payload.triggerId;
    if (!triggerId) continue;
    if (row.type === 'beast_trigger_created') {
      triggers.set(triggerId, {
        ...payload,
        id: triggerId,
        status: 'pending',
        createdAt: row.created_at,
        updatedAt: row.created_at,
      });
      continue;
    }
    const current = triggers.get(triggerId);
    if (!current) continue;
    const status = row.type === 'beast_trigger_dismissed'
      ? 'dismissed'
      : row.type === 'beast_trigger_activated'
        ? 'activated'
        : row.type === 'beast_resistance_requested'
          ? 'resistance_pending'
          : payload.resisted ? 'resisted' : 'activated';
    triggers.set(triggerId, {
      ...current,
      ...payload,
      id: triggerId,
      status,
      updatedAt: row.created_at,
    });
  }
  return [...triggers.values()].sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

const CONFLICT_EVENT_TYPES = [
  'conflict_started',
  'conflict_turn_advanced',
  'conflict_check_requested',
  'conflict_check_side_resolved',
  'conflict_check_resolved',
  'conflict_damage_applied',
  'conflict_damage_waived',
  'conflict_ended',
];

function conflictHistory(db, campaignId) {
  const rows = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type IN (${CONFLICT_EVENT_TYPES.map(() => '?').join(', ')})
    ORDER BY created_at, rowid`).all(campaignId, ...CONFLICT_EVENT_TYPES);
  const conflicts = new Map();
  for (const row of rows) {
    const payload = parseJsonObject(row.payload_json);
    const conflictId = payload.conflictId;
    if (!conflictId) continue;
    if (row.type === 'conflict_started') {
      conflicts.set(conflictId, {
        ...payload,
        id: conflictId,
        status: 'active',
        round: 1,
        activeIndex: 0,
        checks: [],
        createdAt: row.created_at,
        updatedAt: row.created_at,
      });
      continue;
    }
    const conflict = conflicts.get(conflictId);
    if (!conflict) continue;
    if (row.type === 'conflict_turn_advanced') {
      conflict.round = payload.round;
      conflict.activeIndex = payload.activeIndex;
      conflict.lastTurnNote = payload.note || '';
    } else if (row.type === 'conflict_check_requested') {
      conflict.checks.push({
        ...payload,
        id: payload.checkId,
        status: 'pending',
        results: {},
        damageSuggestions: [],
        createdAt: row.created_at,
        updatedAt: row.created_at,
      });
    } else if (row.type === 'conflict_check_side_resolved') {
      const check = conflict.checks.find(item => item.id === payload.checkId);
      if (check) {
        check.results[payload.side] = payload.result;
        check.updatedAt = row.created_at;
      }
    } else if (row.type === 'conflict_check_resolved') {
      const check = conflict.checks.find(item => item.id === payload.checkId);
      if (check) {
        Object.assign(check, payload, { status: 'resolved', updatedAt: row.created_at });
        check.damageSuggestions = (payload.damageSuggestions || []).map(suggestion => ({ ...suggestion, status: 'pending' }));
      }
    } else if (row.type === 'conflict_damage_applied' || row.type === 'conflict_damage_waived') {
      const check = conflict.checks.find(item => item.id === payload.checkId);
      const suggestion = check?.damageSuggestions?.find(item => item.id === payload.suggestionId);
      if (suggestion) Object.assign(suggestion, {
        status: row.type === 'conflict_damage_applied' ? 'applied' : 'waived',
        resolution: payload,
      });
    } else if (row.type === 'conflict_ended') {
      Object.assign(conflict, payload, { status: 'ended', endedAt: row.created_at });
    }
    conflict.updatedAt = row.created_at;
  }
  return [...conflicts.values()].sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

function activeConflict(db, campaignId) {
  return conflictHistory(db, campaignId).find(conflict => conflict.status === 'active') || null;
}

function mapSceneState(row) {
  return {
    location: row.location,
    summary: row.summary,
    zones: parseJsonArray(row.zones_json),
    routes: parseJsonArray(row.routes_json),
    participants: parseJsonArray(row.participants_json),
    recentBeats: parseJsonArray(row.recent_beats_json),
    visibleThreats: parseJsonArray(row.visible_threats_json),
    openQuestions: parseJsonArray(row.open_questions_json),
    gmNotes: parseJsonArray(row.gm_notes_json),
    updatedAt: row.updated_at,
  };
}

function factStatus(row, campaignTime, successor = null) {
  if (row.retired_at) return row.retirement_reason === 'superseded' || successor ? 'superseded' : 'retired';
  const campaignTimestamp = Date.parse(campaignTime || '');
  const successorEffectiveFrom = Date.parse(successor?.effective_from || '');
  if (
    successor
    && (!Number.isFinite(successorEffectiveFrom)
      || !Number.isFinite(campaignTimestamp)
      || successorEffectiveFrom <= campaignTimestamp)
  ) return 'superseded';
  const effectiveFrom = Date.parse(row.effective_from || '');
  const effectiveUntil = Date.parse(row.effective_until || '');
  const staleAt = Date.parse(row.stale_at || '');
  if (Number.isFinite(effectiveFrom) && Number.isFinite(campaignTimestamp) && effectiveFrom > campaignTimestamp) return 'scheduled';
  if (Number.isFinite(effectiveUntil) && Number.isFinite(campaignTimestamp) && effectiveUntil <= campaignTimestamp) return 'expired';
  if (
    (row.stale_reason && !row.stale_at)
    || (Number.isFinite(staleAt) && Number.isFinite(campaignTimestamp) && staleAt <= campaignTimestamp)
  ) return 'stale';
  return 'current';
}

function mapFact(row, campaignTime, successor = null) {
  return {
    id: row.id,
    subjectEntityId: row.subject_entity_id,
    subject: row.subject_name,
    predicate: row.predicate,
    content: row.content,
    visibility: row.visibility,
    provenance: row.provenance,
    source: row.source || null,
    status: factStatus(row, campaignTime, successor),
    supersedesFactId: row.supersedes_fact_id || null,
    supersededByFactId: successor?.id || null,
    effectiveFrom: row.effective_from || null,
    effectiveUntil: row.effective_until || null,
    staleAt: row.stale_at || null,
    staleReason: row.stale_reason || '',
    retirementReason: row.retirement_reason || '',
    createdAt: row.created_at,
    retiredAt: row.retired_at,
  };
}

function normalizeFactComparisonValue(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ');
}

function factViabilityInterval(fact) {
  const start = Date.parse(fact.effectiveFrom || '');
  const end = Date.parse(fact.effectiveUntil || '');
  return {
    start: Number.isFinite(start) ? start : Number.NEGATIVE_INFINITY,
    end: Number.isFinite(end) ? end : Number.POSITIVE_INFINITY,
  };
}

function factIntervalsOverlap(left, right) {
  const leftInterval = factViabilityInterval(left);
  const rightInterval = factViabilityInterval(right);
  return Math.max(leftInterval.start, rightInterval.start) < Math.min(leftInterval.end, rightInterval.end);
}

function isLikelySingleValuePredicate(predicate) {
  const normalized = normalizeFactComparisonValue(predicate).replace(/\s+/g, '_');
  return normalized.startsWith('current_')
    || new Set([
      'state',
      'status',
      'condition',
      'location',
      'position',
      'destination',
      'assignment',
      'identity',
      'owner',
      'leader',
      'appearance',
      'goal',
      'plan',
    ]).has(normalized);
}

function detectFactContradictions(factHistory) {
  const viableFacts = (factHistory || []).filter(fact => ['current', 'stale', 'scheduled'].includes(fact.status));
  const groups = new Map();
  for (const fact of viableFacts) {
    const subjectKey = fact.subjectEntityId || normalizeFactComparisonValue(fact.subject);
    const predicateKey = normalizeFactComparisonValue(fact.predicate);
    if (!subjectKey || !predicateKey) continue;
    const key = `${subjectKey}::${predicateKey}`;
    const entries = groups.get(key) || [];
    entries.push(fact);
    groups.set(key, entries);
  }

  const contradictions = [];
  for (const entries of groups.values()) {
    for (let leftIndex = 0; leftIndex < entries.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < entries.length; rightIndex += 1) {
        const left = entries[leftIndex];
        const right = entries[rightIndex];
        if (normalizeFactComparisonValue(left.content) === normalizeFactComparisonValue(right.content)) continue;
        if (!factIntervalsOverlap(left, right)) continue;
        const ids = [left.id, right.id].sort();
        const leftInterval = factViabilityInterval(left);
        const rightInterval = factViabilityInterval(right);
        const overlapStart = Math.max(leftInterval.start, rightInterval.start);
        const overlapEnd = Math.min(leftInterval.end, rightInterval.end);
        const likely = isLikelySingleValuePredicate(left.predicate);
        contradictions.push({
          id: ids.join('::'),
          subject: left.subject,
          predicate: left.predicate,
          severity: likely ? 'likely' : 'possible',
          reason: likely
            ? 'Different values overlap for a predicate that usually has one current value.'
            : 'Different values share the same subject, predicate, and effective window; confirm whether this predicate is intentionally multi-valued.',
          overlapFrom: Number.isFinite(overlapStart) ? new Date(overlapStart).toISOString() : null,
          overlapUntil: Number.isFinite(overlapEnd) ? new Date(overlapEnd).toISOString() : null,
          facts: [left, right].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
        });
      }
    }
  }
  return contradictions.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'likely' ? -1 : 1;
    return `${a.subject}:${a.predicate}`.localeCompare(`${b.subject}:${b.predicate}`);
  });
}

const ATTENTION_PRIORITY_RANK = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function attentionFingerprint(...values) {
  return createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 12);
}

function buildAttentionInbox(db, campaignId, {
  factHistory = [],
  factContradictions = [],
  planningItems = [],
  loreSources = [],
} = {}) {
  const acknowledged = new Set(db.prepare(`SELECT item_id FROM gm_attention_acknowledgements
    WHERE campaign_id = ?`).all(campaignId).map(row => row.item_id));
  const actions = db.prepare(`SELECT * FROM action_records
    WHERE campaign_id = ?
    ORDER BY created_at DESC
    LIMIT 30`).all(campaignId).map(mapActionRecord);
  const failedMessages = db.prepare(`SELECT messages.*, sessions.campaign_id
    FROM messages
    JOIN sessions ON sessions.id = messages.session_id
    WHERE sessions.campaign_id = ? AND messages.role = 'player' AND messages.status = 'failed'
    ORDER BY messages.created_at DESC
    LIMIT 20`).all(campaignId);
  const failureEvents = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type = 'turn_failed'
    ORDER BY created_at DESC
    LIMIT 20`).all(campaignId).map(mapEvent);
  const failureByMessageId = new Map(failureEvents
    .filter(event => event.payload?.playerMessageId)
    .map(event => [event.payload.playerMessageId, event]));
  const worldAdvanceEvents = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type = 'world_advanced'
    ORDER BY created_at DESC
    LIMIT 20`).all(campaignId).map(mapEvent);
  const pendingReviews = db.prepare(`SELECT * FROM turn_reviews
    WHERE campaign_id = ? AND status = 'pending'
    ORDER BY created_at DESC`).all(campaignId).map(mapTurnReview);
  const sceneRow = db.prepare('SELECT participants_json, updated_at FROM scene_states WHERE campaign_id = ?').get(campaignId);
  const sceneParticipants = parseJsonArray(sceneRow?.participants_json);

  const items = [];
  for (const contradiction of factContradictions) {
    items.push({
      id: `fact-conflict:${contradiction.id}`,
      type: 'fact_conflict',
      category: 'knowledge',
      priority: contradiction.severity === 'likely' ? 'high' : 'medium',
      title: `${contradiction.severity === 'likely' ? 'Likely' : 'Possible'} fact conflict: ${contradiction.subject}`,
      summary: `${contradiction.predicate} has ${contradiction.facts.length} different values with overlapping effective windows.`,
      explanation: contradiction.reason,
      createdAt: contradiction.facts[0]?.createdAt || null,
      group: 'knowledge',
      targetId: 'director-knowledge',
      relatedIds: contradiction.facts.map(fact => fact.id),
    });
  }
  for (const fact of factHistory.filter(entry => entry.status === 'stale')) {
    items.push({
      id: `stale-fact:${fact.id}:${attentionFingerprint(fact.staleAt, fact.staleReason)}`,
      type: 'stale_fact',
      category: 'knowledge',
      priority: 'medium',
      title: `Stale fact: ${fact.subject} · ${fact.predicate}`,
      summary: fact.content,
      explanation: fact.staleReason || 'This fact has passed its freshness window and needs confirmation or retirement.',
      createdAt: fact.staleAt || fact.createdAt,
      group: 'knowledge',
      targetId: 'director-knowledge',
      relatedIds: [fact.id],
    });
  }
  const aliasOwners = new Map();
  for (const participant of sceneParticipants) {
    for (const reference of participantAliasNames(participant)) {
      const normalized = normalizeActorName(reference);
      if (!normalized) continue;
      const entry = aliasOwners.get(normalized) || { alias: reference, owners: new Set() };
      entry.owners.add(participant.name);
      aliasOwners.set(normalized, entry);
    }
  }
  for (const [normalizedAlias, entry] of aliasOwners) {
    const owners = [...entry.owners];
    if (owners.length < 2) continue;
    items.push({
      id: `actor-alias:${normalizedAlias}`,
      type: 'actor_alias',
      category: 'continuity',
      priority: 'high',
      title: `Actor alias is ambiguous: ${entry.alias}`,
      summary: `${entry.alias} currently refers to ${owners.join(' and ')}.`,
      explanation: 'Choose one canonical actor for this alias or remove the alias from the unrelated participant before the Director uses it for continuity.',
      createdAt: sceneRow?.updated_at || null,
      group: 'characters',
      targetId: 'director-characters',
      relatedIds: owners,
    });
  }
  for (const source of loreSources) {
    const freshness = source.freshness || {};
    if (!['changed', 'missing', 'unavailable'].includes(freshness.status)) continue;
    items.push({
      id: `lore-drift:${source.id}:${attentionFingerprint(freshness.status, freshness.currentHash)}`,
      type: 'lore_drift',
      category: 'lore',
      priority: freshness.status === 'changed' || freshness.status === 'missing' ? 'high' : 'medium',
      title: freshness.status === 'changed'
        ? `Lore file changed: ${source.title}`
        : freshness.status === 'missing'
          ? `Lore file missing: ${source.title}`
          : `Lore file unavailable: ${source.title}`,
      summary: freshness.sourceFilePath || source.logicalPath,
      explanation: freshness.explanation,
      createdAt: source.updatedAt,
      group: 'audit',
      targetId: 'director-lore-sources',
      relatedIds: [source.id],
    });
  }
  for (const item of planningItems.filter(entry => (
    entry.requiredness === 'required'
    && ['planned', 'active', 'improvised'].includes(entry.status)
  ))) {
    items.push({
      id: `required-planning:${item.id}:${attentionFingerprint(item.status, item.updatedAt)}`,
      type: 'required_planning',
      category: 'planning',
      priority: item.status === 'active' ? 'high' : 'medium',
      title: `Required prep remains ${item.status}: ${item.title}`,
      summary: item.summary || item.details || 'This required planning item has not been used, resolved, skipped, or archived.',
      explanation: 'Required prep is important context, but it should still enter play through a plausible route rather than being forced.',
      createdAt: item.updatedAt || item.createdAt,
      group: 'planning',
      targetId: 'director-planning',
      relatedIds: [item.id],
    });
  }
  for (const review of pendingReviews) {
    items.push({
      id: `pending-turn-review:${review.id}`,
      type: 'pending_turn_review',
      category: 'review',
      priority: 'critical',
      title: 'A high-risk turn is awaiting a GM decision',
      summary: review.playerMessage,
      explanation: `${review.risks.length} consequential risk${review.risks.length === 1 ? '' : 's'} must be approved or rejected before play continues.`,
      createdAt: review.createdAt,
      group: 'audit',
      targetId: 'director-audit',
      relatedIds: [review.id, review.playerMessageId],
      acknowledgeable: false,
    });
  }
  for (const action of actions) {
    if (action.rejectedUpdates.length && action.status !== 'rejected_by_gm') {
      const reasons = action.rejectedUpdates
        .map(update => update.reason)
        .filter(Boolean)
        .slice(0, 3);
      items.push({
        id: `rejected-updates:${action.id}`,
        type: 'rejected_updates',
        category: 'validation',
        priority: 'high',
        title: `${action.rejectedUpdates.length} generated update${action.rejectedUpdates.length === 1 ? '' : 's'} rejected`,
        summary: action.inputText,
        explanation: reasons.join(' ') || 'Generated world updates failed validation and were not committed.',
        createdAt: action.completedAt || action.createdAt,
        group: 'audit',
        targetId: 'director-audit',
        relatedIds: [action.id],
      });
    }
    const repairCalls = (action.telemetry?.calls || []).filter(call => /repair/i.test(call.purpose || ''));
    const narrationStatus = action.telemetry?.narrationValidation?.status;
    if (repairCalls.length || ['repaired', 'blocked'].includes(narrationStatus)) {
      const blocked = narrationStatus === 'blocked';
      const repeated = repairCalls.length > 1;
      items.push({
        id: `turn-repair:${action.id}`,
        type: blocked ? 'blocked_turn' : 'repaired_turn',
        category: 'generation',
        priority: blocked || repeated ? 'high' : 'medium',
        title: blocked
          ? 'Unsafe generated narration was withheld'
          : `Turn required ${repairCalls.length || 1} repair attempt${(repairCalls.length || 1) === 1 ? '' : 's'}`,
        summary: action.inputText,
        explanation: blocked
          ? 'The narration guard replaced the generated continuation with a safe fallback and committed no unsafe updates.'
          : 'The final response was repaired before it was shown. Repeated repairs may indicate a prompt, model, or continuity problem worth reviewing.',
        createdAt: action.completedAt || action.createdAt,
        group: 'audit',
        targetId: 'director-audit',
        relatedIds: [action.id],
      });
    }
  }
  for (const event of worldAdvanceEvents) {
    const rejectedUpdates = event.payload?.rejectedUpdates || [];
    if (!rejectedUpdates.length) continue;
    items.push({
      id: `world-rejections:${event.id}`,
      type: 'rejected_updates',
      category: 'validation',
      priority: 'high',
      title: `${rejectedUpdates.length} world-advancement update${rejectedUpdates.length === 1 ? '' : 's'} rejected`,
      summary: event.summary,
      explanation: rejectedUpdates.map(update => update.reason).filter(Boolean).slice(0, 3).join(' ')
        || 'Generated world updates failed validation and were not committed.',
      createdAt: event.createdAt,
      group: 'audit',
      targetId: 'director-audit',
      relatedIds: [event.id],
    });
  }
  for (const message of failedMessages) {
    const failure = failureByMessageId.get(message.id);
    items.push({
      id: `turn-failure:${message.id}`,
      type: 'turn_failure',
      category: 'provider',
      priority: 'high',
      title: `${message.provider || 'Storyteller'} turn failed`,
      summary: message.content,
      explanation: failure?.payload?.error || 'The player action did not produce a committed Storyteller turn. Retry it when the provider is available.',
      createdAt: failure?.createdAt || message.created_at,
      group: 'audit',
      targetId: 'director-audit',
      relatedIds: [message.id, ...(failure ? [failure.id] : [])],
    });
  }

  const unresolvedItems = items
    .filter(item => !acknowledged.has(item.id))
    .map(item => ({ ...item, acknowledgeable: item.acknowledgeable !== false }))
    .sort((left, right) => (
      (ATTENTION_PRIORITY_RANK[left.priority] ?? 9) - (ATTENTION_PRIORITY_RANK[right.priority] ?? 9)
      || String(right.createdAt || '').localeCompare(String(left.createdAt || ''))
      || left.id.localeCompare(right.id)
    ));
  const byPriority = { critical: 0, high: 0, medium: 0, low: 0 };
  const byCategory = {};
  for (const item of unresolvedItems) {
    byPriority[item.priority] = (byPriority[item.priority] || 0) + 1;
    byCategory[item.category] = (byCategory[item.category] || 0) + 1;
  }
  return {
    items: unresolvedItems,
    summary: {
      total: unresolvedItems.length,
      byPriority,
      byCategory,
      acknowledged: acknowledged.size,
    },
  };
}

function getWorldState(db, campaignId, loreSources = []) {
  const starter = campaignStarter(db, campaignId);
  ensureWorldSeed(db, campaignId, starter);
  ensureStarterCharacterSheet(db, campaignId, starter);
  ensureWorldTimeShape(db, campaignId);
  ensureAgendaSeed(db, campaignId, starter);
  ensureSceneState(db, campaignId);
  ensureAgendaThresholdDefaults(db, campaignId);
  ensureRelationshipMemorySeed(db, campaignId, starter);
  const world = db.prepare('SELECT * FROM campaign_worlds WHERE campaign_id = ?').get(campaignId);
  const activeSessionId = getActiveSessionId(db, campaignId);
  const sceneState = db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').get(campaignId);
  const entities = db.prepare('SELECT * FROM entities WHERE campaign_id = ? ORDER BY type, name').all(campaignId);
  const conditionActors = entities.filter(entity => ['player-character', 'npc', 'scene-actor'].includes(entity.type));
  for (const actor of conditionActors) syncDerivedCharacterEffects(db, campaignId, actor.id);
  expireTimedCharacterEffects(db, campaignId);
  const characterEffects = db.prepare(`SELECT ce.*, e.name AS actor_name
    FROM character_effects ce
    JOIN entities e ON e.id = ce.entity_id
    WHERE ce.campaign_id = ?
    ORDER BY ce.status = 'active' DESC, ce.updated_at DESC`).all(campaignId).map(mapCharacterEffect);
  const beastTriggers = beastTriggerHistory(db, campaignId);
  const conflicts = conflictHistory(db, campaignId);
  const activeEffectsByEntity = new Map();
  for (const effect of characterEffects.filter(effect => effect.status === 'active')) {
    const current = activeEffectsByEntity.get(effect.actorId) || [];
    current.push(effect);
    activeEffectsByEntity.set(effect.actorId, current);
  }
  const relationships = db.prepare(`SELECT r.*, source.name AS from_name, target.name AS to_name
    FROM relationships r JOIN entities source ON source.id = r.from_entity_id
    JOIN entities target ON target.id = r.to_entity_id WHERE r.campaign_id = ? ORDER BY r.created_at`).all(campaignId);
  const relationshipMemories = db.prepare(`SELECT rm.*, source.name AS source_name, target.name AS target_name
    FROM relationship_memories rm
    JOIN entities source ON source.id = rm.source_entity_id
    JOIN entities target ON target.id = rm.target_entity_id
    WHERE rm.campaign_id = ?
    ORDER BY rm.visibility, source.name, target.name`).all(campaignId);
  const planningItems = db.prepare(`SELECT * FROM chronicle_planning_items
    WHERE campaign_id = ?
    ORDER BY status = 'active' DESC, status = 'planned' DESC, kind, title`).all(campaignId);
  const campaignNotes = db.prepare(`SELECT * FROM campaign_notes
    WHERE campaign_id = ?
    ORDER BY pinned DESC, status = 'active' DESC, updated_at DESC`).all(campaignId);
  const progressionRecords = db.prepare(`SELECT pr.*, e.name AS actor_name
    FROM character_progression_records pr
    JOIN entities e ON e.id = pr.entity_id
    WHERE pr.campaign_id = ?
    ORDER BY pr.created_at DESC
    LIMIT 60`).all(campaignId);
  const factRows = db.prepare(`SELECT f.*, e.name AS subject_name FROM facts f
    LEFT JOIN entities e ON e.id = f.subject_entity_id
    WHERE f.campaign_id = ? ORDER BY f.created_at`).all(campaignId);
  const knowledge = db.prepare(`SELECT ek.*, holder.name AS entity_name, subject.name AS subject_name, f.predicate, f.content, f.visibility AS fact_visibility
    FROM entity_knowledge ek
    JOIN entities holder ON holder.id = ek.entity_id
    JOIN facts f ON f.id = ek.fact_id
    LEFT JOIN entities subject ON subject.id = f.subject_entity_id
    WHERE ek.campaign_id = ?
    ORDER BY ek.visibility, holder.name, f.created_at`).all(campaignId);
  const clocks = db.prepare('SELECT * FROM clocks WHERE campaign_id = ? ORDER BY visibility, name').all(campaignId);
  const events = db.prepare('SELECT * FROM events WHERE campaign_id = ? ORDER BY created_at DESC, occurred_at DESC LIMIT 20').all(campaignId);
  const recentRolls = db.prepare(`SELECT rr.*, e.name AS actor_name
    FROM roll_records rr
    LEFT JOIN entities e ON e.id = rr.actor_entity_id
    WHERE rr.campaign_id = ?
    ORDER BY rr.created_at DESC
    LIMIT 10`).all(campaignId).map(mapRollRecord);
  const recentMechanicalEvents = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type IN (
      'roll_resolved',
      'rouse_check_resolved',
      'npc_roll_resolved',
      'sheet_activation_noted',
      'manual_roll_consumed',
      'superficial_health_mended',
      'aggravated_health_mended',
      'willpower_recovered',
      'character_state_updated',
      'moral_consequence_recorded',
      'feeding_resolved'
      ,'character_effect_added'
      ,'character_effect_resolved'
      ,'character_effect_expired'
      ,'character_damage_applied'
      ,'beast_trigger_created'
      ,'beast_trigger_dismissed'
      ,'beast_trigger_activated'
      ,'beast_resistance_requested'
      ,'beast_resistance_resolved'
      ,'conflict_started'
      ,'conflict_turn_advanced'
      ,'conflict_check_resolved'
      ,'conflict_damage_applied'
      ,'conflict_damage_waived'
      ,'conflict_ended'
    )
    ORDER BY created_at DESC
    LIMIT 12`).all(campaignId).map(mapEvent);
  const latestWorldAdvance = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ? AND type = 'world_advanced'
    ORDER BY created_at DESC LIMIT 1`).get(campaignId);
  const agendas = db.prepare("SELECT * FROM agendas WHERE campaign_id = ? ORDER BY status = 'active' DESC, visibility, pressure DESC, name").all(campaignId);
  const playerState = db.prepare(`SELECT cs.* FROM character_states cs
    JOIN entities e ON e.id = cs.entity_id WHERE cs.campaign_id = ? AND e.type = 'player-character' LIMIT 1`).get(campaignId);
  const actorStates = db.prepare(`SELECT e.*, cs.hunger, cs.superficial_health, cs.aggravated_health, cs.superficial_willpower, cs.aggravated_willpower, cs.updated_at AS state_updated_at
    FROM entities e
    LEFT JOIN character_states cs ON cs.entity_id = e.id AND cs.campaign_id = e.campaign_id
    WHERE e.campaign_id = ? AND e.type IN ('player-character', 'npc', 'scene-actor')
    ORDER BY e.type = 'player-character' DESC, e.type, e.name`).all(campaignId);
  const traitRows = db.prepare(`SELECT ct.*, e.name AS actor_name FROM character_traits ct
    JOIN entities e ON e.id = ct.entity_id
    WHERE ct.campaign_id = ?
    ORDER BY e.name, ct.category, ct.name`).all(campaignId);
  const traitsByEntity = new Map();
  for (const row of traitRows) {
    const existing = traitsByEntity.get(row.entity_id) || [];
    existing.push({
      category: row.category,
      name: row.name,
      value: row.value,
      source: row.source,
      updatedAt: row.updated_at,
    });
    traitsByEntity.set(row.entity_id, existing);
  }
  const supersededBy = new Map(factRows
    .filter(row => row.supersedes_fact_id)
    .map(row => [row.supersedes_fact_id, row]));
  const factHistory = factRows
    .map(row => mapFact(row, world?.current_time, supersededBy.get(row.id) || null))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const facts = factHistory.filter(fact => ['current', 'stale'].includes(fact.status));
  const factContradictions = detectFactContradictions(factHistory);
  const mappedPlanningItems = planningItems.map(mapPlanningItem);
  const attentionInbox = buildAttentionInbox(db, campaignId, {
    factHistory,
    factContradictions,
    planningItems: mappedPlanningItems,
    loreSources,
  });
  const currentFactIds = new Set(facts.map(fact => fact.id));
  const knowledgeHistory = knowledge.map(row => ({
    id: row.id,
    entity: row.entity_name,
    factId: row.fact_id,
    subject: row.subject_name,
    predicate: row.predicate,
    content: row.content,
    confidence: row.confidence,
    visibility: row.visibility,
    factVisibility: row.fact_visibility,
    createdAt: row.created_at,
  }));
  const pendingRoll = db.prepare(`SELECT rr.*, e.name AS actor_name FROM roll_requests rr
    JOIN entities e ON e.id = rr.actor_entity_id WHERE rr.campaign_id = ? AND rr.status = 'pending'
    ORDER BY rr.created_at DESC LIMIT 1`).get(campaignId);
  return {
    currentTime: world.current_time,
    entities: entities.map(row => ({ id: row.id, type: row.type, name: row.name, status: row.status, metadata: JSON.parse(row.metadata_json) })),
    actors: actorStates.map(row => {
      const resources = row.hunger === null || row.hunger === undefined ? null : {
        hunger: row.hunger,
        superficialHealth: row.superficial_health,
        aggravatedHealth: row.aggravated_health,
        superficialWillpower: row.superficial_willpower,
        aggravatedWillpower: row.aggravated_willpower,
        updatedAt: row.state_updated_at,
      };
      return {
        id: row.id,
        type: row.type,
        name: row.name,
        status: row.status,
        metadata: JSON.parse(row.metadata_json || '{}'),
        resources,
        recovery: resources ? getCharacterRecoveryState(db, campaignId, row.id, {
          currentTime: world.current_time,
          sessionId: activeSessionId,
        }) : { nightKey: campaignNightKey(world.current_time), sessionId: activeSessionId, options: [] },
        traits: traitsByEntity.get(row.id) || [],
        activeEffects: activeEffectsByEntity.get(row.id) || [],
        sheetSummary: summarizeCharacterSheet(JSON.parse(row.metadata_json || '{}'), traitsByEntity.get(row.id) || []),
      };
    }),
    relationships: relationships.map(row => ({ from: row.from_name, to: row.to_name, kind: row.kind, value: row.value, visibility: row.visibility })),
    relationshipMemories: relationshipMemories.map(row => ({
      id: row.id,
      source: row.source_name,
      target: row.target_name,
      currentFeeling: row.current_feeling,
      reason: row.reason,
      scores: parseJsonObject(row.scores_json),
      debts: parseJsonArray(row.debts_json),
      promises: parseJsonArray(row.promises_json),
      leverage: parseJsonArray(row.leverage_json),
      boundaries: parseJsonArray(row.boundaries_json),
      sharedHistory: parseJsonArray(row.shared_history_json),
      notes: row.notes,
      visibility: row.visibility,
      provenance: row.provenance,
      updatedAt: row.updated_at,
    })),
    planningItems: mappedPlanningItems,
    campaignNotes: campaignNotes.map(mapCampaignNote),
    progressionRecords: progressionRecords.map(mapProgressionRecord),
    characterEffects,
    activeEffects: characterEffects.filter(effect => effect.status === 'active'),
    effectDefinitions: characterEffectDefinitions(db, campaignId),
    beastTriggers,
    pendingBeastTriggers: beastTriggers.filter(trigger => ['pending', 'resistance_pending'].includes(trigger.status)),
    conflicts,
    activeConflict: conflicts.find(conflict => conflict.status === 'active') || null,
    facts,
    factHistory,
    factContradictions,
    attentionItems: attentionInbox.items,
    attentionSummary: attentionInbox.summary,
    knowledge: knowledgeHistory.filter(item => currentFactIds.has(item.factId)),
    knowledgeHistory,
    clocks: clocks.map(row => ({ id: row.id, name: row.name, currentValue: row.current_value, targetValue: row.target_value, visibility: row.visibility, description: row.description })),
    agendas: agendas.map(row => {
      const pressureBand = agendaPressureBand(row.pressure);
      const consequences = parseJsonObject(row.consequence_json);
      return {
        id: row.id,
        name: row.name,
        goal: row.goal,
        currentStep: row.current_step,
        pressure: row.pressure,
        pressureBand,
        consequences,
        currentConsequence: currentAgendaConsequence(consequences, pressureBand),
        status: row.status,
        visibility: row.visibility,
      };
    }),
    events: events.map(mapEvent),
    recentMechanicalOutcomes: [
      ...recentRolls.map(roll => ({
        id: `roll:${roll.id}`,
        kind: roll.poolDescription === 'Rouse check' ? 'rouse_check' : 'roll',
        actor: roll.actor || 'Actor',
        label: roll.label,
        poolDescription: roll.poolDescription,
        result: roll.result,
        ownership: roll.ownership,
        createdAt: roll.createdAt,
        instruction: 'Already resolved. Do not request this same roll again; continue from its recorded result.',
      })),
      ...recentMechanicalEvents.map(event => ({
        id: `event:${event.id}`,
        kind: event.type,
        summary: event.summary,
        payload: event.payload,
        provenance: event.provenance,
        createdAt: event.createdAt,
        instruction: 'Already committed to campaign state. Do not duplicate this same mechanical update.',
      })),
    ].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 12),
    latestWorldAdvance: latestWorldAdvance ? {
      id: latestWorldAdvance.id,
      occurredAt: latestWorldAdvance.occurred_at,
      summary: latestWorldAdvance.summary,
      provenance: latestWorldAdvance.provenance,
      createdAt: latestWorldAdvance.created_at,
      payload: parseJsonObject(latestWorldAdvance.payload_json),
    } : null,
    consequenceTrail: buildConsequenceTrail(db, campaignId),
    sceneState: mapSceneState(sceneState),
    playerState: playerState ? { hunger: playerState.hunger, superficialHealth: playerState.superficial_health, aggravatedHealth: playerState.aggravated_health, superficialWillpower: playerState.superficial_willpower, aggravatedWillpower: playerState.aggravated_willpower } : null,
    pendingRoll: pendingRoll ? {
      id: pendingRoll.id,
      requestKind: pendingRoll.request_kind || 'roll',
      label: pendingRoll.label,
      poolDescription: pendingRoll.pool_description,
      totalDice: pendingRoll.normal_dice + pendingRoll.hunger_dice,
      normalDice: pendingRoll.normal_dice,
      hungerDice: pendingRoll.hunger_dice,
      difficulty: pendingRoll.difficulty,
      actor: pendingRoll.actor_name,
      baseDice: pendingRoll.base_dice ?? null,
      effectSnapshot: parseJsonArray(pendingRoll.effect_snapshot_json),
      setupNarration: pendingRoll.setup_narration,
      activation: parseJsonObject(pendingRoll.activation_json),
    } : null,
  };
}

function primaryPlayerName(db, campaignId) {
  return db.prepare("SELECT name FROM entities WHERE campaign_id = ? AND type = 'player-character' ORDER BY name LIMIT 1")
    .get(campaignId)?.name || '';
}

function findEntityId(db, campaignId, name) {
  if (typeof name !== 'string' || !name.trim()) return null;
  return db.prepare(`SELECT id FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)`)
    .get(campaignId, name.trim())?.id || null;
}

function getCharacterHunger(db, campaignId, entityId) {
  return db.prepare('SELECT hunger FROM character_states WHERE campaign_id = ? AND entity_id = ?')
    .get(campaignId, entityId)?.hunger ?? 0;
}

function getCampaignGameSystem(db, campaignId) {
  const campaign = db.prepare('SELECT game_package_id FROM campaigns WHERE id = ?').get(campaignId);
  return getGameSystem(campaign?.game_package_id);
}

function getCharacterResourceState(db, campaignId, entityId) {
  const row = db.prepare('SELECT * FROM character_states WHERE campaign_id = ? AND entity_id = ?').get(campaignId, entityId);
  const entity = db.prepare('SELECT type FROM entities WHERE id = ? AND campaign_id = ?').get(entityId, campaignId);
  return getCampaignGameSystem(db, campaignId).resources.stateFromRow(row, entity?.type);
}

function getCharacterResourceLimits(db, campaignId, entityId) {
  const entity = db.prepare('SELECT metadata_json FROM entities WHERE id = ? AND campaign_id = ?').get(entityId, campaignId);
  const metadata = parseJsonObject(entity?.metadata_json);
  const traits = db.prepare('SELECT name, value, category FROM character_traits WHERE campaign_id = ? AND entity_id = ?')
    .all(campaignId, entityId);
  return getCampaignGameSystem(db, campaignId).resources.limitsFromMetadata(metadata, traits);
}

function campaignNightKey(value) {
  const text = compactString(value, 80);
  const date = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return date || text || 'unknown-night';
}

function getActiveSessionId(db, campaignId) {
  return db.prepare(`SELECT id FROM sessions
    WHERE campaign_id = ? AND status = 'active'
    ORDER BY sequence_number DESC LIMIT 1`).get(campaignId)?.id || null;
}

function getCharacterRecoveryState(db, campaignId, entityId, { currentTime = '', sessionId = null } = {}) {
  const entity = db.prepare('SELECT metadata_json FROM entities WHERE id = ? AND campaign_id = ?').get(entityId, campaignId);
  const metadata = parseJsonObject(entity?.metadata_json);
  const traits = db.prepare('SELECT name, value, category FROM character_traits WHERE campaign_id = ? AND entity_id = ?')
    .all(campaignId, entityId);
  const resources = getCharacterResourceState(db, campaignId, entityId);
  const limits = getCharacterResourceLimits(db, campaignId, entityId);
  const nightKey = campaignNightKey(currentTime);
  const usageEvents = db.prepare(`SELECT payload_json FROM events
    WHERE campaign_id = ? AND type IN ('willpower_recovered', 'aggravated_health_mended')
    ORDER BY created_at DESC`).all(campaignId).map(row => parseJsonObject(row.payload_json));
  const options = getCampaignGameSystem(db, campaignId).recovery.options({
    resources,
    limits,
    traits,
    metadata,
  }).map(option => {
    const scopeKey = option.limit === 'night' ? nightKey : option.limit === 'session' ? sessionId : 'action';
    const used = option.limit !== 'action' && Boolean(scopeKey) && usageEvents.some(payload => (
      payload.actorEntityId === entityId
      && payload.kind === option.kind
      && (option.limit === 'night'
        ? payload.nightKey === scopeKey
        : payload.sessionId === scopeKey)
    ));
    const unavailableReason = used
      ? option.limit === 'night' ? 'Already used this night.' : 'Already used this session.'
      : option.amount <= 0 ? `No ${option.resource.replace(/([A-Z])/g, ' $1').toLowerCase()} damage to recover.`
        : !scopeKey ? 'No active recovery window.' : '';
    return {
      ...option,
      used,
      available: !used && option.amount > 0 && Boolean(scopeKey),
      unavailableReason,
    };
  });
  return { nightKey, sessionId, options };
}

function clampCharacterResources(db, campaignId, entityId, resources) {
  const limits = getCharacterResourceLimits(db, campaignId, entityId);
  return getCampaignGameSystem(db, campaignId).resources.clampCharacterResources(resources, limits);
}

function clampResource(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function deriveRollDiceFromHunger(db, campaignId, totalDice, hunger) {
  return getCampaignGameSystem(db, campaignId).dice.deriveHungerDice(totalDice, hunger);
}

function getCharacterTraitMap(db, campaignId, entityId) {
  const rows = db.prepare(`SELECT name, value FROM character_traits WHERE campaign_id = ? AND entity_id = ?`)
    .all(campaignId, entityId);
  return new Map(rows.map(row => [normalizeTraitName(row.name), { name: row.name, value: row.value }]));
}

function resolveSheetPool(db, campaignId, entityId, poolDescription) {
  if (!entityId || typeof poolDescription !== 'string') return null;
  const match = /^\s*([^+()]+?)\s*\+\s*([^+()]+?)\s*$/.exec(poolDescription.trim());
  if (!match) return null;
  const traits = getCharacterTraitMap(db, campaignId, entityId);
  const left = traits.get(normalizeTraitName(match[1]));
  const right = traits.get(normalizeTraitName(match[2]));
  if (!left || !right) return null;
  return {
    totalDice: left.value + right.value,
    breakdown: `${left.name} ${left.value} + ${right.name} ${right.value}`,
  };
}

function resolveTraitForRoll(db, campaignId, entityId, traitName) {
  const traits = getCharacterTraitMap(db, campaignId, entityId);
  return traits.get(normalizeTraitName(traitName));
}

function resolveRollBuilderInput(db, campaignId, input = {}) {
  const actorRef = input.actorId
    ? db.prepare('SELECT id, name, type FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : null;
  const actorEntity = actorRef || db.prepare('SELECT id, name, type FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)')
    .get(campaignId, input.actor || input.actorName || primaryPlayerName(db, campaignId));
  if (!actorEntity) throw new Error('Roll builder requires a known actor.');

  const attributeName = compactString(input.attribute, 80);
  const skillName = compactString(input.skill, 80);
  const attribute = resolveTraitForRoll(db, campaignId, actorEntity.id, attributeName);
  const skill = resolveTraitForRoll(db, campaignId, actorEntity.id, skillName);
  if (!attribute || !skill) throw new Error('Roll builder requires an imported Attribute and Skill for the selected actor.');

  const specialtyApplies = Boolean(input.specialtyApplies);
  const modifier = Number(input.modifier ?? 0);
  const difficulty = input.difficulty === null || input.difficulty === undefined || input.difficulty === ''
    ? null
    : Number(input.difficulty);
  if (!Number.isInteger(modifier) || modifier < -10 || modifier > 10) throw new Error('Roll modifier must be a whole number from -10 to 10.');
  if (difficulty !== null && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10)) throw new Error('Roll difficulty must be blank or a whole number from 1 to 10.');

  const specialtyBonus = specialtyApplies ? 1 : 0;
  const rawTotal = attribute.value + skill.value + specialtyBonus + modifier;
  const baseDice = clampResource(rawTotal, 1, 20);
  const poolName = `${attribute.name} + ${skill.name}`;
  const effectEvaluation = applyCharacterEffectsToPool(db, campaignId, actorEntity.id, poolName, baseDice);
  const totalDice = effectEvaluation.totalDice;
  const hunger = getCharacterHunger(db, campaignId, actorEntity.id);
  const derived = deriveRollDiceFromHunger(db, campaignId, totalDice, hunger);
  const specialtyName = compactString(input.specialtyName, 80);
  const label = compactString(input.label, 120) || `${attribute.name} + ${skill.name}`;
  const poolDescription = [
    `${attribute.name} + ${skill.name}`,
    `(${attribute.name} ${attribute.value} + ${skill.name} ${skill.value}`,
    specialtyBonus ? `+ Specialty 1` : '',
    modifier ? `${modifier > 0 ? '+' : ''} Modifier ${modifier}` : '',
    effectEvaluation.totalModifier ? effectModifierDescription(effectEvaluation) : '',
    `= ${totalDice})`,
  ].filter(Boolean).join(' ').replace(/\s+\)/, ')');
  return {
    actorEntityId: actorEntity.id,
    actor: actorEntity.name,
    actorType: actorEntity.type,
    label,
    poolDescription: specialtyName && specialtyApplies ? `${poolDescription} [${specialtyName}]` : poolDescription,
    totalDice,
    normalDice: derived.normalDice,
    hungerDice: derived.hungerDice,
    difficulty,
    breakdown: {
      attribute: { name: attribute.name, value: attribute.value },
      skill: { name: skill.name, value: skill.value },
      specialtyApplies,
      specialtyName,
      specialtyBonus,
      modifier,
      rawTotal,
      baseDice,
      totalDice,
      hunger,
      poolDomain: effectEvaluation.domain,
      appliedModifiers: effectEvaluation.appliedModifiers,
    },
    baseDice,
    effectSnapshot: effectEvaluation.effectSnapshot,
  };
}

function rollServerDice(count) {
  return Array.from({ length: Math.max(0, count) }, () => Math.floor(Math.random() * 10) + 1);
}

function sheetActivationFromMetadata(db, campaignId, actor, name, kind = '') {
  const metadata = parseJsonObject(actor?.metadata_json);
  return getCampaignGameSystem(db, campaignId).sheet.findActivationInMetadata({ ...actor, metadata }, name, kind);
}

function activationRouseSetup(db, campaignId, activation) {
  return getCampaignGameSystem(db, campaignId).sheet.activationRouseNarration(activation);
}

function activationRollRequest(db, campaignId, activation) {
  if (!activation?.dicePool) return null;
  const actorEntityId = findEntityId(db, campaignId, activation.actor);
  const sheetPool = actorEntityId ? resolveSheetPool(db, campaignId, actorEntityId, activation.dicePool) : null;
  const baseDice = sheetPool?.totalDice || 1;
  const effectEvaluation = actorEntityId
    ? applyCharacterEffectsToPool(db, campaignId, actorEntityId, activation.dicePool, baseDice)
    : { totalDice: baseDice, totalModifier: 0, appliedModifiers: [], effectSnapshot: [] };
  const totalDice = effectEvaluation.totalDice;
  const hunger = actorEntityId ? getCharacterHunger(db, campaignId, actorEntityId) : 0;
  const derived = deriveRollDiceFromHunger(db, campaignId, totalDice, hunger);
  return {
    actorEntityId,
    actor: activation.actor,
    label: activation.name,
    poolDescription: (sheetPool
      ? `${activation.dicePool} (${sheetPool.breakdown}${effectModifierDescription(effectEvaluation)})`
      : activation.dicePool).slice(0, 240),
    baseDice,
    effectSnapshot: effectEvaluation.effectSnapshot,
    normalDice: derived.normalDice,
    hungerDice: derived.hungerDice,
    difficulty: null,
  };
}

function normalizeConfidence(value) {
  return ['suspected', 'known', 'uncertain', 'false'].includes(value) ? value : 'known';
}

function normalizeKnownBy(value) {
  if (Array.isArray(value)) {
    return value.map(item => typeof item === 'string' ? item : item?.name).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/\r?\n|,/).map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function normalizeRelationshipScores(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const normalized = {};
  for (const key of ['trust', 'fear', 'affection', 'resentment', 'suspicion', 'loyalty', 'attraction', 'respect', 'concern', 'curiosity', 'caution']) {
    const score = Number(raw[key]);
    if (Number.isInteger(score)) normalized[key] = Math.max(-5, Math.min(5, score));
  }
  return normalized;
}

function normalizedStringSet(values) {
  return new Set(compactStringList(values, 24, 240).map(value => value.toLowerCase().replace(/\s+/g, ' ').trim()));
}

function allRelationshipItemsAlreadyKnown(incoming = [], existing = []) {
  const known = normalizedStringSet(existing);
  return compactStringList(incoming, 24, 240).every(item => known.has(item.toLowerCase().replace(/\s+/g, ' ').trim()));
}

function normalizeRelationshipMemoryProposal(db, campaignId, proposal, { visibility }) {
  const sourceName = compactString(proposal?.source, 120);
  const targetName = compactString(proposal?.target, 120);
  const sourceId = findEntityId(db, campaignId, sourceName);
  const targetId = findEntityId(db, campaignId, targetName);
  const currentFeeling = compactString(proposal?.currentFeeling, 220);
  const reason = compactString(proposal?.reason, 500);
  if (!sourceId || !targetId || sourceId === targetId || !currentFeeling || reason.length < 8) {
    return { rejected: { type: 'relationship_memory', reason: 'Relationship memory requires valid source, target, currentFeeling, and reason.' } };
  }
  const scores = normalizeRelationshipScores(proposal?.scores);
  const debts = compactStringList(proposal?.debts, 12, 220);
  const promises = compactStringList(proposal?.promises, 12, 220);
  const leverage = compactStringList(proposal?.leverage, 12, 220);
  const boundaries = compactStringList(proposal?.boundaries, 12, 220);
  const sharedHistory = compactStringList(proposal?.sharedHistory, 16, 240);
  const notes = compactString(proposal?.notes, 800);
  const existing = db.prepare(`SELECT * FROM relationship_memories
    WHERE campaign_id = ? AND source_entity_id = ? AND target_entity_id = ?`).get(campaignId, sourceId, targetId);
  if (existing) {
    const existingScores = parseJsonObject(existing.scores_json);
    const unchangedScores = JSON.stringify(scores) === JSON.stringify(existingScores);
    const unchangedFeeling = normalizeActorName(currentFeeling) === normalizeActorName(existing.current_feeling);
    const noNewLists =
      allRelationshipItemsAlreadyKnown(debts, parseJsonArray(existing.debts_json)) &&
      allRelationshipItemsAlreadyKnown(promises, parseJsonArray(existing.promises_json)) &&
      allRelationshipItemsAlreadyKnown(leverage, parseJsonArray(existing.leverage_json)) &&
      allRelationshipItemsAlreadyKnown(boundaries, parseJsonArray(existing.boundaries_json)) &&
      allRelationshipItemsAlreadyKnown(sharedHistory, parseJsonArray(existing.shared_history_json));
    const unchangedNotes = !notes || normalizeActorName(notes) === normalizeActorName(existing.notes);
    if (unchangedFeeling && unchangedScores && noNewLists && unchangedNotes) {
      return { rejected: { type: 'relationship_memory', reason: 'Relationship memory is unchanged; skip redundant update.' } };
    }
  }
  return {
    accepted: {
      type: 'relationship_memory',
      sourceEntityId: sourceId,
      targetEntityId: targetId,
      source: sourceName,
      target: targetName,
      currentFeeling,
      reason,
      scores,
      debts,
      promises,
      leverage,
      boundaries,
      sharedHistory,
      notes,
      visibility,
    },
  };
}

function normalizePlanningItemStatusUpdate(db, campaignId, proposal = {}) {
  const id = compactString(proposal.id ?? proposal.planningItemId, 80);
  const status = normalizeEnum(proposal.status, PLANNING_ITEM_STATUSES, '');
  const reason = compactString(proposal.reason, 500);
  if (!id || !status || !reason || !['active', 'used', 'skipped', 'improvised', 'resolved', 'archived'].includes(status)) {
    return { rejected: { type: 'planning_item_status', reason: 'Planning item status update requires a valid id, status, and reason.' } };
  }
  const existing = db.prepare('SELECT id, title, status FROM chronicle_planning_items WHERE id = ? AND campaign_id = ?').get(id, campaignId);
  if (!existing) {
    return { rejected: { type: 'planning_item_status', reason: 'Planning item status update references an unknown planning item.' } };
  }
  if (existing.status === status) {
    return { rejected: { type: 'planning_item_status', reason: 'Planning item already has that status.' } };
  }
  return {
    accepted: {
      type: 'planning_item_status',
      id: existing.id,
      title: existing.title,
      previousStatus: existing.status,
      status,
      reason,
    },
  };
}

function normalizeFactTimestamp(db, campaignId, value, label) {
  const clean = compactString(value, 40);
  if (!clean) return null;
  const worldTime = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?')
    .get(campaignId)?.current_time || '';
  const offset = /(?:Z|[+-]\d{2}:\d{2})$/i.exec(worldTime)?.[0] || 'Z';
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean)
    ? `${clean}:00${offset}`
    : clean;
  if (!Number.isFinite(Date.parse(normalized))) {
    throw new Error(`${label} must be a valid date and time.`);
  }
  return normalized;
}

function validateKnownFactInput(db, campaignId, input, allowedSceneActors = sceneActorNamesFromState(db, campaignId)) {
  const subject = compactString(input?.subject, 120);
  const subjectRef = resolveEntityReference(db, campaignId, subject, allowedSceneActors);
  const predicate = compactString(input?.predicate, 80);
  const content = compactString(input?.content, 600);
  const visibility = input?.visibility === 'gm' ? 'gm' : 'player';
  const knowledgeVisibility = input?.knowledgeVisibility === 'player' ? 'player' : 'gm';
  const confidence = normalizeConfidence(input?.confidence);
  const knownByNames = normalizeKnownBy(input?.knownBy).slice(0, 12);
  const knownBy = knownByNames.map(name => resolveEntityReference(db, campaignId, name, allowedSceneActors));
  const effectiveFrom = normalizeFactTimestamp(db, campaignId, input?.effectiveFrom ?? input?.effective_from, 'Effective from');
  const effectiveUntil = normalizeFactTimestamp(db, campaignId, input?.effectiveUntil ?? input?.effective_until, 'Effective until');
  const staleAt = normalizeFactTimestamp(db, campaignId, input?.staleAt ?? input?.stale_at, 'Stale at');
  const staleReason = compactString(input?.staleReason ?? input?.stale_reason, 500);

  if (!subjectRef || !predicate || content.length < 3 || !knownBy.length || knownBy.some(item => !item)) {
    throw new Error('Known fact requires a valid subject, predicate, content, and known-by entities.');
  }
  if (effectiveFrom && effectiveUntil && Date.parse(effectiveUntil) <= Date.parse(effectiveFrom)) {
    throw new Error('Effective until must be later than effective from.');
  }

  return {
    subjectRef,
    subject,
    predicate,
    content,
    visibility,
    knowledgeVisibility,
    confidence,
    knownBy,
    effectiveFrom,
    effectiveUntil,
    staleAt,
    staleReason,
  };
}

function validateAgendaInput(input, { requireId = false, starter } = {}) {
  const id = compactString(input?.id, 80);
  const name = compactString(input?.name, 120);
  const goal = compactString(input?.goal, 500);
  const currentStep = compactString(input?.currentStep ?? input?.current_step, 500);
  const pressure = Number(input?.pressure);
  const status = ['active', 'paused', 'resolved', 'failed'].includes(input?.status) ? input.status : 'active';
  const visibility = input?.visibility === 'player' ? 'player' : 'gm';
  const rawConsequences = input?.consequences ?? input?.consequence_json;
  const consequences = typeof rawConsequences === 'string'
    ? parseJsonObject(rawConsequences)
    : rawConsequences && typeof rawConsequences === 'object' && !Array.isArray(rawConsequences)
      ? rawConsequences
      : defaultAgendaConsequences(name, starter);
  const compactConsequences = {
    active: compactString(consequences.active, 300),
    imminent: compactString(consequences.imminent, 300),
    triggered: compactString(consequences.triggered, 300),
  };

  if ((requireId && !id) || !name || !goal || !currentStep || !Number.isInteger(pressure) || pressure < 0 || pressure > 6) {
    throw new Error('Agenda requires name, goal, current step, pressure 0-6, status, and visibility.');
  }

  return { id, name, goal, currentStep, pressure, status, visibility, consequences: compactConsequences };
}

function validateIntentProfileInput(input = {}) {
  const motivation = compactString(input.motivation, 500);
  const currentPlan = compactString(input.currentPlan, 500);
  const disposition = ['ally', 'friendly', 'neutral', 'wary', 'hostile', 'afraid', 'dependent', 'unknown'].includes(input.disposition)
    ? input.disposition
    : 'unknown';
  const priority = ['low', 'medium', 'high'].includes(input.priority) ? input.priority : 'medium';
  const visibility = input.visibility === 'player' ? 'player' : 'gm';
  const goals = compactStringList(input.goals, 6, 180);
  const fears = compactStringList(input.fears, 6, 180);
  const leverage = compactStringList(input.leverage, 6, 180);
  const loyalties = compactStringList(input.loyalties, 6, 180);
  const resources = compactStringList(input.resources, 6, 180);
  const boundaries = compactStringList(input.boundaries, 6, 180);
  const nextMoves = compactStringList(input.nextMoves, 6, 180);
  const secrets = compactStringList(input.secrets, 6, 180);
  const notes = compactString(input.notes, 700);

  if (!motivation && !currentPlan && !goals.length && !fears.length && !leverage.length && !loyalties.length && !resources.length && !boundaries.length && !nextMoves.length && !secrets.length && !notes) {
    throw new Error('Intent profile needs at least one goal, motive, fear, resource, secret, plan, or note.');
  }

  return {
    motivation,
    currentPlan,
    disposition,
    priority,
    visibility,
    goals,
    fears,
    leverage,
    loyalties,
    resources,
    boundaries,
    nextMoves,
    secrets,
    notes,
    updatedAt: now(),
  };
}

function validateWorldUpdates(db, campaignId, proposals, options = {}) {
  if (!Array.isArray(proposals)) return { accepted: [], rejected: [{ reason: 'Updates must be an array.' }] };

  const gameSystem = getCampaignGameSystem(db, campaignId);
  const allowedTypes = options.allowedTypes ? new Set(options.allowedTypes) : null;
  const clocks = new Map(db.prepare('SELECT id, name, current_value, target_value FROM clocks WHERE campaign_id = ?').all(campaignId)
    .map(clock => [clock.name.toLowerCase(), clock]));
  const agendas = new Map(db.prepare('SELECT id, name, pressure FROM agendas WHERE campaign_id = ?').all(campaignId)
    .map(agenda => [agenda.name.toLowerCase(), agenda]));
  const allowedSceneActors = new Set([...sceneActorNamesFromState(db, campaignId), ...sceneActorNamesFromProposals(proposals)]);
  const accepted = [];
  const rejected = [];

  for (const proposal of proposals.slice(0, 8)) {
    if (!proposal || typeof proposal !== 'object') {
      rejected.push({ reason: 'Update must be an object.' });
      continue;
    }
    const type = proposal.type;
    if (allowedTypes && !allowedTypes.has(type)) {
      rejected.push({ type: type || 'unknown', reason: 'Update type is not allowed for this operation.' });
      continue;
    }
    const visibility = proposal.visibility === 'gm' ? 'gm' : 'player';
    if (type === 'event' && typeof proposal.summary === 'string' && proposal.summary.trim().length <= 500) {
      accepted.push({ type, summary: proposal.summary.trim(), visibility });
      continue;
    }
    if (type === 'clock' && typeof proposal.name === 'string' && Number.isInteger(proposal.delta) && Math.abs(proposal.delta) <= 2) {
      const clock = clocks.get(proposal.name.toLowerCase());
      if (!clock) rejected.push({ type, reason: `Unknown clock: ${proposal.name}` });
      else accepted.push({ type, clockId: clock.id, name: clock.name, delta: proposal.delta, visibility });
      continue;
    }
    if (type === 'relationship' && typeof proposal.from === 'string' && typeof proposal.to === 'string' && typeof proposal.kind === 'string') {
      const fromEntityId = findEntityId(db, campaignId, proposal.from);
      const toEntityId = findEntityId(db, campaignId, proposal.to);
      const value = proposal.value === null || proposal.value === undefined ? null : Number(proposal.value);
      if (!fromEntityId || !toEntityId || proposal.kind.trim().length > 80 || (value !== null && (!Number.isInteger(value) || value < -5 || value > 5))) {
        rejected.push({ type, reason: 'Relationship references or value are invalid.' });
      } else {
        accepted.push({ type, fromEntityId, toEntityId, kind: proposal.kind.trim(), value, visibility });
      }
      continue;
    }
    if (type === 'relationship_memory' && typeof proposal.source === 'string' && typeof proposal.target === 'string') {
      const normalized = normalizeRelationshipMemoryProposal(db, campaignId, proposal, { visibility });
      if (normalized.rejected) rejected.push(normalized.rejected);
      else accepted.push(normalized.accepted);
      continue;
    }
    if (type === 'planning_item_status') {
      const normalized = normalizePlanningItemStatusUpdate(db, campaignId, proposal);
      if (normalized.rejected) rejected.push(normalized.rejected);
      else accepted.push(normalized.accepted);
      continue;
    }
    if (type === 'fact' && typeof proposal.subject === 'string' && typeof proposal.predicate === 'string' && typeof proposal.content === 'string') {
      const subjectRef = resolveEntityReference(db, campaignId, proposal.subject, allowedSceneActors);
      const knownByNames = normalizeKnownBy(proposal.knownBy).slice(0, 8);
      const knownBy = knownByNames.map(name => resolveEntityReference(db, campaignId, name, allowedSceneActors));
      const confidence = normalizeConfidence(proposal.confidence);
      const knowledgeVisibility = proposal.knowledgeVisibility === 'player' ? 'player' : 'gm';
      if (!subjectRef || proposal.predicate.trim().length > 80 || proposal.content.trim().length < 3 || proposal.content.trim().length > 600) {
        rejected.push({ type, reason: 'Fact subject or content is invalid.' });
      } else if (knownBy.some(item => !item)) {
        rejected.push({ type, reason: 'Fact knownBy references an unknown entity.' });
      } else {
        accepted.push({
          type,
          subjectRef,
          predicate: proposal.predicate.trim(),
          content: proposal.content.trim(),
          visibility,
          knownBy,
          confidence,
          knowledgeVisibility,
        });
      }
      continue;
    }
    if (type === 'time' && Number.isInteger(proposal.minutes) && proposal.minutes >= 0 && proposal.minutes <= 720) {
      accepted.push({ type, minutes: proposal.minutes });
      continue;
    }
    if (type === 'agenda' && typeof proposal.name === 'string') {
      const agenda = agendas.get(proposal.name.toLowerCase());
      const pressureDelta = proposal.pressureDelta === undefined || proposal.pressureDelta === null ? 0 : Number(proposal.pressureDelta);
      const status = ['active', 'paused', 'resolved', 'failed'].includes(proposal.status) ? proposal.status : null;
      const currentStep = compactString(proposal.currentStep, 400);
      if (!agenda || !Number.isInteger(pressureDelta) || Math.abs(pressureDelta) > 2 || (!currentStep && !status && pressureDelta === 0)) {
        rejected.push({ type, reason: 'Agenda update is invalid.' });
      } else {
        accepted.push({ type, agendaId: agenda.id, name: agenda.name, pressureDelta, currentStep, status, visibility });
      }
      continue;
    }
    if (type === 'character_state' && typeof proposal.actor === 'string') {
      const actorRef = resolveEntityReference(db, campaignId, proposal.actor, allowedSceneActors);
      const normalized = gameSystem.resources.normalizeCharacterStateUpdate(proposal, { actorRef, visibility });
      if (normalized.rejected) {
        rejected.push(normalized.rejected);
      } else {
        accepted.push(normalized.accepted);
      }
      continue;
    }
    if (type === 'moral_consequence' && typeof proposal.actor === 'string') {
      const actorRef = resolveEntityReference(db, campaignId, proposal.actor, allowedSceneActors);
      const normalized = gameSystem.resources.normalizeMoralConsequenceUpdate(proposal, { actorRef, visibility });
      if (normalized.rejected) {
        rejected.push(normalized.rejected);
      } else {
        accepted.push(normalized.accepted);
      }
      continue;
    }
    if (type === 'feeding' && typeof proposal.actor === 'string') {
      const actorRef = resolveEntityReference(db, campaignId, proposal.actor, allowedSceneActors);
      const normalized = gameSystem.resources.normalizeFeedingUpdate(proposal, { actorRef, visibility });
      if (normalized.rejected) {
        rejected.push(normalized.rejected);
      } else {
        accepted.push(normalized.accepted);
      }
      continue;
    }
    if (type === 'scene_state') {
      const currentScene = mapSceneState(db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').get(campaignId));
      const currentParticipants = currentScene?.participants || [];
      const participants = Array.isArray(proposal.participants)
        ? proposal.participants.map(participant => {
          const canonicalName = canonicalParticipantName(currentParticipants, participant?.name);
          return ({
          name: compactString(canonicalName, 80),
          aliases: mergeAliases(currentParticipants.find(current => normalizeActorName(current.name) === normalizeActorName(canonicalName))?.aliases, [participant?.name, ...(Array.isArray(participant?.aliases) ? participant.aliases : [])], canonicalName),
          zone: compactString(participant?.zone, 80),
          position: compactString(participant?.position, 160),
          activity: compactString(participant?.activity, 160),
          awareOf: canonicalizeNames(participant?.awareOf, currentParticipants),
          watching: canonicalizeNames(participant?.watching, currentParticipants),
          hiddenFrom: canonicalizeNames(participant?.hiddenFrom, currentParticipants),
          canSee: compactStringList(participant?.canSee, 8, 80),
          canHear: compactStringList(participant?.canHear, 8, 80),
          visibility: participant?.visibility === 'gm' ? 'gm' : 'player',
        });
        }).filter(participant => participant.name && (
          participant.zone ||
          participant.position ||
          participant.activity ||
          participant.aliases.length ||
          participant.awareOf.length ||
          participant.watching.length ||
          participant.hiddenFrom.length ||
          participant.canSee.length ||
          participant.canHear.length
        )).slice(0, 12)
        : [];
      const zones = Array.isArray(proposal.zones)
        ? proposal.zones.map(zone => ({
          name: compactString(zone?.name, 80),
          description: compactString(zone?.description, 220),
          status: compactString(zone?.status, 160),
        })).filter(zone => zone.name).slice(0, 12)
        : [];
      const routes = Array.isArray(proposal.routes)
        ? proposal.routes.map(route => ({
          name: compactString(route?.name, 80),
          from: compactString(route?.from, 80),
          to: compactString(route?.to, 80),
          status: compactString(route?.status, 160),
          visibility: route?.visibility === 'gm' ? 'gm' : 'player',
          knownBy: compactStringList(route?.knownBy, 8, 80),
          details: compactString(route?.details, 220),
        })).filter(route => route.name && (route.from || route.to || route.status || route.details)).slice(0, 12)
        : [];
      const update = {
        type,
        location: compactString(proposal.location, 120),
        summary: compactString(proposal.summary, 500),
        zones,
        routes,
        participants,
        visibleThreats: compactUniqueStringList(proposal.visibleThreats, 8),
        openQuestions: compactUniqueStringList(proposal.openQuestions, 8),
        gmNotes: compactUniqueStringList(proposal.gmNotes, 8),
        recentBeats: compactUniqueStringList(proposal.recentBeats, 6, 220),
      };
      if (!update.location && !update.summary && !update.zones.length && !update.routes.length && !update.participants.length && !update.visibleThreats.length && !update.openQuestions.length && !update.gmNotes.length && !update.recentBeats.length) {
        rejected.push({ type, reason: 'Scene state update is empty.' });
      } else {
        accepted.push(update);
      }
      continue;
    }
    if (type === 'roll_request' && typeof proposal.label === 'string' && typeof proposal.poolDescription === 'string') {
      const actorEntityId = findEntityId(db, campaignId, proposal.actor || primaryPlayerName(db, campaignId));
      const difficulty = proposal.difficulty === null || proposal.difficulty === undefined ? null : Number(proposal.difficulty);
      const sheetPool = actorEntityId ? resolveSheetPool(db, campaignId, actorEntityId, proposal.poolDescription) : null;
      const baseDice = sheetPool?.totalDice ?? (Number.isInteger(proposal.totalDice)
        ? proposal.totalDice
        : Number.isInteger(proposal.normalDice) && Number.isInteger(proposal.hungerDice)
          ? proposal.normalDice + proposal.hungerDice
          : null);
      const effectEvaluation = actorEntityId && Number.isInteger(baseDice)
        ? applyCharacterEffectsToPool(db, campaignId, actorEntityId, proposal.poolDescription, baseDice)
        : null;
      const totalDice = effectEvaluation?.totalDice ?? baseDice;
      const hunger = actorEntityId ? getCharacterHunger(db, campaignId, actorEntityId) : 0;
      const derived = Number.isInteger(totalDice) ? deriveRollDiceFromHunger(db, campaignId, totalDice, hunger) : null;
      if (!actorEntityId || !derived || totalDice < 1 || totalDice > 20 || (difficulty !== null && (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > 10))) {
        rejected.push({ type, reason: 'Roll request details are invalid.' });
      } else accepted.push({
        type,
        actorEntityId,
        label: proposal.label.slice(0, 120),
        poolDescription: (sheetPool
          ? `${proposal.poolDescription} (${sheetPool.breakdown}${effectModifierDescription(effectEvaluation)})`
          : `${proposal.poolDescription}${effectModifierDescription(effectEvaluation)}`).slice(0, 240),
        baseDice,
        effectSnapshot: effectEvaluation?.effectSnapshot || [],
        totalDice,
        normalDice: derived.normalDice,
        hungerDice: derived.hungerDice,
        difficulty,
      });
      continue;
    }
    rejected.push({ type: type || 'unknown', reason: 'Unsupported or invalid update.' });
  }
  return gameSystem.resources.sanitizeAcceptedUpdatesForFeeding(accepted, rejected);
}

function applyWorldUpdates(db, campaignId, updates, timestamp, options = {}) {
  const gameSystem = getCampaignGameSystem(db, campaignId);
  const provenance = options.provenance || 'model_proposal';
  const eventType = options.eventType || 'player_action';
  for (const update of updates) {
    if (update.type === 'event') {
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, ?)`)
        .run(randomUUID(), campaignId, campaignId, eventType, update.summary, provenance, timestamp);
    } else if (update.type === 'clock') {
      const clock = db.prepare('SELECT current_value, target_value FROM clocks WHERE id = ?').get(update.clockId);
      const value = Math.max(0, Math.min(clock.target_value, clock.current_value + update.delta));
      db.prepare('UPDATE clocks SET current_value = ?, updated_at = ? WHERE id = ?').run(value, timestamp, update.clockId);
    } else if (update.type === 'relationship') {
      db.prepare(`INSERT INTO relationships
        (id, campaign_id, from_entity_id, to_entity_id, kind, value, visibility, provenance, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), campaignId, update.fromEntityId, update.toEntityId, update.kind, update.value, update.visibility, provenance, timestamp);
    } else if (update.type === 'relationship_memory') {
      upsertRelationshipMemoryRecord(db, campaignId, {
        sourceName: update.source,
        targetName: update.target,
        currentFeeling: update.currentFeeling,
        reason: update.reason,
        scores: update.scores,
        debts: update.debts,
        promises: update.promises,
        leverage: update.leverage,
        boundaries: update.boundaries,
        sharedHistory: update.sharedHistory,
        notes: update.notes,
        visibility: update.visibility,
        provenance,
        timestamp,
      });
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'relationship_memory_updated', ?, ?, ?, ?)`)
        .run(randomUUID(), campaignId, campaignId,
          `${update.source}'s relationship memory toward ${update.target} changed: ${update.currentFeeling}.`,
          JSON.stringify({
            source: update.source,
            target: update.target,
            currentFeeling: update.currentFeeling,
            reason: update.reason,
            scores: update.scores,
            visibility: update.visibility,
          }),
          provenance,
          timestamp);
    } else if (update.type === 'planning_item_status') {
      const usedAt = update.status === 'used' ? timestamp : null;
      db.prepare(`UPDATE chronicle_planning_items
        SET status = ?, used_at = COALESCE(?, used_at), updated_at = ?
        WHERE id = ? AND campaign_id = ?`)
        .run(update.status, usedAt, timestamp, update.id, campaignId);
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'chronicle_planning_item_status_changed', ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          campaignId,
          `Planning item "${update.title}" changed from ${update.previousStatus} to ${update.status}.`,
          JSON.stringify({
            id: update.id,
            title: update.title,
            previousStatus: update.previousStatus,
            status: update.status,
            reason: update.reason,
          }),
          provenance,
          timestamp,
        );
    } else if (update.type === 'fact') {
      const subjectEntityId = materializeEntityReference(db, campaignId, update.subjectRef, timestamp);
      const existingFact = db.prepare(`SELECT id, visibility FROM facts
        WHERE campaign_id = ? AND subject_entity_id = ? AND predicate = ? AND content = ? AND retired_at IS NULL
        ORDER BY created_at DESC LIMIT 1`)
        .get(campaignId, subjectEntityId, update.predicate, update.content);
      const factId = existingFact?.id || randomUUID();
      if (existingFact) {
        if (existingFact.visibility !== 'player' && update.visibility === 'player') {
          db.prepare('UPDATE facts SET visibility = ? WHERE id = ? AND campaign_id = ?').run('player', factId, campaignId);
        }
      } else {
        db.prepare(`INSERT INTO facts
          (id, campaign_id, subject_entity_id, predicate, content, visibility, provenance, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(factId, campaignId, subjectEntityId, update.predicate, update.content, update.visibility, provenance, timestamp);
      }
      const propagatedTo = [];
      for (const holder of update.knownBy || []) {
        const holderEntityId = materializeEntityReference(db, campaignId, holder, timestamp);
        const existingKnowledge = db.prepare('SELECT id FROM entity_knowledge WHERE campaign_id = ? AND entity_id = ? AND fact_id = ?')
          .get(campaignId, holderEntityId, factId);
        db.prepare(`INSERT OR IGNORE INTO entity_knowledge
          (id, campaign_id, entity_id, fact_id, confidence, visibility, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), campaignId, holderEntityId, factId, update.confidence || 'known', update.knowledgeVisibility || 'gm', timestamp);
        if (!existingKnowledge) propagatedTo.push(holder.name);
      }
      if (existingFact && propagatedTo.length) {
        db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
          VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'knowledge_propagated', ?, ?, ?, ?)`)
          .run(
            randomUUID(),
            campaignId,
            campaignId,
            `Knowledge propagated: ${update.content}`,
            JSON.stringify({ factId, subject: update.subject, predicate: update.predicate, content: update.content, propagatedTo }),
            provenance,
            timestamp,
          );
      }
    } else if (update.type === 'time' && update.minutes > 0) {
      const currentTime = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?').get(campaignId)?.current_time;
      db.prepare(`UPDATE campaign_worlds
        SET "current_time" = ?, updated_at = ? WHERE campaign_id = ?`)
        .run(addCampaignMinutes(currentTime, update.minutes), timestamp, campaignId);
    } else if (update.type === 'agenda') {
      const agenda = db.prepare('SELECT pressure, current_step, status, consequence_json, last_pressure_band FROM agendas WHERE id = ?').get(update.agendaId);
      if (!agenda) continue;
      const pressure = Math.max(0, Math.min(6, agenda.pressure + update.pressureDelta));
      const previousBand = agenda.last_pressure_band || agendaPressureBand(agenda.pressure);
      const pressureBand = agendaPressureBand(pressure);
      const consequences = parseJsonObject(agenda.consequence_json);
      db.prepare(`UPDATE agendas
        SET pressure = ?, current_step = ?, status = ?, last_pressure_band = ?, updated_at = ? WHERE id = ?`)
        .run(pressure, update.currentStep || agenda.current_step, update.status || agenda.status, pressureBand, timestamp, update.agendaId);
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'agenda_updated', ?, ?, ?, ?)`)
        .run(randomUUID(), campaignId, campaignId, `${update.name}: ${update.currentStep || 'pressure changed.'}`, JSON.stringify(update), provenance, timestamp);
      if (pressureBand !== previousBand && pressureBand !== 'low') {
        const consequence = currentAgendaConsequence(consequences, pressureBand);
        db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
          VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'agenda_threshold', ?, ?, 'system', ?)`)
          .run(
            randomUUID(),
            campaignId,
            campaignId,
            `${update.name} reached ${pressureBand} pressure${consequence ? `: ${consequence}` : '.'}`,
            JSON.stringify({ agendaId: update.agendaId, name: update.name, pressure, pressureBand, consequence }),
            timestamp,
          );
      }
    } else if (update.type === 'character_state') {
      const actorEntityId = materializeEntityReference(db, campaignId, update.actorRef, timestamp);
      if (!actorEntityId) continue;
      const before = getCharacterResourceState(db, campaignId, actorEntityId);
      const after = gameSystem.resources.applyCharacterStateDelta(before, update, getCharacterResourceLimits(db, campaignId, actorEntityId));
      db.prepare(`INSERT INTO character_states
        (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
        .run(
          campaignId,
          actorEntityId,
          after.hunger,
          after.superficialHealth,
          after.aggravatedHealth,
          after.superficialWillpower,
          after.aggravatedWillpower,
          timestamp,
        );
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'character_state_updated', ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          campaignId,
          `${update.actor}: ${update.reason}`,
          JSON.stringify({
            actorEntityId,
            actor: update.actor,
            reason: update.reason,
            deltas: {
              hunger: update.hungerDelta,
              superficialHealth: update.superficialHealthDelta,
              aggravatedHealth: update.aggravatedHealthDelta,
              superficialWillpower: update.superficialWillpowerDelta,
              aggravatedWillpower: update.aggravatedWillpowerDelta,
            },
            before,
            after,
          }),
          provenance,
          timestamp,
        );
    } else if (update.type === 'moral_consequence') {
      const actorEntityId = materializeEntityReference(db, campaignId, update.actorRef, timestamp);
      if (!actorEntityId) continue;
      const entity = db.prepare('SELECT metadata_json FROM entities WHERE id = ? AND campaign_id = ?').get(actorEntityId, campaignId);
      const beforeMetadata = parseJsonObject(entity?.metadata_json);
      const { before, after } = gameSystem.resources.applyMoralConsequence(beforeMetadata, update);
      db.prepare('UPDATE entities SET metadata_json = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
        .run(JSON.stringify({ ...beforeMetadata, ...after }), timestamp, actorEntityId, campaignId);
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'moral_consequence_recorded', ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          campaignId,
          `${update.actor}: ${update.reason}`,
          JSON.stringify({
            actorEntityId,
            actor: update.actor,
            reason: update.reason,
            deltas: {
              stains: update.stainsDelta,
              humanity: update.humanityDelta,
            },
            before,
            after,
          }),
          provenance,
          timestamp,
        );
    } else if (update.type === 'feeding') {
      const actorEntityId = materializeEntityReference(db, campaignId, update.actorRef, timestamp);
      if (!actorEntityId) continue;
      const before = getCharacterResourceState(db, campaignId, actorEntityId);
      const after = gameSystem.resources.applyFeeding(before, update, getCharacterResourceLimits(db, campaignId, actorEntityId));
      const actualReduction = before.hunger - after.hunger;
      db.prepare(`INSERT INTO character_states
        (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
        .run(
          campaignId,
          actorEntityId,
          after.hunger,
          after.superficialHealth,
          after.aggravatedHealth,
          after.superficialWillpower,
          after.aggravatedWillpower,
          timestamp,
        );
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'feeding_resolved', ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          campaignId,
          gameSystem.resources.formatFeedingSummary(update, before, after),
          JSON.stringify({
            actorEntityId,
            actor: update.actor,
            hungerReduction: update.hungerReduction,
            actualReduction,
            vessel: update.vessel,
            method: update.method,
            resonance: update.resonance,
            vesselHarmed: update.vesselHarmed,
            drainsVessel: update.drainsVessel,
            masqueradeRisk: update.masqueradeRisk,
            notes: update.notes,
            before,
            after,
          }),
          provenance,
          timestamp,
        );
    } else if (update.type === 'scene_state') {
      ensureSceneState(db, campaignId);
      for (const participant of update.participants || []) {
        upsertSceneActorEntity(db, campaignId, participant.name, timestamp);
      }
      const current = mapSceneState(db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').get(campaignId));
      const changesLocation = Boolean(update.location && normalizeActorName(update.location) !== normalizeActorName(current.location));
      const replacesParticipants = changesLocation;
      const participants = update.participants.length
        ? mergeSceneParticipants(current.participants, update.participants, { replace: replacesParticipants })
        : current.participants;
      const recentBeatSource = changesLocation
        ? (update.recentBeats || [])
        : [...(current.recentBeats || []), ...(update.recentBeats || [])];
      const recentBeats = compactUniqueStringList(recentBeatSource, 6, 220);
      db.prepare(`UPDATE scene_states
        SET location = ?, summary = ?, zones_json = ?, routes_json = ?, participants_json = ?, visible_threats_json = ?, open_questions_json = ?, gm_notes_json = ?, recent_beats_json = ?, provenance = ?, updated_at = ?
        WHERE campaign_id = ?`)
        .run(
          update.location || current.location,
          update.summary || current.summary,
          JSON.stringify(update.zones.length ? update.zones : current.zones),
          JSON.stringify(update.routes.length ? update.routes : current.routes),
          JSON.stringify(participants),
          JSON.stringify(update.visibleThreats.length ? update.visibleThreats : current.visibleThreats),
          JSON.stringify(update.openQuestions.length ? update.openQuestions : current.openQuestions),
          JSON.stringify(update.gmNotes.length ? update.gmNotes : current.gmNotes),
          JSON.stringify(recentBeats.length ? recentBeats : current.recentBeats),
          provenance,
          timestamp,
          campaignId,
        );
    } else if (update.type === 'roll_request') {
      const sessionId = db.prepare(`SELECT id FROM sessions WHERE campaign_id = ? AND status = 'active'`).get(campaignId)?.id;
      if (!sessionId) continue;
      db.prepare(`UPDATE roll_requests SET status = 'superseded', resolved_at = ? WHERE campaign_id = ? AND status = 'pending'`).run(timestamp, campaignId);
      db.prepare(`INSERT INTO roll_requests
        (id, campaign_id, session_id, actor_entity_id, label, pool_description, base_dice,
         effect_snapshot_json, normal_dice, hunger_dice, difficulty, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          sessionId,
          update.actorEntityId,
          update.label,
          update.poolDescription,
          update.baseDice,
          JSON.stringify(update.effectSnapshot || []),
          update.normalDice,
          update.hungerDice,
          update.difficulty,
          timestamp,
        );
    }
  }
}

export function prepareWorldUpdates(campaignId, proposals, options = {}) {
  const db = getDatabase();
  return validateWorldUpdates(db, campaignId, proposals, options);
}

export function preparePostRouseWorldUpdates(campaignId, proposals, { actorName = primaryPlayerName(getDatabase(), campaignId) } = {}) {
  const validation = prepareWorldUpdates(campaignId, proposals);
  const actorKey = normalizeActorName(actorName);
  const accepted = [];
  const rejected = [...validation.rejected];

  for (const update of validation.accepted) {
    if (update.type === 'time') {
      rejected.push({
        type: 'time',
        reason: 'Post-Rouse continuation cannot advance campaign time. Use manual world advancement when meaningful time passes.',
      });
      continue;
    }
    if (update.type === 'character_state' && normalizeActorName(update.actor) === actorKey && update.hungerDelta !== 0) {
      const hasOtherResourceDelta = [
        update.superficialHealthDelta,
        update.aggravatedHealthDelta,
        update.superficialWillpowerDelta,
        update.aggravatedWillpowerDelta,
      ].some(delta => delta !== 0);
      rejected.push({
        type: 'character_state',
        reason: 'Rouse check Hunger changes are applied by the rules resolver before narration resumes.',
      });
      if (hasOtherResourceDelta) accepted.push({ ...update, hungerDelta: 0 });
      continue;
    }
    accepted.push(update);
  }

  return { accepted, rejected };
}

export function recordRoll({
  campaignId,
  label,
  poolDescription,
  result,
  ownership = 'player_physical',
  actorName = primaryPlayerName(getDatabase(), campaignId),
  rollRequestId = null,
  baseDice = null,
  effectSnapshot = [],
}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  const actorEntityId = findEntityId(db, campaignId, actorName);
  const timestamp = now();
  const requestSnapshot = rollRequestId
    ? db.prepare('SELECT base_dice, effect_snapshot_json, activation_json FROM roll_requests WHERE id = ? AND campaign_id = ?')
      .get(rollRequestId, campaignId)
    : null;
  const appliedEffects = requestSnapshot
    ? parseJsonArray(requestSnapshot.effect_snapshot_json)
    : Array.isArray(effectSnapshot) ? effectSnapshot : [];
  const resolvedBaseDice = requestSnapshot?.base_dice ?? baseDice;
  db.prepare(`INSERT INTO roll_records
    (id, campaign_id, session_id, actor_entity_id, roll_request_id, label, pool_description,
     base_dice, effect_snapshot_json, result_json, ownership, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      randomUUID(),
      campaignId,
      state.activeSession.id,
      actorEntityId,
      rollRequestId,
      label,
      poolDescription,
      resolvedBaseDice,
      JSON.stringify(appliedEffects),
      JSON.stringify(result),
      ownership,
      timestamp,
    );
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'roll_resolved', ?, ?, 'rules', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${poolDescription}: ${result.successes} successes (${result.outcome}).`,
      JSON.stringify({ ...result, result, baseDice: resolvedBaseDice, effectSnapshot: appliedEffects }),
      timestamp,
    );
  if (rollRequestId) {
    db.prepare(`UPDATE roll_requests SET status = 'resolved', resolved_at = ? WHERE id = ? AND campaign_id = ? AND status = 'pending'`)
      .run(timestamp, rollRequestId, campaignId);
  }
  consumeCharacterEffectUses(db, campaignId, appliedEffects, timestamp);
  const activation = parseJsonObject(requestSnapshot?.activation_json);
  if (activation.kind !== 'beast_frenzy_resistance') {
    maybeCreateRollBeastTrigger(db, campaignId, actorEntityId, {
      label,
      poolDescription,
      result,
      rollRequestId,
      timestamp,
    });
  }
  return result;
}

function normalizeRollMatchText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(the|a|an|roll|check|test|pool|difficulty|with|using|in|for|to|and)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function rollTextMatches(candidate, requested) {
  const left = normalizeRollMatchText(candidate);
  const right = normalizeRollMatchText(requested);
  if (!left || !right) return false;
  if (left === right || left.includes(right) || right.includes(left)) return true;
  const leftTokens = new Set(left.split(' ').filter(Boolean));
  const rightTokens = right.split(' ').filter(Boolean);
  if (!rightTokens.length) return false;
  const overlap = rightTokens.filter(token => leftTokens.has(token)).length;
  return overlap >= Math.min(2, rightTokens.length);
}

export function consumeMatchingManualRoll(campaignId, request = {}, playerMessageId = null) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  const actorName = request.actor || primaryPlayerName(db, campaignId);
  const actorEntityId = request.actorEntityId || findEntityId(db, campaignId, actorName);
  if (!actorEntityId) return null;
  const candidates = db.prepare(`SELECT rr.*, e.name AS actor_name, request.activation_json AS request_activation_json
    FROM roll_records rr
    LEFT JOIN entities e ON e.id = rr.actor_entity_id
    LEFT JOIN roll_requests request ON request.id = rr.roll_request_id
    WHERE rr.campaign_id = ?
      AND rr.session_id = ?
      AND rr.actor_entity_id = ?
      AND rr.ownership = 'player_physical'
      AND (
        rr.roll_request_id IS NULL
        OR (request.provider IS NULL AND request.player_message_id IS NULL)
      )
      AND rr.consumed_at IS NULL
    ORDER BY rr.created_at DESC
    LIMIT 12`).all(campaignId, state.activeSession.id, actorEntityId).map(mapRollRecord);
  const match = candidates.find(candidate => (
    rollTextMatches(candidate.label, request.label)
    || rollTextMatches(candidate.poolDescription, request.poolDescription)
    || rollTextMatches(candidate.label, request.poolDescription)
    || rollTextMatches(candidate.poolDescription, request.label)
  ));
  if (!match) return null;
  const timestamp = now();
  db.prepare(`UPDATE roll_records
    SET consumed_at = ?, consumed_by_message_id = ?
    WHERE id = ? AND campaign_id = ? AND consumed_at IS NULL`)
    .run(timestamp, playerMessageId, match.id, campaignId);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'manual_roll_consumed', ?, ?, 'rules', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${match.actor || actorName}: pre-rolled ${match.label} consumed for ${request.label || request.poolDescription}.`,
      JSON.stringify({ rollRecordId: match.id, playerMessageId, requested: request, consumed: match }),
      timestamp,
    );
  return {
    ...match,
    result: {
      ...match.result,
      consumedManualRoll: {
        id: match.id,
        actor: match.actor || actorName,
        label: match.label,
        poolDescription: match.poolDescription,
        activation: match.activation,
        createdAt: match.createdAt,
      },
    },
  };
}

export function recordRouseCheck({ campaignId, result, actorName = primaryPlayerName(getDatabase(), campaignId), rollRequestId = null, label = 'Rouse check', reason = 'Rouse check resolved.' }) {
  const db = getDatabase();
  const gameSystem = getCampaignGameSystem(db, campaignId);
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  const actorEntityId = findEntityId(db, campaignId, actorName);
  if (!actorEntityId) throw new Error('Rouse check actor not found.');
  const timestamp = now();
  const before = getCharacterResourceState(db, campaignId, actorEntityId);
  const after = gameSystem.resources.applyRouseResult(before, result, getCharacterResourceLimits(db, campaignId, actorEntityId));
  db.prepare(`INSERT INTO roll_records
    (id, campaign_id, session_id, actor_entity_id, roll_request_id, label, pool_description, result_json, ownership, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'player_physical', ?)`)
    .run(randomUUID(), campaignId, state.activeSession.id, actorEntityId, rollRequestId, label, 'Rouse check', JSON.stringify(result), timestamp);
  db.prepare(`INSERT INTO character_states
    (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
    .run(campaignId, actorEntityId, after.hunger, after.superficialHealth, after.aggravatedHealth, after.superficialWillpower, after.aggravatedWillpower, timestamp);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'rouse_check_resolved', ?, ?, 'rules', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      gameSystem.resources.formatRouseSummary(actorName, result),
      JSON.stringify({ actorEntityId, actor: actorName, label, reason, before, after, result }),
      timestamp,
    );
  if (rollRequestId) {
    db.prepare(`UPDATE roll_requests SET status = 'resolved', resolved_at = ? WHERE id = ? AND campaign_id = ? AND status = 'pending'`)
      .run(timestamp, rollRequestId, campaignId);
  }
  return { ...result, before, after };
}

export function createPausedRoll({ campaignId, playerMessageId, provider, prompt, sceneIndex, setupNarration = '', request, activation = null }) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  const actorEntityId = request.actorEntityId || findEntityId(db, campaignId, request.actor || primaryPlayerName(db, campaignId));
  if (!state?.activeSession || !actorEntityId) throw new Error('Unable to create a roll request.');
  const timestamp = now();
  db.prepare(`UPDATE messages SET status = 'failed'
    WHERE status = 'pending'
      AND id IN (
        SELECT player_message_id FROM roll_requests
        WHERE campaign_id = ? AND status = 'pending' AND player_message_id IS NOT NULL
      )`).run(campaignId);
  db.prepare(`UPDATE roll_requests SET status = 'superseded', resolved_at = ? WHERE campaign_id = ? AND status = 'pending'`).run(timestamp, campaignId);
  db.prepare(`INSERT INTO roll_requests
    (id, campaign_id, session_id, actor_entity_id, player_message_id, provider, prompt, scene_index,
     setup_narration, activation_json, label, pool_description, base_dice, effect_snapshot_json,
     normal_dice, hunger_dice, difficulty, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(randomUUID(), campaignId, state.activeSession.id, actorEntityId, playerMessageId, provider, prompt, sceneIndex,
      setupNarration, JSON.stringify(activation || {}), request.label, request.poolDescription, request.baseDice ?? null,
      JSON.stringify(request.effectSnapshot || []), request.normalDice, request.hungerDice, request.difficulty, timestamp);
  return getCampaignState(campaignId);
}

export function createManualRollRequest(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before creating another roll.');
  const prepared = resolveRollBuilderInput(db, campaignId, input);
  const requestedOwnership = input.ownership === 'server' ? 'server' : 'player_physical';
  const ownership = prepared.actorType === 'player-character' ? 'player_physical' : requestedOwnership;
  const timestamp = now();
  const setupNarration = compactString(input.setupNarration, 500)
    || `Roll ${prepared.poolDescription}.${prepared.difficulty ? ` Difficulty ${prepared.difficulty}.` : ''}`;
  if (ownership === 'server') {
    const system = getCampaignGameSystem(db, campaignId);
    const result = system.dice.resolveRoll({
      normalDice: rollServerDice(prepared.normalDice),
      hungerDice: rollServerDice(prepared.hungerDice),
      difficulty: prepared.difficulty,
    });
    recordRoll({
      campaignId,
      label: prepared.label,
      poolDescription: prepared.poolDescription,
      result,
      ownership: 'server',
      actorName: prepared.actor,
      baseDice: prepared.baseDice,
      effectSnapshot: prepared.effectSnapshot,
    });
    db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'npc_roll_resolved', ?, ?, 'manual_roll_builder', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `${prepared.actor}: ${prepared.label} auto-resolved with ${result.successes} success${result.successes === 1 ? '' : 'es'} (${result.outcome}).`,
        JSON.stringify({ ...prepared, result, ownership: 'server' }),
        timestamp,
      );
    return getCampaignState(campaignId);
  }
  db.prepare(`INSERT INTO roll_requests
    (id, campaign_id, session_id, actor_entity_id, player_message_id, provider, prompt, scene_index,
     setup_narration, activation_json, label, pool_description, base_dice, effect_snapshot_json,
     normal_dice, hunger_dice, difficulty, created_at)
    VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, '{}', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(
      randomUUID(),
      campaignId,
      state.activeSession.id,
      prepared.actorEntityId,
      setupNarration,
      prepared.label,
      prepared.poolDescription,
      prepared.baseDice,
      JSON.stringify(prepared.effectSnapshot || []),
      prepared.normalDice,
      prepared.hungerDice,
      prepared.difficulty,
      timestamp,
    );
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'roll_requested', ?, ?, 'manual_roll_builder', ?)`)
    .run(randomUUID(), campaignId, campaignId, `${prepared.actor}: ${prepared.label} requested.`, JSON.stringify({ ...prepared, ownership: 'player_physical' }), timestamp);
  return getCampaignState(campaignId);
}

export function createManualRouseCheckRequest(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before creating another Rouse check.');
  const actor = input.actorId
    ? db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)').get(campaignId, input.actor || input.actorName || primaryPlayerName(db, campaignId));
  if (!actor) throw new Error('Manual Rouse check requires a known actor.');
  const label = compactString(input.label, 120) || 'Rouse check';
  const reason = compactString(input.reason, 160) || `${label} requires a Rouse check.`;
  return createPausedRouseCheck({
    campaignId,
    playerMessageId: null,
    provider: null,
    prompt: null,
    sceneIndex: null,
    setupNarration: `${actor.name}: ${label}. Roll one Rouse check; Hunger may rise on a failed Rouse check.`,
    request: {
      actor: actor.name,
      label,
      reason,
    },
    activation: {
      kind: 'manual_rouse_check',
      actor: actor.name,
      name: label,
      reason,
      rouseChecks: 1,
      rouseResolved: 0,
    },
  });
}

export function createSheetActivationRequest(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before activating another sheet mechanic.');
  const actor = input.actorId
    ? db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)').get(campaignId, input.actor || input.actorName || primaryPlayerName(db, campaignId));
  if (!actor) throw new Error('Sheet activation requires a known actor.');
  const activation = sheetActivationFromMetadata(db, campaignId, actor, input.name || input.activationName, input.kind || input.activationKind || '');
  if (!activation) throw new Error('Sheet activation was not found on that actor.');
  if (activation.rouseChecks > 0) {
    return createPausedRouseCheck({
      campaignId,
      playerMessageId: null,
      provider: null,
      prompt: null,
      sceneIndex: null,
      setupNarration: activationRouseSetup(db, campaignId, activation),
      request: {
        actor: activation.actor,
        label: activation.name,
        reason: `${activation.name} requires ${activation.rouseChecks} Rouse check${activation.rouseChecks === 1 ? '' : 's'} according to the imported character sheet.`,
      },
      activation,
    });
  }
  const rollRequest = activationRollRequest(db, campaignId, activation);
  if (rollRequest) {
    return createPausedRoll({
      campaignId,
      playerMessageId: null,
      provider: null,
      prompt: null,
      sceneIndex: null,
      setupNarration: `${activation.name} calls for ${activation.dicePool}. Roll the sheet-listed pool before resolving the effect.`,
      request: rollRequest,
      activation,
    });
  }
  const timestamp = now();
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'sheet_activation_noted', ?, ?, 'sheet_activation', ?)`)
    .run(randomUUID(), campaignId, campaignId, `${activation.actor} activated ${activation.name}.`, JSON.stringify({ activation }), timestamp);
  return getCampaignState(campaignId);
}

export function createMendSuperficialHealthRequest(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before creating another Rouse check.');
  const actor = input.actorId
    ? db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)').get(campaignId, input.actor || input.actorName || primaryPlayerName(db, campaignId));
  if (!actor) throw new Error('Mending requires a known actor.');
  const recoveryState = getCharacterRecoveryState(db, campaignId, actor.id, {
    currentTime: state.world.currentTime,
    sessionId: state.activeSession.id,
  });
  const option = recoveryState.options.find(item => item.kind === 'superficial_health');
  if (!option) throw new Error('This game system does not support superficial Health mending.');
  if (!option.available) throw new Error(option.unavailableReason || 'Superficial Health mending is not currently available.');
  return createPausedRouseCheck({
    campaignId,
    playerMessageId: null,
    provider: null,
    prompt: null,
    sceneIndex: null,
    setupNarration: `${actor.name} mends ${option.amount} superficial Health damage. Roll one Rouse check; the healing happens and Hunger may rise on a failed Rouse check.`,
    request: {
      actor: actor.name,
      label: 'Mend superficial Health',
      reason: `Mending ${option.amount} superficial Health damage requires a Rouse check.`,
    },
    activation: {
      kind: 'mend_superficial_health',
      actor: actor.name,
      name: 'Mend superficial Health',
      rouseChecks: 1,
      rouseResolved: 0,
      healSuperficialHealth: option.amount,
    },
  });
}

export function applyMendSuperficialHealth(campaignId, actorName, amount = 1) {
  const db = getDatabase();
  const actorEntityId = findEntityId(db, campaignId, actorName);
  if (!actorEntityId) throw new Error('Mending actor not found.');
  const timestamp = now();
  const before = getCharacterResourceState(db, campaignId, actorEntityId);
  const healed = Math.min(before.superficialHealth, Math.max(1, Number(amount) || 1));
  const after = clampCharacterResources(db, campaignId, actorEntityId, {
    ...before,
    superficialHealth: before.superficialHealth - healed,
  });
  db.prepare(`INSERT INTO character_states
    (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
    .run(campaignId, actorEntityId, after.hunger, after.superficialHealth, after.aggravatedHealth, after.superficialWillpower, after.aggravatedWillpower, timestamp);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'superficial_health_mended', ?, ?, 'rules', ?)`)
    .run(randomUUID(), campaignId, campaignId, `${actorName} mended ${healed} superficial Health damage.`, JSON.stringify({ actorEntityId, actor: actorName, healed, before, after }), timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

function writeCharacterResourceState(db, campaignId, entityId, resources, timestamp = now()) {
  db.prepare(`INSERT INTO character_states
    (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
    .run(
      campaignId,
      entityId,
      resources.hunger,
      resources.superficialHealth,
      resources.aggravatedHealth,
      resources.superficialWillpower,
      resources.aggravatedWillpower,
      timestamp,
    );
}

function recoveryActor(db, campaignId, input = {}) {
  return input.actorId
    ? db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND id = ?').get(campaignId, input.actorId)
    : db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND lower(name) = lower(?)')
      .get(campaignId, input.actor || input.actorName || primaryPlayerName(db, campaignId));
}

function insertBeastEvent(db, campaignId, type, summary, payload, provenance = 'rules', timestamp = now()) {
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, ?, ?)`)
    .run(randomUUID(), campaignId, campaignId, type, summary, JSON.stringify(payload), provenance, timestamp);
}

function createBeastTriggerRecord(db, campaignId, actor, input = {}, {
  provenance = 'gm_tool',
  sourceRollRequestId = null,
  timestamp = now(),
} = {}) {
  const gameSystem = getCampaignGameSystem(db, campaignId);
  if (!gameSystem.beast?.prepareTrigger) throw new Error('This game system does not support Beast triggers.');
  const existing = beastTriggerHistory(db, campaignId).find(trigger => (
    trigger.actorEntityId === actor.id && ['pending', 'resistance_pending'].includes(trigger.status)
  ));
  if (existing) throw new Error(`${actor.name} already has an unresolved Beast trigger.`);
  const metadata = parseJsonObject(actor.metadata_json);
  const prepared = gameSystem.beast.prepareTrigger(input, {
    resources: getCharacterResourceState(db, campaignId, actor.id),
    limits: getCharacterResourceLimits(db, campaignId, actor.id),
    metadata,
  });
  const triggerId = randomUUID();
  const payload = {
    triggerId,
    actorEntityId: actor.id,
    actor: actor.name,
    ...prepared,
    sourceRollRequestId,
    visibility: input.visibility === 'gm' ? 'gm' : 'player',
  };
  insertBeastEvent(
    db,
    campaignId,
    'beast_trigger_created',
    `${actor.name}: possible ${prepared.beastKind} trigger from ${prepared.source}.`,
    payload,
    provenance,
    timestamp,
  );
  return payload;
}

function beastTriggerById(db, campaignId, triggerId) {
  return beastTriggerHistory(db, campaignId).find(trigger => trigger.id === triggerId) || null;
}

function maybeCreateRollBeastTrigger(db, campaignId, actorEntityId, {
  label,
  poolDescription,
  result,
  rollRequestId,
  timestamp = now(),
} = {}) {
  const triggerCategory = result?.bestialFailure || result?.outcome === 'bestial_failure'
    ? 'bestial_failure'
    : result?.messyCritical || result?.outcome === 'messy_critical'
      ? 'messy_critical'
      : null;
  if (!triggerCategory) return null;
  const actor = db.prepare('SELECT * FROM entities WHERE id = ? AND campaign_id = ? AND type = ?')
    .get(actorEntityId, campaignId, 'player-character');
  if (!actor || !getCampaignGameSystem(db, campaignId).beast?.prepareTrigger) return null;
  if (beastTriggerHistory(db, campaignId).some(trigger => (
    trigger.actorEntityId === actor.id && ['pending', 'resistance_pending'].includes(trigger.status)
  ))) return null;
  return createBeastTriggerRecord(db, campaignId, actor, {
    beastKind: 'compulsion',
    triggerCategory,
    compulsionKey: 'hunger',
    source: `${label || poolDescription || 'Resolved roll'} produced a ${triggerCategory.replace(/_/g, ' ')}.`,
    visibility: 'player',
  }, {
    provenance: 'rules',
    sourceRollRequestId: rollRequestId,
    timestamp,
  });
}

function activateBeastState(db, campaignId, trigger, input = {}, timestamp = now()) {
  const actor = db.prepare('SELECT id, name FROM entities WHERE id = ? AND campaign_id = ?')
    .get(trigger.actorEntityId, campaignId);
  if (!actor) throw new Error('Beast trigger actor was not found.');
  const configuration = getCampaignGameSystem(db, campaignId).beast?.configuration;
  let definitionKey;
  let name;
  let description;
  let endCondition;
  let selection;
  if (trigger.beastKind === 'compulsion') {
    selection = configuration?.compulsions?.find(item => item.key === input.compulsionKey)
      || configuration?.compulsions?.find(item => item.key === trigger.compulsionKey);
    if (!selection) throw new Error('Choose a supported Compulsion.');
    definitionKey = selection.definitionKey;
    name = selection.key === 'clan' && compactString(input.customName, 100)
      ? `Clan Compulsion: ${compactString(input.customName, 100)}`
      : `Compulsion: ${selection.label}`;
    const baseDescription = characterEffectDefinition(db, campaignId, definitionKey)?.description || '';
    description = `${baseDescription} Actions that do not further this Compulsion take the system's conditional two-die penalty; apply it in the roll builder only when the action is unrelated.`;
    endCondition = selection.endCondition;
  } else {
    selection = configuration?.frenzyTypes?.find(item => item.key === trigger.frenzyType);
    if (!selection) throw new Error('Choose a supported frenzy type.');
    definitionKey = 'beast-frenzy';
    name = selection.label;
    description = `${characterEffectDefinition(db, campaignId, definitionKey)?.description || ''} Immediate drive: ${selection.drive}`;
    endCondition = 'The immediate drive is fulfilled, the trigger is removed, or the Storyteller confirms control returns.';
  }
  return createCharacterEffectRecord(db, campaignId, actor, {
    definitionKey,
    kind: 'condition',
    name,
    description,
    source: trigger.source,
    visibility: trigger.visibility,
    durationKind: 'manual',
    endCondition,
    metadata: {
      beastTriggerId: trigger.id,
      beastKind: trigger.beastKind,
      triggerCategory: trigger.triggerCategory,
      selectionKey: selection.key,
    },
  }, { provenance: 'rules', timestamp, allowDerived: true });
}

export function createBeastTrigger(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before raising a Beast trigger.');
  const actor = recoveryActor(db, campaignId, input);
  if (!actor) throw new Error('Beast trigger requires a known actor.');
  const timestamp = now();
  createBeastTriggerRecord(db, campaignId, actor, input, { provenance: 'gm_tool', timestamp });
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function resolveBeastTrigger(campaignId, triggerId, input = {}) {
  const db = getDatabase();
  const trigger = beastTriggerById(db, campaignId, triggerId);
  if (!trigger) throw new Error('Beast trigger not found.');
  if (trigger.status !== 'pending') throw new Error('Beast trigger is already being resolved or is closed.');
  const action = compactString(input.action, 40);
  const resolution = compactString(input.resolution || input.reason, 500);
  const timestamp = now();
  if (action === 'dismiss') {
    if (resolution.length < 3) throw new Error('Dismissing a Beast trigger requires a short Storyteller explanation.');
    insertBeastEvent(db, campaignId, 'beast_trigger_dismissed', `${trigger.actor}: ${trigger.beastKind} trigger dismissed.`, {
      triggerId: trigger.id,
      actorEntityId: trigger.actorEntityId,
      actor: trigger.actor,
      beastKind: trigger.beastKind,
      resolution,
    }, 'gm_tool', timestamp);
  } else if (action === 'activate' && trigger.beastKind === 'compulsion') {
    const effect = activateBeastState(db, campaignId, trigger, input, timestamp);
    insertBeastEvent(db, campaignId, 'beast_trigger_activated', `${trigger.actor}: ${effect.name} activated.`, {
      triggerId: trigger.id,
      actorEntityId: trigger.actorEntityId,
      actor: trigger.actor,
      beastKind: trigger.beastKind,
      effectId: effect.id,
      effectName: effect.name,
      compulsionKey: effect.metadata.selectionKey,
    }, 'rules', timestamp);
  } else if (action === 'succumb' && trigger.beastKind === 'frenzy') {
    const effect = activateBeastState(db, campaignId, trigger, input, timestamp);
    insertBeastEvent(db, campaignId, 'beast_trigger_activated', `${trigger.actor}: ${effect.name} activated without a resistance roll.`, {
      triggerId: trigger.id,
      actorEntityId: trigger.actorEntityId,
      actor: trigger.actor,
      beastKind: trigger.beastKind,
      effectId: effect.id,
      effectName: effect.name,
      frenzyType: trigger.frenzyType,
      voluntarilySuccumbed: true,
    }, 'rules', timestamp);
  } else if (action === 'resist' && trigger.beastKind === 'frenzy') {
    const state = getCampaignState(campaignId);
    if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before resisting frenzy.');
    const campaign = createPausedRoll({
      campaignId,
      playerMessageId: null,
      provider: null,
      prompt: null,
      sceneIndex: null,
      setupNarration: `${trigger.actor} resists ${trigger.frenzyType} frenzy. Roll ${trigger.poolDice} regular dice at Difficulty ${trigger.difficulty}; Hunger dice are not used for this resistance test.`,
      request: {
        actorEntityId: trigger.actorEntityId,
        label: `${trigger.frenzyType} frenzy resistance`,
        poolDescription: trigger.poolDescription,
        baseDice: trigger.poolDice,
        normalDice: trigger.poolDice,
        hungerDice: 0,
        difficulty: trigger.difficulty,
      },
      activation: {
        kind: 'beast_frenzy_resistance',
        beastTriggerId: trigger.id,
        actor: trigger.actor,
        frenzyType: trigger.frenzyType,
      },
    });
    insertBeastEvent(db, campaignId, 'beast_resistance_requested', `${trigger.actor}: frenzy resistance requested.`, {
      triggerId: trigger.id,
      actorEntityId: trigger.actorEntityId,
      actor: trigger.actor,
      beastKind: trigger.beastKind,
      frenzyType: trigger.frenzyType,
      poolDice: trigger.poolDice,
      difficulty: trigger.difficulty,
      rollRequestId: campaign.world.pendingRoll.id,
    }, 'rules', timestamp);
  } else {
    throw new Error('Choose a valid resolution for this Beast trigger.');
  }
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function resolveBeastResistanceRoll(campaignId, triggerId, result) {
  const db = getDatabase();
  const trigger = beastTriggerById(db, campaignId, triggerId);
  if (!trigger || trigger.status !== 'resistance_pending' || trigger.beastKind !== 'frenzy') {
    throw new Error('Frenzy resistance trigger is not awaiting a result.');
  }
  const timestamp = now();
  const resisted = Boolean(result?.success);
  const effect = resisted ? null : activateBeastState(db, campaignId, trigger, {}, timestamp);
  insertBeastEvent(db, campaignId, 'beast_resistance_resolved', `${trigger.actor}: frenzy ${resisted ? 'resisted' : 'activated'}.`, {
    triggerId: trigger.id,
    actorEntityId: trigger.actorEntityId,
    actor: trigger.actor,
    beastKind: trigger.beastKind,
    frenzyType: trigger.frenzyType,
    resisted,
    result,
    effectId: effect?.id || null,
    effectName: effect?.name || null,
  }, 'rules', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

function insertConflictEvent(db, campaignId, type, summary, payload, provenance = 'rules', timestamp = now()) {
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, ?, ?)`)
    .run(randomUUID(), campaignId, campaignId, type, summary, JSON.stringify(payload), provenance, timestamp);
}

function conflictActor(db, campaignId, actorId) {
  return db.prepare(`SELECT * FROM entities
    WHERE campaign_id = ? AND id = ? AND type IN ('player-character', 'npc', 'scene-actor')`)
    .get(campaignId, actorId);
}

function initiativeForActor(db, campaignId, actor, configuration, override) {
  const manual = Number(override);
  if (override !== '' && override !== null && override !== undefined && Number.isInteger(manual) && manual >= -20 && manual <= 40) {
    return { value: manual, source: 'storyteller' };
  }
  const traitNames = configuration?.initiative?.traits || [];
  const traits = getCharacterTraitMap(db, campaignId, actor.id);
  const chosen = traitNames.map(name => traits.get(normalizeTraitName(name))).filter(Boolean);
  if (chosen.length === traitNames.length && chosen.length > 0) {
    return {
      value: chosen.reduce((total, trait) => total + trait.value, 0),
      source: configuration.initiative.label || traitNames.join(' + '),
    };
  }
  return { value: 0, source: 'default; no complete initiative pool on sheet' };
}

function prepareConflictSideRoll(db, campaignId, actor, input = {}, fallbackLabel = 'Conflict pool') {
  if (input.attribute && input.skill) {
    return resolveRollBuilderInput(db, campaignId, { ...input, actorId: actor.id, difficulty: null });
  }
  const poolDice = Number(input.poolDice);
  const poolLabel = compactString(input.poolLabel || input.label || fallbackLabel, 120);
  if (!Number.isInteger(poolDice) || poolDice < 1 || poolDice > 20 || poolLabel.length < 3) {
    throw new Error(`${actor.name}'s conflict side requires an Attribute + Skill or a named pool from 1 to 20 dice.`);
  }
  const effectEvaluation = applyCharacterEffectsToPool(db, campaignId, actor.id, poolLabel, poolDice);
  const hunger = getCharacterHunger(db, campaignId, actor.id);
  const derived = deriveRollDiceFromHunger(db, campaignId, effectEvaluation.totalDice, hunger);
  return {
    actorEntityId: actor.id,
    actor: actor.name,
    actorType: actor.type,
    label: compactString(input.label, 120) || fallbackLabel,
    poolDescription: `${poolLabel} (${poolDice}${effectEvaluation.totalModifier ? ` ${effectModifierDescription(effectEvaluation)}` : ''} = ${effectEvaluation.totalDice})`,
    totalDice: effectEvaluation.totalDice,
    normalDice: derived.normalDice,
    hungerDice: derived.hungerDice,
    difficulty: null,
    baseDice: poolDice,
    effectSnapshot: effectEvaluation.effectSnapshot,
  };
}

function conflictById(db, campaignId, conflictId) {
  return conflictHistory(db, campaignId).find(conflict => conflict.id === conflictId) || null;
}

function createConflictPendingRoll(campaignId, check, side, request) {
  return createPausedRoll({
    campaignId,
    playerMessageId: null,
    provider: null,
    prompt: null,
    sceneIndex: null,
    setupNarration: `${request.actor}: roll ${request.poolDescription} for ${check.actionLabel}. This is one side of an opposed conflict check.`,
    request,
    activation: {
      kind: 'conflict_opposed_check',
      conflictId: check.conflictId,
      checkId: check.id,
      side,
      actor: request.actor,
    },
  });
}

function insertConflictSideResult(db, campaignId, check, side, result, ownership, timestamp = now()) {
  const actor = side === 'actor' ? check.actor : check.target;
  insertConflictEvent(db, campaignId, 'conflict_check_side_resolved', `${actor}: ${result.successes} successes in ${check.actionLabel}.`, {
    conflictId: check.conflictId,
    checkId: check.id,
    side,
    actor,
    result,
    ownership,
  }, 'rules', timestamp);
}

function progressConflictCheck(db, campaignId, conflictId, checkId) {
  let conflict = conflictById(db, campaignId, conflictId);
  let check = conflict?.checks.find(item => item.id === checkId);
  if (!conflict || conflict.status !== 'active' || !check || check.status !== 'pending') {
    throw new Error('Conflict check is not awaiting resolution.');
  }
  const system = getCampaignGameSystem(db, campaignId);
  for (const side of ['actor', 'target']) {
    if (check.results?.[side]) continue;
    const request = side === 'actor' ? check.actorRequest : check.targetRequest;
    if (request.actorType === 'player-character') {
      createConflictPendingRoll(campaignId, check, side, request);
      return getCampaignState(campaignId);
    }
    const result = system.dice.resolveRoll({
      normalDice: rollServerDice(request.normalDice),
      hungerDice: rollServerDice(request.hungerDice),
      difficulty: null,
    });
    recordRoll({
      campaignId,
      label: request.label,
      poolDescription: request.poolDescription,
      result,
      ownership: 'server',
      actorName: request.actor,
      baseDice: request.baseDice,
      effectSnapshot: request.effectSnapshot,
    });
    insertConflictSideResult(db, campaignId, check, side, result, 'server');
    conflict = conflictById(db, campaignId, conflictId);
    check = conflict.checks.find(item => item.id === checkId);
  }
  const resolution = system.conflict.resolveOpposed({
    actorResult: check.results.actor,
    targetResult: check.results.target,
    actorBonus: check.actorBonus,
    targetBonus: check.targetBonus,
    mutual: check.mutual,
  });
  const damageSuggestions = resolution.damageSuggestions.map((suggestion, index) => {
    const recipientActorId = suggestion.recipientSide === 'actor' ? check.actorEntityId : check.targetEntityId;
    const recipient = suggestion.recipientSide === 'actor' ? check.actor : check.target;
    const sourceActorId = suggestion.sourceSide === 'actor' ? check.actorEntityId : check.targetEntityId;
    const source = suggestion.sourceSide === 'actor' ? check.actor : check.target;
    return {
      ...suggestion,
      id: `${check.id}:damage:${index + 1}`,
      recipientActorId,
      recipient,
      sourceActorId,
      source,
      tracker: check.tracker,
      damageType: check.damageType,
    };
  });
  const winner = resolution.winnerSide === 'actor' ? check.actor : resolution.winnerSide === 'target' ? check.target : '';
  const timestamp = now();
  insertConflictEvent(db, campaignId, 'conflict_check_resolved', `${check.actor} vs ${check.target}: ${resolution.result === 'tie' ? 'tie' : `${winner} wins by ${resolution.margin}`}.`, {
    conflictId,
    checkId,
    actor: check.actor,
    target: check.target,
    actorResult: check.results.actor,
    targetResult: check.results.target,
    winner,
    ...resolution,
    damageSuggestions,
  }, 'rules', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function createConflict(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll || state.world.pendingBeastTriggers?.length) throw new Error('Resolve pending mechanics before beginning a conflict.');
  if (activeConflict(db, campaignId)) throw new Error('End the active conflict before beginning another.');
  const system = getCampaignGameSystem(db, campaignId);
  if (!system.conflict?.prepare) throw new Error('This game system does not support compact conflicts.');
  const prepared = system.conflict.prepare(input);
  const participantInputs = Array.isArray(input.participants) ? input.participants : [];
  const uniqueIds = [...new Set(participantInputs.map(item => item.actorId).filter(Boolean))];
  const maxParticipants = system.conflict.configuration?.maxParticipants || 12;
  if (uniqueIds.length < 2 || uniqueIds.length > maxParticipants) throw new Error(`Conflict requires 2 to ${maxParticipants} unique participants.`);
  const participants = uniqueIds.map(actorId => {
    const actor = conflictActor(db, campaignId, actorId);
    if (!actor) throw new Error('Every conflict participant must be a known character or scene actor.');
    const inputParticipant = participantInputs.find(item => item.actorId === actorId) || {};
    const initiative = initiativeForActor(db, campaignId, actor, system.conflict.configuration, inputParticipant.initiative);
    return {
      actorEntityId: actor.id,
      actor: actor.name,
      actorType: actor.type,
      initiative: initiative.value,
      initiativeSource: initiative.source,
    };
  }).sort((left, right) => right.initiative - left.initiative
    || Number(right.actorType === 'player-character') - Number(left.actorType === 'player-character')
    || left.actor.localeCompare(right.actor));
  const timestamp = now();
  const conflictId = randomUUID();
  insertConflictEvent(db, campaignId, 'conflict_started', `${prepared.title} began.`, {
    conflictId,
    ...prepared,
    participants,
  }, 'gm_tool', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function requestConflictOpposedCheck(campaignId, conflictId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before another conflict check.');
  const conflict = conflictById(db, campaignId, conflictId);
  if (!conflict || conflict.status !== 'active') throw new Error('Active conflict not found.');
  if (conflict.checks.some(check => check.status === 'pending')) throw new Error('Resolve the pending opposed check first.');
  const currentParticipant = conflict.participants[conflict.activeIndex];
  const actorId = input.actorId || currentParticipant?.actorEntityId;
  if (actorId !== currentParticipant?.actorEntityId) throw new Error(`${currentParticipant?.actor || 'The current participant'} acts next in the initiative order.`);
  const targetId = input.targetId;
  const actor = conflictActor(db, campaignId, actorId);
  const target = conflictActor(db, campaignId, targetId);
  if (!actor || !target || actor.id === target.id || !conflict.participants.some(item => item.actorEntityId === target.id)) {
    throw new Error('Opposed check requires two different participants in the active conflict.');
  }
  const actionLabel = compactString(input.actionLabel, 160);
  if (actionLabel.length < 3) throw new Error('Opposed check requires a short action description.');
  const actorRequest = prepareConflictSideRoll(db, campaignId, actor, input.actorRoll, `${actor.name}: ${actionLabel}`);
  const targetRequest = prepareConflictSideRoll(db, campaignId, target, input.targetRoll, `${target.name}: oppose ${actionLabel}`);
  const tracker = input.tracker === 'willpower' ? 'willpower' : input.tracker === 'health' ? 'health' : conflict.defaultTracker;
  const damageType = input.damageType === 'aggravated' ? 'aggravated' : 'superficial';
  const actorBonus = Number(input.actorBonus || 0);
  const targetBonus = Number(input.targetBonus || 0);
  if (![actorBonus, targetBonus].every(value => Number.isInteger(value) && value >= 0 && value <= 10)) throw new Error('Conflict damage bonuses must be whole numbers from 0 to 10.');
  const checkId = randomUUID();
  const timestamp = now();
  insertConflictEvent(db, campaignId, 'conflict_check_requested', `${actor.name} opposes ${target.name}: ${actionLabel}.`, {
    conflictId,
    checkId,
    round: conflict.round,
    activeIndex: conflict.activeIndex,
    actionLabel,
    actorEntityId: actor.id,
    actor: actor.name,
    targetEntityId: target.id,
    target: target.name,
    actorRequest,
    targetRequest,
    mutual: input.mutual !== false,
    tracker,
    damageType,
    actorBonus,
    targetBonus,
  }, 'gm_tool', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return progressConflictCheck(db, campaignId, conflictId, checkId);
}

export function resolveConflictOpposedRoll(campaignId, conflictId, checkId, side, result) {
  const db = getDatabase();
  const conflict = conflictById(db, campaignId, conflictId);
  const check = conflict?.checks.find(item => item.id === checkId);
  if (!conflict || conflict.status !== 'active' || !check || check.status !== 'pending' || !['actor', 'target'].includes(side) || check.results?.[side]) {
    throw new Error('Conflict roll is not awaiting this result.');
  }
  insertConflictSideResult(db, campaignId, check, side, result, 'player_physical');
  return progressConflictCheck(db, campaignId, conflictId, checkId);
}

export function resolveConflictDamage(campaignId, conflictId, checkId, suggestionId, input = {}) {
  let db = getDatabase();
  const conflict = conflictById(db, campaignId, conflictId);
  const check = conflict?.checks.find(item => item.id === checkId);
  const suggestion = check?.damageSuggestions?.find(item => item.id === suggestionId);
  if (!conflict || conflict.status !== 'active' || !check || check.status !== 'resolved' || !suggestion || suggestion.status !== 'pending') {
    throw new Error('Conflict damage suggestion is not awaiting a decision.');
  }
  const action = input.action === 'waive' ? 'waive' : 'apply';
  const reason = compactString(input.reason, 500);
  if (action === 'waive') {
    if (reason.length < 3) throw new Error('Waiving conflict damage requires a short reason.');
    const timestamp = now();
    insertConflictEvent(db, campaignId, 'conflict_damage_waived', `${suggestion.recipient}: suggested conflict damage waived.`, {
      conflictId,
      checkId,
      suggestionId,
      actorEntityId: suggestion.recipientActorId,
      actor: suggestion.recipient,
      reason,
    }, 'gm_tool', timestamp);
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
    return getCampaignState(campaignId);
  }
  const amount = input.amount === undefined || input.amount === '' ? suggestion.rawDamage : Number(input.amount);
  if (!Number.isInteger(amount) || amount < 1 || amount > 20) throw new Error('Applied conflict damage must be a whole number from 1 to 20.');
  const source = reason || `${check.actor} vs ${check.target}: ${check.actionLabel}`;
  applyCharacterDamage(campaignId, {
    actorId: suggestion.recipientActorId,
    tracker: input.tracker || suggestion.tracker,
    damageType: input.damageType || suggestion.damageType,
    amount,
    halveSuperficial: input.halveSuperficial !== false,
    reason: source,
  });
  db = getDatabase();
  const timestamp = now();
  insertConflictEvent(db, campaignId, 'conflict_damage_applied', `${suggestion.recipient}: conflict damage applied.`, {
    conflictId,
    checkId,
    suggestionId,
    actorEntityId: suggestion.recipientActorId,
    actor: suggestion.recipient,
    source: suggestion.source,
    amount,
    tracker: input.tracker || suggestion.tracker,
    damageType: input.damageType || suggestion.damageType,
    reason: source,
  }, 'rules', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

function assertConflictReadyToMove(conflict) {
  if (conflict.checks.some(check => check.status === 'pending')) throw new Error('Resolve the pending opposed check first.');
  if (conflict.checks.some(check => check.damageSuggestions?.some(item => item.status === 'pending'))) {
    throw new Error('Apply or waive all suggested conflict damage first.');
  }
}

export function advanceConflictTurn(campaignId, conflictId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before advancing initiative.');
  const conflict = conflictById(db, campaignId, conflictId);
  if (!conflict || conflict.status !== 'active') throw new Error('Active conflict not found.');
  assertConflictReadyToMove(conflict);
  let activeIndex = conflict.activeIndex + 1;
  let round = conflict.round;
  if (activeIndex >= conflict.participants.length) {
    activeIndex = 0;
    round += 1;
  }
  const activeActor = conflict.participants[activeIndex]?.actor || '';
  const note = compactString(input.note, 300);
  const timestamp = now();
  insertConflictEvent(db, campaignId, 'conflict_turn_advanced', `${conflict.title}: round ${round}, ${activeActor} acts next.`, {
    conflictId,
    round,
    activeIndex,
    activeActor,
    note,
  }, 'gm_tool', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function endConflict(campaignId, conflictId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before ending the conflict.');
  const conflict = conflictById(db, campaignId, conflictId);
  if (!conflict || conflict.status !== 'active') throw new Error('Active conflict not found.');
  assertConflictReadyToMove(conflict);
  const outcomes = new Set(['victory', 'defeat', 'truce', 'withdrawal', 'interrupted', 'other']);
  const outcome = outcomes.has(input.outcome) ? input.outcome : '';
  const consequences = compactString(input.consequences, 800);
  if (!outcome || consequences.length < 3) throw new Error('Ending a conflict requires an outcome and a concrete scene consequence.');
  const timestamp = now();
  insertConflictEvent(db, campaignId, 'conflict_ended', `${conflict.title} ended: ${outcome}.`, {
    conflictId,
    title: conflict.title,
    outcome,
    consequences,
    rounds: conflict.round,
  }, 'gm_tool', timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function applyCharacterDamage(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before applying damage.');
  const actor = recoveryActor(db, campaignId, input);
  if (!actor) throw new Error('Damage requires a known actor.');
  const reason = compactString(input.reason || input.source, 500);
  if (reason.length < 3) throw new Error('Damage requires a short source or reason for the audit trail.');

  const gameSystem = getCampaignGameSystem(db, campaignId);
  const prepared = gameSystem.damage.prepare(input);
  const before = getCharacterResourceState(db, campaignId, actor.id);
  const result = gameSystem.damage.apply(
    before,
    prepared,
    getCharacterResourceLimits(db, campaignId, actor.id),
  );
  const timestamp = now();
  writeCharacterResourceState(db, campaignId, actor.id, result.after, timestamp);
  const trackerLabel = prepared.tracker === 'willpower' ? 'Willpower' : 'Health';
  const conversionSummary = result.convertedToAggravated
    ? `; ${result.convertedToAggravated} superficial converted to aggravated`
    : '';
  const overflowSummary = result.overflow ? `; ${result.overflow} overflowed the full tracker` : '';
  const summary = `${actor.name} marked ${prepared.markedDamage} ${prepared.damageType} ${trackerLabel} damage from ${reason}${conversionSummary}${overflowSummary}.`;
  const payload = {
    actorEntityId: actor.id,
    actor: actor.name,
    tracker: prepared.tracker,
    damageType: prepared.damageType,
    rawDamage: prepared.rawDamage,
    markedDamage: prepared.markedDamage,
    halveSuperficial: prepared.halveSuperficial,
    markedInEmptyBoxes: result.markedInEmptyBoxes,
    convertedToAggravated: result.convertedToAggravated,
    overflow: result.overflow,
    impairedBefore: result.impairedBefore,
    impairedAfter: result.impairedAfter,
    aggravatedTrackFull: result.aggravatedTrackFull,
    reason,
    visibility: input.visibility === 'gm' ? 'gm' : 'player',
    before,
    after: result.after,
  };
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'character_damage_applied', ?, ?, 'rules', ?)`)
    .run(randomUUID(), campaignId, campaignId, summary, JSON.stringify(payload), timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function recoverCharacterWillpower(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before recovering Willpower.');
  const actor = recoveryActor(db, campaignId, input);
  if (!actor) throw new Error('Willpower recovery requires a known actor.');
  const kind = compactString(input.kind, 80);
  if (!['session_willpower', 'desire_willpower', 'ambition_willpower'].includes(kind)) {
    throw new Error('Choose a supported Willpower recovery procedure.');
  }
  const recoveryState = getCharacterRecoveryState(db, campaignId, actor.id, {
    currentTime: state.world.currentTime,
    sessionId: state.activeSession.id,
  });
  const option = recoveryState.options.find(item => item.kind === kind);
  if (!option) throw new Error('This game system does not support that recovery procedure.');
  if (!option.available) throw new Error(option.unavailableReason || 'That recovery procedure is not currently available.');
  const reason = compactString(input.reason, 500);
  if (option.requiresReason && reason.length < 3) {
    throw new Error(`${option.label} requires a short Storyteller note confirming what happened.`);
  }
  const timestamp = now();
  const before = getCharacterResourceState(db, campaignId, actor.id);
  const after = getCampaignGameSystem(db, campaignId).recovery.apply(
    before,
    option,
    getCharacterResourceLimits(db, campaignId, actor.id),
  );
  writeCharacterResourceState(db, campaignId, actor.id, after, timestamp);
  const resourceLabel = option.resource === 'aggravatedWillpower' ? 'aggravated Willpower' : 'superficial Willpower';
  const summary = `${actor.name} recovered ${option.amount} ${resourceLabel} damage through ${option.label}.`;
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'willpower_recovered', ?, ?, 'rules', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      summary,
      JSON.stringify({
        actorEntityId: actor.id,
        actor: actor.name,
        kind,
        label: option.label,
        amount: option.amount,
        resource: option.resource,
        reason,
        sessionId: state.activeSession.id,
        before,
        after,
      }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function createMendAggravatedHealthRequest(campaignId, input = {}) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) throw new Error('Resolve the pending physical request before mending aggravated Health.');
  const actor = recoveryActor(db, campaignId, input);
  if (!actor) throw new Error('Mending requires a known actor.');
  const recoveryState = getCharacterRecoveryState(db, campaignId, actor.id, {
    currentTime: state.world.currentTime,
    sessionId: state.activeSession.id,
  });
  const option = recoveryState.options.find(item => item.kind === 'aggravated_health');
  if (!option) throw new Error('This game system does not support aggravated Health mending.');
  if (!option.available) throw new Error(option.unavailableReason || 'Aggravated Health mending is not currently available.');
  return createPausedRouseCheck({
    campaignId,
    playerMessageId: null,
    provider: null,
    prompt: null,
    sceneIndex: null,
    setupNarration: `${actor.name} begins mending one aggravated Health damage at nightfall. Resolve three Rouse checks; the damage is mended after the third check.`,
    request: {
      actor: actor.name,
      label: 'Mend aggravated Health',
      reason: 'Mending one aggravated Health damage at nightfall requires three Rouse checks.',
    },
    activation: {
      kind: 'mend_aggravated_health',
      actor: actor.name,
      actorEntityId: actor.id,
      name: 'Mend aggravated Health',
      rouseChecks: option.rouseChecks || 3,
      rouseResolved: 0,
      healAggravatedHealth: option.amount,
      sessionId: state.activeSession.id,
      nightKey: recoveryState.nightKey,
    },
  });
}

export function applyMendAggravatedHealth(campaignId, actorName, input = {}) {
  const db = getDatabase();
  const actorEntityId = input.actorEntityId || findEntityId(db, campaignId, actorName);
  if (!actorEntityId) throw new Error('Mending actor not found.');
  const sessionId = input.sessionId || getActiveSessionId(db, campaignId);
  const nightKey = input.nightKey || campaignNightKey(
    db.prepare('SELECT current_time FROM campaign_worlds WHERE campaign_id = ?').get(campaignId)?.current_time,
  );
  const alreadyUsed = db.prepare(`SELECT payload_json FROM events
    WHERE campaign_id = ? AND type = 'aggravated_health_mended'
    ORDER BY created_at DESC`).all(campaignId).some(row => {
    const payload = parseJsonObject(row.payload_json);
    return payload.actorEntityId === actorEntityId
      && payload.kind === 'aggravated_health'
      && payload.nightKey === nightKey;
  });
  if (alreadyUsed) throw new Error('This character has already mended aggravated Health this night.');
  const before = getCharacterResourceState(db, campaignId, actorEntityId);
  if (before.aggravatedHealth <= 0) throw new Error(`${actorName} has no aggravated Health damage to mend.`);
  const timestamp = now();
  const option = {
    kind: 'aggravated_health',
    resource: 'aggravatedHealth',
    amount: Math.min(before.aggravatedHealth, Math.max(1, Number(input.amount) || 1)),
  };
  const after = getCampaignGameSystem(db, campaignId).recovery.apply(
    before,
    option,
    getCharacterResourceLimits(db, campaignId, actorEntityId),
  );
  writeCharacterResourceState(db, campaignId, actorEntityId, after, timestamp);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'aggravated_health_mended', ?, ?, 'rules', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${actorName} mended ${option.amount} aggravated Health damage after three Rouse checks.`,
      JSON.stringify({
        actorEntityId,
        actor: actorName,
        kind: option.kind,
        amount: option.amount,
        rouseChecks: 3,
        sessionId,
        nightKey,
        before,
        after,
      }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function createPausedRouseCheck({ campaignId, playerMessageId, provider, prompt, sceneIndex, setupNarration = '', request, activation = null }) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  const actorName = compactString(request?.actor || primaryPlayerName(db, campaignId), 120);
  const actorEntityId = findEntityId(db, campaignId, actorName);
  if (!actorEntityId) throw new Error('Rouse check actor not found.');
  const label = compactString(request?.label, 120) || 'Rouse check';
  const reason = compactString(request?.reason, 160) || 'Explicit V5 mechanic requires a Rouse check.';
  const timestamp = now();
  const pendingForTurn = playerMessageId
    ? db.prepare(`
        SELECT player_message_id FROM roll_requests
        WHERE campaign_id = ? AND status = 'pending' AND player_message_id = ?`).get(campaignId, playerMessageId)
    : null;
  if (!pendingForTurn) {
    db.prepare(`UPDATE roll_requests SET status = 'superseded', resolved_at = ? WHERE campaign_id = ? AND status = 'pending'`).run(timestamp, campaignId);
  }
  db.prepare(`INSERT INTO roll_requests
    (id, campaign_id, session_id, actor_entity_id, player_message_id, provider, prompt, scene_index,
     setup_narration, activation_json, request_kind, label, pool_description, base_dice,
     effect_snapshot_json, normal_dice, hunger_dice, difficulty, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rouse_check', ?, ?, 1, '[]', 1, 0, NULL, ?)`)
    .run(randomUUID(), campaignId, state.activeSession.id, actorEntityId, playerMessageId, provider, prompt, sceneIndex,
      setupNarration, JSON.stringify(activation || {}), label, reason, timestamp);
  return getCampaignState(campaignId);
}

export function getPendingRollRequest(campaignId, rollRequestId) {
  const db = getDatabase();
  return db.prepare(`SELECT rr.*, e.name AS actor_name
    FROM roll_requests rr
    JOIN entities e ON e.id = rr.actor_entity_id
    WHERE rr.id = ? AND rr.campaign_id = ? AND rr.status = 'pending'`).get(rollRequestId, campaignId);
}

export function updatePlayerState(campaignId, changes) {
  return updateCharacterSheetState(campaignId, primaryPlayerName(getDatabase(), campaignId), changes);
}

export function updateCharacterSheetState(campaignId, actorIdOrName, changes = {}) {
  const db = getDatabase();
  const entity = db.prepare('SELECT * FROM entities WHERE campaign_id = ? AND (id = ? OR lower(name) = lower(?))')
    .get(campaignId, actorIdOrName, actorIdOrName);
  if (!entity) throw new Error('Character not found.');
  const importedSheet = db.prepare('SELECT entity_id FROM character_sheets WHERE campaign_id = ? AND entity_id = ?')
    .get(campaignId, entity.id);
  if (!importedSheet && entity.type !== 'player-character') {
    throw new Error('Only imported character sheets can be edited here.');
  }
  const allowed = ['hunger', 'superficialHealth', 'aggravatedHealth', 'superficialWillpower', 'aggravatedWillpower'];
  const values = Object.fromEntries(allowed.map(key => [key, changes[key]]).filter(([key, value]) => Number.isInteger(value) && value >= 0 && (key !== 'hunger' || value <= 5)));
  const current = db.prepare('SELECT * FROM character_states WHERE campaign_id = ? AND entity_id = ?').get(campaignId, entity.id);
  const next = clampCharacterResources(db, campaignId, entity.id, {
    hunger: values.hunger ?? current?.hunger ?? 1,
    superficialHealth: values.superficialHealth ?? current?.superficial_health ?? 0,
    aggravatedHealth: values.aggravatedHealth ?? current?.aggravated_health ?? 0,
    superficialWillpower: values.superficialWillpower ?? current?.superficial_willpower ?? 0,
    aggravatedWillpower: values.aggravatedWillpower ?? current?.aggravated_willpower ?? 0,
  });
  db.prepare(`INSERT INTO character_states
    (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
    .run(campaignId, entity.id, next.hunger, next.superficialHealth, next.aggravatedHealth, next.superficialWillpower, next.aggravatedWillpower, now());

  const metadataChanges = {};
  for (const field of ['humanity', 'stains', 'experience']) {
    if (changes[field] === undefined) continue;
    const value = Number(changes[field]);
    if (!Number.isInteger(value) || value < 0) continue;
    if (field === 'humanity' && value > 10) continue;
    if (field === 'stains' && value > 10) continue;
    metadataChanges[field] = value;
  }
  for (const field of ['ambition', 'desire', 'notes', 'sessionNotes']) {
    if (changes[field] === undefined) continue;
    metadataChanges[field] = compactString(changes[field], field === 'notes' || field === 'sessionNotes' ? 4000 : 500);
  }
  if (Object.keys(metadataChanges).length) {
    const metadata = parseJsonObject(entity.metadata_json);
    db.prepare('UPDATE entities SET metadata_json = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
      .run(JSON.stringify({ ...metadata, ...metadataChanges }), now(), entity.id, campaignId);
  }
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'character_sheet_updated', ?, ?, 'manual_sheet_edit', ?)`)
    .run(randomUUID(), campaignId, campaignId, `Updated character sheet state for ${entity.name}.`, JSON.stringify({
      entityId: entity.id,
      name: entity.name,
      resources: next,
      metadataChanges,
    }), now());
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(now(), campaignId);
  return getCampaignState(campaignId);
}

export function importCharacterSheet(campaignId, sheet) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  ensureWorldSeed(db, campaignId);
  if (!sheet || typeof sheet !== 'object' || Array.isArray(sheet)) {
    throw new Error('Character sheet must be a JSON object.');
  }
  const characterName = compactString(sheet.name, 120);
  if (!characterName) throw new Error('Character sheet must include a name.');
  const attributes = validateTraitObject(sheet.attributes, 'attributes');
  const skills = validateTraitObject(sheet.skills, 'skills');
  const disciplines = maxDisciplineLevels(db, campaignId, sheet);
  const timestamp = now();

  let entityId = findEntityId(db, campaignId, characterName);
  if (!entityId) {
    entityId = randomUUID();
    db.prepare(`INSERT INTO entities
      (id, campaign_id, type, name, slug, metadata_json, source, created_at, updated_at)
      VALUES (?, ?, 'npc', ?, ?, '{}', 'character_sheet', ?, ?)`)
      .run(entityId, campaignId, characterName, slugify(characterName), timestamp, timestamp);
  }

  const existingEntity = db.prepare('SELECT metadata_json FROM entities WHERE id = ? AND campaign_id = ?').get(entityId, campaignId);
  const existingMetadata = parseJsonObject(existingEntity?.metadata_json);
  const sheetMetadata = {
    ...existingMetadata,
    sheetImported: true,
    description: sheet.description || existingMetadata.description || '',
    sire: sheet.sire || existingMetadata.sire || '',
    player: sheet.player || existingMetadata.player || '',
    chronicle: sheet.chronicle || existingMetadata.chronicle || '',
    sect: sheet.sect || existingMetadata.sect || '',
    clan: sheet.clan || existingMetadata.clan || '',
    clanBane: sheet.clanBane || existingMetadata.clanBane || '',
    predatorType: sheet.predatorType || existingMetadata.predatorType || null,
    touchstones: Array.isArray(sheet.touchstones) ? sheet.touchstones : existingMetadata.touchstones || [],
    ambition: sheet.ambition || existingMetadata.ambition || '',
    desire: sheet.desire || existingMetadata.desire || '',
    merits: Array.isArray(sheet.merits) ? sheet.merits : existingMetadata.merits || [],
    flaws: Array.isArray(sheet.flaws) ? sheet.flaws : existingMetadata.flaws || [],
    notes: sheet.notes || existingMetadata.notes || '',
    generation: Number.isInteger(sheet.generation) ? sheet.generation : existingMetadata.generation ?? null,
    bloodPotency: Number.isInteger(sheet.bloodPotency) ? sheet.bloodPotency : existingMetadata.bloodPotency ?? null,
    maxHealth: Number.isInteger(sheet.maxHealth) ? sheet.maxHealth : existingMetadata.maxHealth ?? null,
    maxWillpower: Number.isInteger(sheet.willpower) ? sheet.willpower : existingMetadata.maxWillpower ?? null,
    humanity: Number.isInteger(sheet.humanity) ? sheet.humanity : existingMetadata.humanity ?? null,
    stains: Number.isInteger(sheet.stains) ? sheet.stains : existingMetadata.stains ?? 0,
    experience: Number.isInteger(sheet.experience) ? sheet.experience : existingMetadata.experience ?? null,
    skillSpecialties: Array.isArray(sheet.skillSpecialties) ? sheet.skillSpecialties : existingMetadata.skillSpecialties || [],
    availableDisciplineNames: Array.isArray(sheet.availableDisciplineNames) ? sheet.availableDisciplineNames : existingMetadata.availableDisciplineNames || [],
    disciplines: Array.isArray(sheet.disciplines) ? sheet.disciplines : existingMetadata.disciplines || [],
    rituals: Array.isArray(sheet.rituals) ? sheet.rituals : existingMetadata.rituals || [],
    ceremonies: Array.isArray(sheet.ceremonies) ? sheet.ceremonies : existingMetadata.ceremonies || [],
    customDisciplines: sheet.customDisciplines && typeof sheet.customDisciplines === 'object' ? sheet.customDisciplines : existingMetadata.customDisciplines || {},
    sheetVersion: Number.isInteger(sheet.version) ? sheet.version : existingMetadata.sheetVersion ?? null,
    characterVersion: Number.isInteger(sheet.characterVersion) ? sheet.characterVersion : existingMetadata.characterVersion ?? null,
    sessionNotes: sheet.sessionNotes || existingMetadata.sessionNotes || '',
    sheetImportedAt: timestamp,
  };
  db.prepare('UPDATE entities SET name = ?, slug = ?, metadata_json = ?, source = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
    .run(characterName, slugify(characterName), JSON.stringify(sheetMetadata), 'character_sheet', timestamp, entityId, campaignId);

  db.prepare('DELETE FROM character_traits WHERE campaign_id = ? AND entity_id = ? AND category IN (\'attribute\', \'skill\', \'discipline\')')
    .run(campaignId, entityId);
  const insertTrait = db.prepare(`INSERT INTO character_traits
    (campaign_id, entity_id, category, name, value, source, updated_at)
    VALUES (?, ?, ?, ?, ?, 'character_sheet', ?)`);
  for (const [name, value] of attributes) insertTrait.run(campaignId, entityId, 'attribute', name, value, timestamp);
  for (const [name, value] of skills) insertTrait.run(campaignId, entityId, 'skill', name, value, timestamp);
  for (const [name, value] of disciplines) insertTrait.run(campaignId, entityId, 'discipline', name, value, timestamp);

  const ephemeral = sheet.ephemeral && typeof sheet.ephemeral === 'object' ? sheet.ephemeral : {};
  const current = getCharacterResourceState(db, campaignId, entityId);
  const importedResources = clampCharacterResources(db, campaignId, entityId, {
    hunger: Number.isInteger(ephemeral.hunger) ? ephemeral.hunger : current.hunger,
    superficialHealth: Number.isInteger(ephemeral.superficialDamage) ? ephemeral.superficialDamage : current.superficialHealth,
    aggravatedHealth: Number.isInteger(ephemeral.aggravatedDamage) ? ephemeral.aggravatedDamage : current.aggravatedHealth,
    superficialWillpower: Number.isInteger(ephemeral.superficialWillpowerDamage) ? ephemeral.superficialWillpowerDamage : current.superficialWillpower,
    aggravatedWillpower: Number.isInteger(ephemeral.aggravatedWillpowerDamage) ? ephemeral.aggravatedWillpowerDamage : current.aggravatedWillpower,
  });
  const { hunger, superficialHealth, aggravatedHealth, superficialWillpower, aggravatedWillpower } = importedResources;
  db.prepare(`INSERT INTO character_states
    (campaign_id, entity_id, hunger, superficial_health, aggravated_health, superficial_willpower, aggravated_willpower, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET hunger=excluded.hunger, superficial_health=excluded.superficial_health, aggravated_health=excluded.aggravated_health, superficial_willpower=excluded.superficial_willpower, aggravated_willpower=excluded.aggravated_willpower, updated_at=excluded.updated_at`)
    .run(campaignId, entityId, hunger, superficialHealth, aggravatedHealth, superficialWillpower, aggravatedWillpower, timestamp);

  db.prepare(`INSERT INTO character_sheets
    (campaign_id, entity_id, name, schema_version, character_version, sheet_json, imported_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, entity_id) DO UPDATE SET name=excluded.name, schema_version=excluded.schema_version, character_version=excluded.character_version, sheet_json=excluded.sheet_json, imported_at=excluded.imported_at`)
    .run(campaignId, entityId, characterName, Number.isInteger(sheet.version) ? sheet.version : null, Number.isInteger(sheet.characterVersion) ? sheet.characterVersion : null, JSON.stringify(sheet), timestamp);

  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'character_sheet_imported', ?, ?, 'character_sheet', ?)`)
    .run(randomUUID(), campaignId, campaignId, `Imported character sheet for ${characterName}.`, JSON.stringify({
      entityId,
      name: characterName,
      attributes: attributes.length,
      skills: skills.length,
      disciplines: disciplines.length,
      resourceState: { hunger, superficialHealth, aggravatedHealth, superficialWillpower, aggravatedWillpower },
    }), timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function updateSceneState(campaignId, changes) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  ensureSceneState(db, campaignId);

  const validation = validateWorldUpdates(db, campaignId, [{ type: 'scene_state', ...changes }]);
  if (!validation.accepted.length) {
    throw new Error(validation.rejected[0]?.reason || 'Scene state update is invalid.');
  }

  const update = validation.accepted[0];
  const timestamp = now();
  for (const participant of update.participants || []) {
    upsertSceneActorEntity(db, campaignId, participant.name, timestamp);
  }
  const current = mapSceneState(db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').get(campaignId));
  const changesLocation = Boolean(update.location && normalizeActorName(update.location) !== normalizeActorName(current.location));
  const replacesParticipants = changesLocation;
  const participants = update.participants.length
    ? mergeSceneParticipants(current.participants, update.participants, { replace: replacesParticipants })
    : current.participants;
  const recentBeatSource = changesLocation
    ? (update.recentBeats || [])
    : [...(current.recentBeats || []), ...(update.recentBeats || [])];
  const recentBeats = compactUniqueStringList(recentBeatSource, 6, 220);

  db.prepare(`UPDATE scene_states
    SET location = ?, summary = ?, zones_json = ?, routes_json = ?, participants_json = ?, visible_threats_json = ?, open_questions_json = ?, gm_notes_json = ?, recent_beats_json = ?, provenance = 'gm_override', updated_at = ?
    WHERE campaign_id = ?`)
    .run(
      update.location || current.location,
      update.summary || current.summary,
      JSON.stringify(update.zones.length ? update.zones : current.zones),
      JSON.stringify(update.routes.length ? update.routes : current.routes),
      JSON.stringify(participants),
      JSON.stringify(update.visibleThreats.length ? update.visibleThreats : current.visibleThreats),
      JSON.stringify(update.openQuestions.length ? update.openQuestions : current.openQuestions),
      JSON.stringify(update.gmNotes.length ? update.gmNotes : current.gmNotes),
      JSON.stringify(recentBeats.length ? recentBeats : current.recentBeats),
      timestamp,
      campaignId,
    );

  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_scene_state_override', 'GM updated structured scene state.', ?, 'gm_override', ?)`)
    .run(randomUUID(), campaignId, campaignId, JSON.stringify(update), timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);

  return getCampaignState(campaignId);
}

export function updateActorIntentProfile(campaignId, actorIdOrName, input = {}) {
  const db = getDatabase();
  const entity = db.prepare(`SELECT * FROM entities
    WHERE campaign_id = ? AND (id = ? OR lower(name) = lower(?))
      AND type IN ('player-character', 'npc', 'scene-actor', 'faction')`)
    .get(campaignId, actorIdOrName, actorIdOrName);
  if (!entity) throw new Error('Intent profile requires a known actor, scene actor, player character, or faction.');

  const profile = validateIntentProfileInput(input);
  const timestamp = now();
  const metadata = parseJsonObject(entity.metadata_json);
  db.prepare('UPDATE entities SET metadata_json = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
    .run(JSON.stringify({ ...metadata, intentProfile: profile }), timestamp, entity.id, campaignId);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_intent_profile_updated', ?, ?, 'gm_override', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `GM updated intent profile for ${entity.name}.`,
      JSON.stringify({ actorEntityId: entity.id, actor: entity.name, intentProfile: profile }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function updateRelationshipMemory(campaignId, input = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const visibility = input.visibility === 'player' ? 'player' : 'gm';
  const normalized = normalizeRelationshipMemoryProposal(db, campaignId, input, { visibility });
  if (normalized.rejected) throw new Error(normalized.rejected.reason);
  const memory = normalized.accepted;
  const timestamp = now();
  upsertRelationshipMemoryRecord(db, campaignId, {
    sourceName: memory.source,
    targetName: memory.target,
    currentFeeling: memory.currentFeeling,
    reason: memory.reason,
    scores: memory.scores,
    debts: memory.debts,
    promises: memory.promises,
    leverage: memory.leverage,
    boundaries: memory.boundaries,
    sharedHistory: memory.sharedHistory,
    notes: memory.notes,
    visibility: memory.visibility,
    provenance: 'gm_override',
    timestamp,
  });
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_relationship_memory_override', ?, ?, 'gm_override', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `GM updated ${memory.source}'s relationship memory toward ${memory.target}.`,
      JSON.stringify(memory),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function upsertChroniclePlanningItem(campaignId, input = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const timestamp = now();
  const existing = input.id
    ? db.prepare('SELECT * FROM chronicle_planning_items WHERE id = ? AND campaign_id = ?').get(input.id, campaignId)
    : null;
  if (input.id && !existing) throw new Error('Planning item not found.');
  const item = normalizePlanningItemInput(input, existing || {});
  if (item.parentId) {
    const parent = db.prepare('SELECT id FROM chronicle_planning_items WHERE id = ? AND campaign_id = ?').get(item.parentId, campaignId);
    if (!parent) throw new Error('Planning item parent not found.');
  }
  const id = existing?.id || randomUUID();
  if (existing) {
    db.prepare(`UPDATE chronicle_planning_items
      SET parent_id = ?, kind = ?, title = ?, summary = ?, details = ?, status = ?, importance = ?,
          visibility = ?, requiredness = ?, tone = ?, dramatic_question = ?, tags_json = ?,
          linked_entities_json = ?, secrets_json = ?, clues_json = ?, hooks_json = ?, notes = ?,
          provenance = ?, updated_at = ?, used_at = ?
      WHERE id = ? AND campaign_id = ?`)
      .run(
        item.parentId,
        item.kind,
        item.title,
        item.summary,
        item.details,
        item.status,
        item.importance,
        item.visibility,
        item.requiredness,
        item.tone,
        item.dramaticQuestion,
        JSON.stringify(item.tags),
        JSON.stringify(item.linkedEntities),
        JSON.stringify(item.secrets),
        JSON.stringify(item.clues),
        JSON.stringify(item.hooks),
        item.notes,
        item.provenance,
        timestamp,
        item.usedAt,
        id,
        campaignId,
      );
  } else {
    db.prepare(`INSERT INTO chronicle_planning_items
      (id, campaign_id, parent_id, kind, title, summary, details, status, importance, visibility,
       requiredness, tone, dramatic_question, tags_json, linked_entities_json, secrets_json,
       clues_json, hooks_json, notes, provenance, created_at, updated_at, used_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        id,
        campaignId,
        item.parentId,
        item.kind,
        item.title,
        item.summary,
        item.details,
        item.status,
        item.importance,
        item.visibility,
        item.requiredness,
        item.tone,
        item.dramaticQuestion,
        JSON.stringify(item.tags),
        JSON.stringify(item.linkedEntities),
        JSON.stringify(item.secrets),
        JSON.stringify(item.clues),
        JSON.stringify(item.hooks),
        item.notes,
        item.provenance,
        timestamp,
        timestamp,
        item.usedAt,
      );
  }
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'chronicle_planning_item_upserted', ?, ?, 'gm_planning', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${existing ? 'Updated' : 'Created'} ${item.kind} planning item: ${item.title}.`,
      JSON.stringify({ id, kind: item.kind, title: item.title, status: item.status, visibility: item.visibility }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function upsertCampaignNote(campaignId, input = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const existing = input.id
    ? db.prepare('SELECT * FROM campaign_notes WHERE id = ? AND campaign_id = ?').get(input.id, campaignId)
    : null;
  if (input.id && !existing) throw new Error('Campaign note not found.');
  const title = compactString(input.title ?? existing?.title, 180);
  if (!title) throw new Error('Campaign note needs a title.');
  const body = compactString(input.body ?? existing?.body, 4000);
  const category = CAMPAIGN_NOTE_CATEGORIES.has(input.category) ? input.category : (existing?.category || 'general');
  const visibility = input.visibility === 'player' ? 'player' : 'gm';
  const status = CAMPAIGN_NOTE_STATUSES.has(input.status) ? input.status : (existing?.status || 'active');
  const pinned = input.pinned === undefined ? Boolean(existing?.pinned) : Boolean(input.pinned);
  const relatedEntities = compactUniqueStringList(input.relatedEntities ?? parseJsonArray(existing?.related_entities_json), 20, 120);
  const sessionId = input.sessionId === undefined ? existing?.session_id || null : input.sessionId || null;
  if (sessionId) {
    const session = db.prepare('SELECT id FROM sessions WHERE id = ? AND campaign_id = ?').get(sessionId, campaignId);
    if (!session) throw new Error('Campaign note session was not found.');
  }
  const timestamp = now();
  const archivedAt = status === 'archived' ? (existing?.archived_at || timestamp) : null;
  const id = existing?.id || randomUUID();
  if (existing) {
    db.prepare(`UPDATE campaign_notes
      SET session_id = ?, title = ?, body = ?, category = ?, visibility = ?, status = ?,
          pinned = ?, related_entities_json = ?, updated_at = ?, archived_at = ?
      WHERE id = ? AND campaign_id = ?`)
      .run(sessionId, title, body, category, visibility, status, pinned ? 1 : 0, JSON.stringify(relatedEntities), timestamp, archivedAt, id, campaignId);
  } else {
    db.prepare(`INSERT INTO campaign_notes
      (id, campaign_id, session_id, title, body, category, visibility, status, pinned, related_entities_json, created_at, updated_at, archived_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, campaignId, sessionId, title, body, category, visibility, status, pinned ? 1 : 0, JSON.stringify(relatedEntities), timestamp, timestamp, archivedAt);
  }
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'campaign_note_upserted', ?, ?, 'gm_notes', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${existing ? 'Updated' : 'Created'} ${visibility} campaign note: ${title}.`,
      JSON.stringify({ id, title, category, visibility, status, pinned, relatedEntities }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function createCharacterProgressionRecord(campaignId, input = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const actorIdOrName = compactString(input.actorId || input.actorName, 160);
  const entity = db.prepare(`SELECT * FROM entities
    WHERE campaign_id = ? AND (id = ? OR lower(name) = lower(?))`)
    .get(campaignId, actorIdOrName, actorIdOrName);
  if (!entity) throw new Error('Progression actor not found.');
  const kind = ['award', 'spend', 'adjust'].includes(input.kind) ? input.kind : 'award';
  const amount = Number(input.amount);
  if (!Number.isInteger(amount) || amount < 0 || amount > 999) throw new Error('Progression amount must be a whole number from 0 to 999.');
  const reason = compactString(input.reason, 240);
  if (!reason) throw new Error('Progression needs a reason.');
  const traitCategory = compactString(input.traitCategory, 80) || null;
  const traitName = compactString(input.traitName, 120) || null;
  const fromValue = input.fromValue === '' || input.fromValue === null || input.fromValue === undefined ? null : Number(input.fromValue);
  const toValue = input.toValue === '' || input.toValue === null || input.toValue === undefined ? null : Number(input.toValue);
  if (fromValue !== null && (!Number.isInteger(fromValue) || fromValue < 0 || fromValue > 10)) throw new Error('From value must be blank or 0-10.');
  if (toValue !== null && (!Number.isInteger(toValue) || toValue < 0 || toValue > 10)) throw new Error('To value must be blank or 0-10.');
  const notes = compactString(input.notes, 1200);
  const activeSession = db.prepare(`SELECT id FROM sessions
    WHERE campaign_id = ?
    ORDER BY status = 'active' DESC, sequence_number DESC
    LIMIT 1`).get(campaignId);
  const metadata = parseJsonObject(entity.metadata_json);
  const currentExperience = Number.isInteger(metadata.experience) ? metadata.experience : 0;
  const delta = kind === 'spend' ? -amount : amount;
  const nextExperience = Math.max(0, Math.min(999, currentExperience + delta));
  if (kind === 'spend' && amount > currentExperience) throw new Error(`${entity.name} does not have enough XP for that spend.`);
  const timestamp = now();
  const recordId = randomUUID();
  db.prepare(`INSERT INTO character_progression_records
    (id, campaign_id, session_id, entity_id, kind, amount, reason, trait_category, trait_name, from_value, to_value, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(recordId, campaignId, activeSession?.id || null, entity.id, kind, amount, reason, traitCategory, traitName, fromValue, toValue, notes, timestamp);
  db.prepare('UPDATE entities SET metadata_json = ?, updated_at = ? WHERE id = ? AND campaign_id = ?')
    .run(JSON.stringify({ ...metadata, experience: nextExperience }), timestamp, entity.id, campaignId);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'character_progression_recorded', ?, ?, 'gm_progression', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `${entity.name} ${kind === 'spend' ? 'spent' : kind === 'adjust' ? 'adjusted' : 'gained'} ${amount} XP${traitName ? ` (${traitName})` : ''}.`,
      JSON.stringify({
        id: recordId,
        actor: entity.name,
        actorEntityId: entity.id,
        kind,
        amount,
        beforeExperience: currentExperience,
        afterExperience: nextExperience,
        reason,
        traitCategory,
        traitName,
        fromValue,
        toValue,
        notes,
      }),
      timestamp,
    );
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function upsertAgenda(campaignId, input) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');

  const agenda = validateAgendaInput(input, { requireId: Boolean(input?.id), starter: campaignStarter(db, campaignId) });
  const timestamp = now();
  const existing = agenda.id
    ? db.prepare('SELECT id FROM agendas WHERE id = ? AND campaign_id = ?').get(agenda.id, campaignId)
    : db.prepare('SELECT id FROM agendas WHERE campaign_id = ? AND lower(name) = lower(?)').get(campaignId, agenda.name);
  const agendaId = existing?.id || randomUUID();
  const pressureBand = agendaPressureBand(agenda.pressure);

  db.prepare(`INSERT INTO agendas
    (id, campaign_id, owner_entity_id, name, goal, current_step, pressure, status, visibility, provenance, consequence_json, last_pressure_band, created_at, updated_at)
    VALUES (?, ?, null, ?, ?, ?, ?, ?, ?, 'gm_override', ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name=excluded.name, goal=excluded.goal, current_step=excluded.current_step, pressure=excluded.pressure, status=excluded.status, visibility=excluded.visibility, provenance='gm_override', consequence_json=excluded.consequence_json, last_pressure_band=excluded.last_pressure_band, updated_at=excluded.updated_at`)
    .run(agendaId, campaignId, agenda.name, agenda.goal, agenda.currentStep, agenda.pressure, agenda.status, agenda.visibility, JSON.stringify(agenda.consequences), pressureBand, timestamp, timestamp);

  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_agenda_override', ?, ?, 'gm_override', ?)`)
    .run(randomUUID(), campaignId, campaignId, `GM ${existing ? 'updated' : 'created'} agenda: ${agenda.name}.`, JSON.stringify({ ...agenda, id: agendaId, pressureBand }), timestamp);
  db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);

  return getCampaignState(campaignId);
}

export function createKnownFact(campaignId, input) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');

  const fact = validateKnownFactInput(db, campaignId, input);
  db.transaction(() => {
    const timestamp = now();
    const factId = randomUUID();
    const subjectEntityId = materializeEntityReference(db, campaignId, fact.subjectRef, timestamp);
    insertKnownFactRecord(db, {
      campaignId,
      factId,
      subjectEntityId,
      fact,
      timestamp,
    });
    replaceFactKnowledge(db, campaignId, factId, fact, timestamp);
    db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_known_fact_override', ?, ?, 'gm_override', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `GM added known fact: ${fact.content}`,
        JSON.stringify({ ...fact, factId, knownBy: fact.knownBy.map(holder => holder.name) }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  })();
  return getCampaignState(campaignId);
}

function insertKnownFactRecord(db, {
  campaignId,
  factId,
  subjectEntityId,
  fact,
  timestamp,
  supersedesFactId = null,
}) {
  db.prepare(`INSERT INTO facts
    (id, campaign_id, subject_entity_id, predicate, content, visibility, provenance, source,
     created_at, supersedes_fact_id, effective_from, effective_until, stale_at, stale_reason)
    VALUES (?, ?, ?, ?, ?, ?, 'gm_override', 'gm_review', ?, ?, ?, ?, ?, ?)`)
    .run(
      factId,
      campaignId,
      subjectEntityId,
      fact.predicate,
      fact.content,
      fact.visibility,
      timestamp,
      supersedesFactId,
      fact.effectiveFrom,
      fact.effectiveUntil,
      fact.staleAt,
      fact.staleReason,
    );
}

function replaceFactKnowledge(db, campaignId, factId, fact, timestamp) {
  db.prepare('DELETE FROM entity_knowledge WHERE campaign_id = ? AND fact_id = ?').run(campaignId, factId);
  for (const holder of fact.knownBy) {
    const holderEntityId = materializeEntityReference(db, campaignId, holder, timestamp);
    db.prepare(`INSERT INTO entity_knowledge
      (id, campaign_id, entity_id, fact_id, confidence, visibility, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), campaignId, holderEntityId, factId, fact.confidence, fact.knowledgeVisibility, timestamp);
  }
}

export function updateKnownFact(campaignId, factId, input) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');

  const existing = db.prepare(`SELECT * FROM facts
    WHERE id = ? AND campaign_id = ? AND retired_at IS NULL`).get(factId, campaignId);
  if (!existing) throw new Error('Fact not found.');

  const action = ['retire', 'reveal', 'supersede'].includes(input?.action) ? input.action : 'update';

  if (action === 'retire') {
    db.transaction(() => {
      const timestamp = now();
      db.prepare(`UPDATE facts SET retired_at = ?, retirement_reason = 'retired'
        WHERE id = ? AND campaign_id = ?`).run(timestamp, factId, campaignId);
      db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
        VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_known_fact_retired', ?, ?, 'gm_override', ?)`)
        .run(randomUUID(), campaignId, campaignId, `GM retired fact: ${existing.content}`, JSON.stringify({ factId }), timestamp);
      db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
    })();
    return getCampaignState(campaignId);
  }

  const fact = validateKnownFactInput(db, campaignId, {
    ...input,
    visibility: action === 'reveal' ? 'player' : input?.visibility,
    knowledgeVisibility: action === 'reveal' ? 'player' : input?.knowledgeVisibility,
  });
  db.transaction(() => {
    const timestamp = now();
    const subjectEntityId = materializeEntityReference(db, campaignId, fact.subjectRef, timestamp);
    const substantiveChange = (
      existing.subject_entity_id !== subjectEntityId
      || existing.predicate !== fact.predicate
      || existing.content !== fact.content
    );
    const createsRevision = action === 'supersede' || substantiveChange;
    const nextFactId = createsRevision ? randomUUID() : factId;

    if (createsRevision) {
      insertKnownFactRecord(db, {
        campaignId,
        factId: nextFactId,
        subjectEntityId,
        fact,
        timestamp,
        supersedesFactId: factId,
      });
      const campaignTime = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?')
        .get(campaignId)?.current_time;
      const futureRevision = fact.effectiveFrom
        && Number.isFinite(Date.parse(campaignTime || ''))
        && Date.parse(fact.effectiveFrom) > Date.parse(campaignTime);
      if (futureRevision) {
        db.prepare(`UPDATE facts
          SET effective_until = CASE
            WHEN effective_until IS NULL OR effective_until > ? THEN ?
            ELSE effective_until
          END
          WHERE id = ? AND campaign_id = ?`)
          .run(fact.effectiveFrom, fact.effectiveFrom, factId, campaignId);
      } else {
        db.prepare(`UPDATE facts
          SET retired_at = ?, retirement_reason = 'superseded'
          WHERE id = ? AND campaign_id = ?`).run(timestamp, factId, campaignId);
      }
    } else {
      db.prepare(`UPDATE facts
        SET visibility = ?, provenance = 'gm_override', effective_from = ?,
            effective_until = ?, stale_at = ?, stale_reason = ?
        WHERE id = ? AND campaign_id = ?`)
        .run(
          fact.visibility,
          fact.effectiveFrom,
          fact.effectiveUntil,
          fact.staleAt,
          fact.staleReason,
          factId,
          campaignId,
        );
    }
    replaceFactKnowledge(db, campaignId, nextFactId, fact, timestamp);

    const eventType = createsRevision
      ? 'gm_known_fact_superseded'
      : action === 'reveal'
        ? 'gm_known_fact_override'
        : 'gm_known_fact_updated';
    const verb = createsRevision ? 'superseded' : action === 'reveal' ? 'revealed' : 'updated';
    db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, 'gm_override', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        eventType,
        `GM ${verb} known fact: ${fact.content}`,
        JSON.stringify({
          ...fact,
          factId: nextFactId,
          previousFactId: createsRevision ? factId : null,
          action: createsRevision ? 'supersede' : action,
          knownBy: fact.knownBy.map(holder => holder.name),
        }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  })();

  return getCampaignState(campaignId);
}

export function acknowledgeAttentionItem(campaignId, itemId, { note = '' } = {}) {
  const cleanItemId = compactString(itemId, 500);
  if (!cleanItemId) throw new Error('Attention item is required.');
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');
  const item = state.world.attentionItems.find(candidate => candidate.id === cleanItemId);
  if (!item) throw new Error('Attention item is no longer active.');
  if (!item.acknowledgeable) throw new Error('This attention item requires a campaign decision.');

  const db = getDatabase();
  const timestamp = now();
  const cleanNote = compactString(note, 500);
  db.transaction(() => {
    db.prepare(`INSERT INTO gm_attention_acknowledgements
      (campaign_id, item_id, note, acknowledged_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(campaign_id, item_id) DO UPDATE
      SET note = excluded.note, acknowledged_at = excluded.acknowledged_at`)
      .run(campaignId, cleanItemId, cleanNote, timestamp);
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'gm_attention_acknowledged', ?, ?, 'gm_tool', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `GM acknowledged attention item: ${item.title}.`,
        JSON.stringify({
          attentionItemId: cleanItemId,
          attentionType: item.type,
          note: cleanNote,
        }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  })();
  return getCampaignState(campaignId);
}

function createSession(db, campaignId, title) {
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');

  const timestamp = now();
  db.prepare(`UPDATE sessions SET status = 'closed', ended_at = ?, updated_at = ?
    WHERE campaign_id = ? AND status = 'active'`).run(timestamp, timestamp, campaignId);

  const nextSequence = db.prepare(`SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_sequence
    FROM sessions WHERE campaign_id = ?`).get(campaignId).next_sequence;
  const sessionId = randomUUID();
  const sessionTitle = title?.trim() || `Session ${nextSequence}`;

  db.prepare(`INSERT INTO sessions
    (id, campaign_id, sequence_number, title, status, started_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`)
    .run(sessionId, campaignId, nextSequence, sessionTitle, timestamp, timestamp, timestamp);
  db.prepare(`INSERT INTO messages
    (id, session_id, sequence_number, role, content, status, created_at)
    VALUES (?, ?, 1, 'storyteller', ?, 'complete', ?)`)
    .run(randomUUID(), sessionId, (nextSequence === 1 && campaignStarter(db, campaignId).opening) || DEFAULT_INTRO, timestamp);

  return db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
}

function titleFromLogicalPath(logicalPath) {
  return titleCaseTraitName(String(logicalPath || '').replace(/[./_-]+/g, ' ')) || 'Lore Source';
}

function normalizeLoreVisibility(value, fallback = 'gm') {
  const normalized = String(value || '').trim().toLowerCase();
  if (['player', 'gm', 'secret', 'system'].includes(normalized)) return normalized;
  if (['hidden', 'unrevealed', 'private'].includes(normalized)) return 'secret';
  return fallback;
}

function parseLoreSourceSections(content, fallbackTitle) {
  const text = String(content || '').trim();
  if (!text) return [];
  const blocks = text.split(/###\s*/).map(block => block.trim()).filter(Boolean);
  if (/^###\s*/.test(text)) {
    return blocks.map((block, index) => {
      const [rawHeader, ...lines] = block.split('\n');
      const [rawTitle, rawAliases] = rawHeader.split('|').map(part => part.trim());
      const metadata = {};
      const contentLines = [];
      for (const line of lines) {
        const match = line.match(/^(tags|priority|visibility):\s*(.+)$/i);
        if (match) metadata[match[1].toLowerCase()] = match[2].trim();
        else contentLines.push(line);
      }
      return {
        title: compactString(rawTitle || `${fallbackTitle} ${index + 1}`, 160),
        aliases: rawAliases ? compactStringList(rawAliases.split(','), 12, 80) : [],
        tags: metadata.tags ? compactStringList(metadata.tags.split(','), 16, 60).map(tag => tag.toLowerCase()) : [],
        priority: compactString(metadata.priority || 'normal', 30).toLowerCase(),
        visibility: metadata.visibility ? normalizeLoreVisibility(metadata.visibility, '') : '',
        content: contentLines.join('\n').trim(),
      };
    }).filter(section => section.title && section.content);
  }

  const paragraphs = text.split(/\n{2,}/).map(paragraph => paragraph.trim()).filter(Boolean);
  const chunks = [];
  let buffer = '';
  for (const paragraph of paragraphs.length ? paragraphs : [text]) {
    if (buffer && `${buffer}\n\n${paragraph}`.length > 1800) {
      chunks.push(buffer);
      buffer = paragraph;
    } else {
      buffer = buffer ? `${buffer}\n\n${paragraph}` : paragraph;
    }
  }
  if (buffer) chunks.push(buffer);
  return chunks.map((chunk, index) => ({
    title: chunks.length === 1 ? fallbackTitle : `${fallbackTitle} ${index + 1}`,
    aliases: [],
    tags: [],
    priority: 'normal',
    visibility: '',
    content: chunk,
  }));
}

function approvedLoreSourcePath(sourceFilePath) {
  const cleanPath = compactString(sourceFilePath, 500).replace(/\\/g, '/');
  if (!cleanPath) return null;
  const loreRoot = path.resolve(process.cwd(), 'public', 'lore');
  const resolvedPath = path.resolve(process.cwd(), cleanPath);
  const relative = path.relative(loreRoot, resolvedPath);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return {
    relativePath: path.relative(process.cwd(), resolvedPath).replace(/\\/g, '/'),
    resolvedPath,
  };
}

function inspectLoreSourceFreshness(source) {
  const approvedPath = approvedLoreSourcePath(source.source_file_path);
  if (!source.source_file_path) {
    return {
      status: 'unverifiable',
      sourceFilePath: null,
      storedHash: source.content_hash,
      currentHash: null,
      explanation: 'This source was imported as campaign text and is not linked to a project lore file.',
    };
  }
  if (!approvedPath) {
    return {
      status: 'unverifiable',
      sourceFilePath: source.source_file_path,
      storedHash: source.content_hash,
      currentHash: null,
      explanation: 'The stored source path is outside the approved public/lore directory.',
    };
  }
  if (!existsSync(approvedPath.resolvedPath)) {
    return {
      status: 'missing',
      sourceFilePath: approvedPath.relativePath,
      storedHash: source.content_hash,
      currentHash: null,
      explanation: 'The linked project lore file is missing.',
    };
  }
  try {
    const currentContent = readFileSync(approvedPath.resolvedPath, 'utf8');
    const currentHash = hash(currentContent);
    return {
      status: currentHash === source.content_hash ? 'fresh' : 'changed',
      sourceFilePath: approvedPath.relativePath,
      storedHash: source.content_hash,
      currentHash,
      storedLength: Number(source.stored_content_length ?? String(source.content || '').length),
      currentLength: currentContent.length,
      explanation: currentHash === source.content_hash
        ? 'The stored lore matches its linked project file.'
        : 'The linked project file has changed since this campaign copied and chunked it.',
    };
  } catch (error) {
    return {
      status: 'unavailable',
      sourceFilePath: approvedPath.relativePath,
      storedHash: source.content_hash,
      currentHash: null,
      explanation: `The linked lore file could not be read: ${compactString(error?.message, 240) || 'unknown read error'}`,
    };
  }
}

function loreSectionComparisonKey(section, index) {
  return normalizeFactComparisonValue(section.title) || `section-${index + 1}`;
}

function buildLoreRefreshPreview(source, currentContent, freshness) {
  const previousSections = parseLoreSourceSections(source.content, source.title);
  const nextSections = parseLoreSourceSections(currentContent, source.title);
  const previousByKey = new Map(previousSections.map((section, index) => [loreSectionComparisonKey(section, index), section]));
  const nextByKey = new Map(nextSections.map((section, index) => [loreSectionComparisonKey(section, index), section]));
  const keys = [...new Set([...previousByKey.keys(), ...nextByKey.keys()])];
  const changes = keys.map(key => {
    const previous = previousByKey.get(key);
    const next = nextByKey.get(key);
    const status = !previous ? 'added' : !next ? 'removed' : hash(previous.content) === hash(next.content) ? 'unchanged' : 'changed';
    return {
      key,
      title: next?.title || previous?.title || key,
      status,
      before: previous?.content?.slice(0, 700) || '',
      after: next?.content?.slice(0, 700) || '',
    };
  });
  return {
    source: {
      id: source.id,
      title: source.title,
      logicalPath: source.logical_path,
      sourceFilePath: freshness.sourceFilePath,
    },
    freshness,
    previousChunkCount: previousSections.length,
    nextChunkCount: nextSections.length,
    changedSectionCount: changes.filter(change => change.status !== 'unchanged').length,
    changes,
  };
}

function replaceLoreChunks(db, {
  campaignId,
  sourceId,
  sourceTitle,
  sourceVisibility,
  sourceTags = [],
  content,
  timestamp = now(),
}) {
  db.prepare('DELETE FROM lore_chunks WHERE source_id = ?').run(sourceId);
  const insertChunk = db.prepare(`INSERT INTO lore_chunks
    (id, campaign_id, source_id, sequence_number, title, aliases_json, tags_json, priority, visibility, content, content_hash, metadata_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  parseLoreSourceSections(content, sourceTitle).forEach((chunk, index) => {
    const tags = [...new Set([...(sourceTags || []), ...(chunk.tags || [])].map(tag => compactString(tag, 60).toLowerCase()).filter(Boolean))];
    insertChunk.run(
      randomUUID(),
      campaignId,
      sourceId,
      index + 1,
      chunk.title,
      JSON.stringify(chunk.aliases || []),
      JSON.stringify(tags),
      chunk.priority || 'normal',
      normalizeLoreVisibility(chunk.visibility, sourceVisibility || 'gm'),
      chunk.content,
      hash(chunk.content),
      JSON.stringify({ sourceTitle }),
      timestamp,
      timestamp,
    );
  });
}

function upsertLoreSourceRecord(db, campaignId, {
  logicalPath,
  title,
  kind = 'campaign',
  sourceType = 'text',
  visibility = 'gm',
  tags = [],
  content,
  sourcePriority = 'campaign',
  sourceFilePath,
  timestamp = now(),
}) {
  const cleanPath = compactString(logicalPath, 240);
  const cleanContent = String(content || '');
  if (!cleanPath || !cleanContent.trim()) throw new Error('Lore source requires a logical path and content.');
  const cleanTitle = compactString(title, 160) || titleFromLogicalPath(cleanPath);
  const cleanTags = compactStringList(tags, 20, 60).map(tag => tag.toLowerCase());
  const cleanVisibility = normalizeLoreVisibility(visibility, 'gm');
  const existing = db.prepare('SELECT id, source_file_path FROM lore_sources WHERE campaign_id = ? AND logical_path = ? ORDER BY created_at DESC LIMIT 1').get(campaignId, cleanPath);
  const sourceId = existing?.id || randomUUID();
  const nextSourceFilePath = sourceFilePath === undefined
    ? existing?.source_file_path || null
    : approvedLoreSourcePath(sourceFilePath)?.relativePath || null;
  if (existing) {
    db.prepare(`UPDATE lore_sources
      SET title = ?, kind = ?, source_type = ?, visibility = ?, tags_json = ?, content = ?, content_hash = ?, source_priority = ?, source_file_path = ?, updated_at = ?
      WHERE id = ?`)
      .run(cleanTitle, kind, sourceType, cleanVisibility, JSON.stringify(cleanTags), cleanContent, hash(cleanContent), sourcePriority, nextSourceFilePath, timestamp, sourceId);
  } else {
    db.prepare(`INSERT INTO lore_sources
      (id, campaign_id, logical_path, title, kind, source_type, visibility, tags_json, content, content_hash, source_priority, source_file_path, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(sourceId, campaignId, cleanPath, cleanTitle, kind, sourceType, cleanVisibility, JSON.stringify(cleanTags), cleanContent, hash(cleanContent), sourcePriority, nextSourceFilePath, timestamp, timestamp);
  }
  replaceLoreChunks(db, {
    campaignId,
    sourceId,
    sourceTitle: cleanTitle,
    sourceVisibility: cleanVisibility,
    sourceTags: cleanTags,
    content: cleanContent,
    timestamp,
  });
  return sourceId;
}

const loreStopTerms = new Set([
  'about', 'after', 'again', 'also', 'because', 'before', 'being', 'between', 'chronicle',
  'current', 'does', 'from', 'have', 'into', 'scene', 'that', 'their', 'there', 'these',
  'they', 'this', 'through', 'what', 'when', 'where', 'with', 'would', 'your', 'player',
  'storyteller',
]);

function loreTerms(text) {
  return [...new Set(String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9'-]{3,}/g) || [])]
    .filter(term => !loreStopTerms.has(term));
}

function loreContains(text, phrase) {
  if (!text || !phrase) return false;
  const escaped = String(phrase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(text);
}

function loreReferenceScore(references, query, exactWeight) {
  return references.reduce((score, reference) => loreContains(query, reference) ? score + exactWeight : score, 0);
}

function loreContentOverlap(content, query, weight, cap) {
  const contentText = String(content || '').toLowerCase();
  const matches = loreTerms(query).filter(term => loreContains(contentText, term));
  return Math.min(matches.length * weight, cap);
}

function priorityScore(priority, score) {
  if (score <= 0) return 0;
  if (priority === 'high') return 3;
  if (priority === 'low') return -1;
  return 0;
}

function worldLoreQuery(world = {}) {
  const scene = world.sceneState || {};
  return [
    scene.location,
    scene.summary,
    ...(scene.zones || []).flatMap(zone => [zone.name, zone.description, zone.status]),
    ...(scene.routes || []).flatMap(route => [route.name, route.from, route.to, route.details, route.status]),
    ...(scene.participants || []).flatMap(participant => [participant.name, participant.zone, participant.position, participant.activity, ...(participant.aliases || [])]),
    ...(scene.visibleThreats || []),
    ...(scene.openQuestions || []),
    ...(scene.recentBeats || []),
    ...(world.actors || []).map(actor => actor.name),
    ...(world.agendas || []).flatMap(agenda => [agenda.name, agenda.goal, agenda.currentStep]),
    ...(world.facts || []).flatMap(fact => [fact.subject, fact.predicate, fact.content]),
  ].filter(Boolean).join('\n');
}

export function retrieveRelevantLore(campaignId, { playerMessage = '', prompt = '', world = {}, maxChunks = 6, minScore = 3 } = {}) {
  const db = getDatabase();
  const rows = db.prepare(`SELECT
      chunk.id,
      chunk.source_id,
      chunk.sequence_number,
      chunk.title,
      chunk.aliases_json,
      chunk.tags_json,
      chunk.priority,
      chunk.visibility,
      chunk.content,
      chunk.content_hash,
      source.title AS source_title,
      source.logical_path,
      source.kind,
      source.source_priority
    FROM lore_chunks chunk
    JOIN lore_sources source ON source.id = chunk.source_id
    WHERE chunk.campaign_id = ?
    ORDER BY source.logical_path, chunk.sequence_number`).all(campaignId);

  const sceneQuery = worldLoreQuery(world);
  const promptQuery = String(prompt || '').slice(0, 5000);
  const scored = rows.map(row => {
    const aliases = parseJsonArray(row.aliases_json);
    const tags = parseJsonArray(row.tags_json);
    const references = [row.title, row.source_title, row.logical_path, ...aliases].filter(Boolean);
    let score = 0;
    const reasons = [];

    const playerReference = loreReferenceScore(references, playerMessage, 12);
    const playerTag = loreReferenceScore(tags, playerMessage, 7);
    const playerContent = loreContentOverlap(row.content, playerMessage, 1, 6);
    if (playerReference) reasons.push('player referenced title/alias');
    if (playerTag) reasons.push('player matched tag');
    if (playerContent) reasons.push('player matched content');
    score += playerReference + playerTag + playerContent;

    const sceneReference = loreReferenceScore(references, sceneQuery, 8);
    const sceneTag = loreReferenceScore(tags, sceneQuery, 5);
    const sceneContent = loreContentOverlap(row.content, sceneQuery, 1, 5);
    if (sceneReference) reasons.push('scene referenced title/alias');
    if (sceneTag) reasons.push('scene matched tag');
    if (sceneContent) reasons.push('scene matched content');
    score += sceneReference + sceneTag + sceneContent;

    const promptReference = loreReferenceScore(references, promptQuery, 4);
    const promptTag = loreReferenceScore(tags, promptQuery, 2);
    if (promptReference) reasons.push('chronicle prompt referenced title/alias');
    if (promptTag) reasons.push('chronicle prompt matched tag');
    score += promptReference + promptTag;

    const boost = priorityScore(row.priority, score);
    if (boost > 0) reasons.push('high priority');
    if (boost < 0) reasons.push('low priority');
    score += boost;

    const visibility = normalizeLoreVisibility(row.visibility, 'gm');
    return {
      id: row.id,
      sourceId: row.source_id,
      sourceTitle: row.source_title,
      logicalPath: row.logical_path,
      kind: row.kind,
      sequenceNumber: row.sequence_number,
      title: row.title,
      tags,
      priority: row.priority,
      visibility,
      mayRevealToPlayer: visibility === 'player',
      disclosure: visibility === 'player'
        ? 'player-visible lore; may be used directly when relevant'
        : 'private Storyteller context; do not reveal directly in narration unless discovered in play',
      contentHash: row.content_hash,
      content: row.content.slice(0, 1800),
      score,
      reasons,
    };
  }).filter(result => result.score >= minScore);

  return scored
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, maxChunks);
}

function seedLoreSources(db, campaignId, starter) {
  const timestamp = now();

  for (const [logicalPath, relativePath, kind] of [...starter.loreSources, ...sharedLoreSources]) {
    const filePath = path.join(process.cwd(), relativePath);
    if (!existsSync(filePath)) continue;
    const content = readFileSync(filePath, 'utf8');
    upsertLoreSourceRecord(db, campaignId, {
      logicalPath,
      title: titleFromLogicalPath(logicalPath),
      kind,
      sourceType: relativePath.endsWith('.txt') ? 'text/plain' : 'text',
      visibility: kind === 'campaign' ? 'gm' : 'system',
      tags: [kind, logicalPath],
      content,
      sourcePriority: kind,
      sourceFilePath: relativePath,
      timestamp,
    });
  }
}

export function createCampaign({ name, gamePackageId = V5_PACKAGE_ID, metadata = {} }) {
  const db = getDatabase();
  const packageRow = db.prepare('SELECT id FROM game_packages WHERE id = ?').get(gamePackageId);
  if (!packageRow) throw new Error('Selected game package is unavailable.');

  const create = db.transaction(() => {
    const timestamp = now();
    const campaignId = randomUUID();
    const starter = getCampaignStarter(process.env.STORYTELLER_STARTER_PROFILE?.trim() || defaultStarterId);
    const campaignName = name?.trim() || parseChronicleName(starter);
    const campaignMetadata = { ...metadata };
    // The creation profile is server-owned and fixed for an existing campaign.
    delete campaignMetadata.starterProfile;
    if (starter.id !== defaultStarterId) campaignMetadata.starterProfile = starter.id;
    db.prepare(`INSERT INTO campaigns
      (id, name, game_package_id, status, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, 'active', ?, ?, ?)`)
      .run(campaignId, campaignName, gamePackageId, JSON.stringify(campaignMetadata), timestamp, timestamp);
    seedLoreSources(db, campaignId, starter);
    createSession(db, campaignId, 'Session 1');
    setSelectedCampaignId(db, campaignId);
    return getCampaignState(campaignId);
  });

  return create();
}

export function updateCampaignGamePackage(campaignId, gamePackageId) {
  const db = getDatabase();
  const packageId = String(gamePackageId || '').trim();
  const packageRow = db.prepare('SELECT id FROM game_packages WHERE id = ?').get(packageId);
  if (!packageRow || !listGameSystems().some(system => system.id === packageId)) {
    throw new Error('Selected game package is unavailable.');
  }
  const campaign = db.prepare('SELECT id, game_package_id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  if (campaign.game_package_id === packageId) return getCampaignState(campaignId);
  if (campaignHasSystemBoundActivity(db, campaignId)) {
    throw new Error('The game system is locked after campaign play or system-specific data begins. Create a separate campaign for another game system.');
  }

  const timestamp = now();
  db.prepare('UPDATE campaigns SET game_package_id = ?, updated_at = ? WHERE id = ?')
    .run(packageId, timestamp, campaignId);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'game_package_changed', ?, ?, 'gm_tool', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `Campaign game package changed from ${campaign.game_package_id} to ${packageId}.`,
      JSON.stringify({ from: campaign.game_package_id, to: packageId }),
      timestamp,
    );
  return getCampaignState(campaignId);
}

export function updateCampaignReviewSettings(campaignId, { reviewHighRiskTurns } = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT metadata_json FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  if (typeof reviewHighRiskTurns !== 'boolean') {
    throw new Error('Review High-Risk Turns must be enabled or disabled.');
  }
  const timestamp = now();
  const metadata = parseJsonObject(campaign.metadata_json);
  const settings = {
    ...(metadata.settings && typeof metadata.settings === 'object' ? metadata.settings : {}),
    reviewHighRiskTurns,
  };
  db.prepare('UPDATE campaigns SET metadata_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify({ ...metadata, settings }), timestamp, campaignId);
  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'turn_review_setting_changed', ?, ?, 'gm_tool', ?)`)
    .run(
      randomUUID(),
      campaignId,
      campaignId,
      `Review High-Risk Turns ${reviewHighRiskTurns ? 'enabled' : 'disabled'}.`,
      JSON.stringify({ reviewHighRiskTurns }),
      timestamp,
    );
  return getCampaignState(campaignId);
}

export function updateCampaignRuntimeSettings(campaignId, {
  provider,
  model,
  turnCostWarningUsd = null,
  sessionCostWarningUsd = null,
} = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT metadata_json FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  if (!String(provider || '').trim() || !String(model || '').trim()) {
    throw new Error('Storyteller provider and model are required.');
  }
  const normalizeThreshold = (value, label) => {
    if (value === null || value === '' || value === undefined) return null;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000) {
      throw new Error(`${label} must be blank or a number greater than 0 and no more than 10000.`);
    }
    return Number(amount.toFixed(4));
  };
  const timestamp = now();
  const metadata = parseJsonObject(campaign.metadata_json);
  const runtime = {
    provider: String(provider).trim(),
    model: String(model).trim(),
    turnCostWarningUsd: normalizeThreshold(turnCostWarningUsd, 'Per-turn warning'),
    sessionCostWarningUsd: normalizeThreshold(sessionCostWarningUsd, 'Per-session warning'),
  };
  const settings = {
    ...(metadata.settings && typeof metadata.settings === 'object' ? metadata.settings : {}),
    runtime,
  };
  db.prepare('UPDATE campaigns SET metadata_json = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify({ ...metadata, settings }), timestamp, campaignId);
  return getCampaignState(campaignId);
}

export function getCampaignState(campaignId) {
  const db = getDatabase();
  const campaignRow = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaignRow) return null;

  const activeSession = db.prepare(`SELECT * FROM sessions
    WHERE campaign_id = ? ORDER BY status = 'active' DESC, sequence_number DESC LIMIT 1`).get(campaignId);
  const messages = activeSession
    ? db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY sequence_number').all(activeSession.id).map(mapMessage)
    : [];
  const memory = db.prepare(`SELECT * FROM memory_snapshots
    WHERE campaign_id = ? AND superseded_at IS NULL ORDER BY created_at DESC LIMIT 1`).get(campaignId);
  const sessions = db.prepare('SELECT * FROM sessions WHERE campaign_id = ? ORDER BY sequence_number DESC').all(campaignId).map(mapSession);
  const loreSources = db.prepare(`SELECT id, logical_path, title, kind, source_type, visibility, tags_json, content_hash, source_priority, source_file_path,
      length(content) AS stored_content_length, created_at, updated_at
    FROM lore_sources WHERE campaign_id = ? ORDER BY logical_path, created_at`).all(campaignId);
  const loreChunks = db.prepare(`SELECT id, source_id, sequence_number, title, aliases_json, tags_json, priority, visibility, content_hash, created_at, updated_at
    FROM lore_chunks WHERE campaign_id = ? ORDER BY source_id, sequence_number`).all(campaignId);
  const latestAction = db.prepare(`SELECT * FROM action_records WHERE campaign_id = ?
    ORDER BY created_at DESC LIMIT 1`).get(campaignId);
  const sessionActions = activeSession
    ? db.prepare('SELECT telemetry_json FROM action_records WHERE campaign_id = ? AND session_id = ?').all(campaignId, activeSession.id)
    : [];
  let sessionPricedActionCount = 0;
  const sessionEstimatedCostUsd = sessionActions.reduce((total, action) => {
    const cost = parseJsonObject(action.telemetry_json)?.totals?.estimatedCostUsd;
    if (typeof cost === 'number') sessionPricedActionCount += 1;
    return total + (typeof cost === 'number' ? cost : 0);
  }, 0);
  const latestTurnEstimatedCostUsd = parseJsonObject(latestAction?.telemetry_json)?.totals?.estimatedCostUsd;
  const runtimeSettings = parseJsonObject(campaignRow.metadata_json)?.settings?.runtime || {};
  const turnThreshold = Number(runtimeSettings.turnCostWarningUsd) || null;
  const sessionThreshold = Number(runtimeSettings.sessionCostWarningUsd) || null;
  const pendingReview = db.prepare(`SELECT * FROM turn_reviews
    WHERE campaign_id = ? AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1`).get(campaignId);
  const mappedLoreSources = loreSources.map(source => {
    const freshness = inspectLoreSourceFreshness(source);
    return {
      id: source.id,
      logicalPath: source.logical_path,
      title: source.title,
      kind: source.kind,
      sourceType: source.source_type,
      visibility: source.visibility,
      tags: parseJsonArray(source.tags_json),
      contentHash: source.content_hash,
      sourcePriority: source.source_priority,
      sourceFilePath: freshness.sourceFilePath,
      freshness,
      createdAt: source.created_at,
      updatedAt: source.updated_at || source.created_at,
      chunkCount: loreChunks.filter(chunk => chunk.source_id === source.id).length,
    };
  });

  return {
    campaign: {
      ...mapCampaign(campaignRow),
      isSelected: selectedCampaignId(db) === campaignId,
      gamePackageLocked: campaignHasSystemBoundActivity(db, campaignId),
    },
    activeSession: activeSession ? mapSession(activeSession) : null,
    sessions,
    messages,
    conversationSummary: memory?.content || '',
    loreSources: mappedLoreSources,
    loreChunks: loreChunks.map(chunk => ({
      id: chunk.id,
      sourceId: chunk.source_id,
      sequenceNumber: chunk.sequence_number,
      title: chunk.title,
      aliases: parseJsonArray(chunk.aliases_json),
      tags: parseJsonArray(chunk.tags_json),
      priority: chunk.priority,
      visibility: chunk.visibility,
      contentHash: chunk.content_hash,
      createdAt: chunk.created_at,
      updatedAt: chunk.updated_at,
    })),
    world: getWorldState(db, campaignId, mappedLoreSources),
    pendingReview: pendingReview ? mapTurnReview(pendingReview) : null,
    latestAction: latestAction ? {
      id: latestAction.id,
      inputText: latestAction.input_text,
      acceptedUpdates: JSON.parse(latestAction.accepted_json),
      rejectedUpdates: JSON.parse(latestAction.rejected_json),
      loreContext: parseJsonArray(latestAction.lore_context_json),
      telemetry: parseJsonObject(latestAction.telemetry_json),
      status: latestAction.status,
    } : null,
    costSummary: {
      latestTurnEstimatedCostUsd: typeof latestTurnEstimatedCostUsd === 'number' ? latestTurnEstimatedCostUsd : null,
      sessionEstimatedCostUsd: sessionPricedActionCount ? Number(sessionEstimatedCostUsd.toFixed(6)) : null,
      turnWarning: Boolean(turnThreshold && typeof latestTurnEstimatedCostUsd === 'number' && latestTurnEstimatedCostUsd >= turnThreshold),
      sessionWarning: Boolean(sessionThreshold && sessionEstimatedCostUsd >= sessionThreshold),
      turnThresholdUsd: turnThreshold,
      sessionThresholdUsd: sessionThreshold,
    },
  };
}

export function getSessionJournal(campaignId, sessionId = null) {
  const db = getDatabase();
  const campaignRow = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaignRow) return null;
  const sessionRow = sessionId
    ? db.prepare('SELECT * FROM sessions WHERE campaign_id = ? AND id = ?').get(campaignId, sessionId)
    : db.prepare(`SELECT * FROM sessions
        WHERE campaign_id = ?
        ORDER BY status = 'active' DESC, sequence_number DESC
        LIMIT 1`).get(campaignId);
  if (!sessionRow) throw new Error('Campaign has no session journal yet.');

  const messages = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY sequence_number').all(sessionRow.id).map(mapMessage);
  const actions = db.prepare(`SELECT * FROM action_records
    WHERE campaign_id = ? AND session_id = ?
    ORDER BY created_at`).all(campaignId, sessionRow.id).map(mapActionRecord);
  const rolls = db.prepare(`SELECT rr.*, e.name AS actor_name
    FROM roll_records rr
    LEFT JOIN entities e ON e.id = rr.actor_entity_id
    WHERE rr.campaign_id = ? AND rr.session_id = ?
    ORDER BY rr.created_at`).all(campaignId, sessionRow.id).map(mapRollRecord);
  const sessionStart = sessionRow.started_at || '0000';
  const sessionEnd = sessionRow.ended_at || '9999';
  const events = db.prepare(`SELECT * FROM events
    WHERE campaign_id = ?
      AND created_at >= ?
      AND created_at <= ?
    ORDER BY created_at, occurred_at`).all(campaignId, sessionStart, sessionEnd).map(mapEvent);
  const curationRows = db.prepare(`SELECT * FROM journal_entry_curation
    WHERE campaign_id = ? AND session_id = ?`).all(campaignId, sessionRow.id).map(mapJournalCuration);
  const curationByEntryId = new Map(curationRows.map(curation => [curation.entryId, curation]));

  const timeline = [
    ...messages.map(message => ({
      id: `message:${message.id}`,
      kind: 'message',
      title: message.sender || message.role,
      summary: message.content,
      createdAt: message.createdAt,
      payload: message,
    })),
    ...rolls.map(roll => ({
      id: `roll:${roll.id}`,
      kind: roll.poolDescription === 'Rouse check' ? 'rouse_check' : 'roll',
      title: roll.label,
      summary: `${roll.actor || 'Actor'}: ${roll.poolDescription} — ${roll.result?.successes ?? roll.result?.outcome ?? ''}${Number.isInteger(roll.result?.successes) ? ` successes (${roll.result.outcome})` : ''}`,
      createdAt: roll.createdAt,
      payload: roll,
    })),
    ...events.map(event => ({
      id: `event:${event.id}`,
      kind: event.type,
      title: event.type.replace(/_/g, ' '),
      summary: event.summary,
      createdAt: event.createdAt,
      occurredAt: event.occurredAt,
      payload: event,
    })),
    ...actions.map(action => ({
      id: `action:${action.id}`,
      kind: 'action_record',
      title: action.status,
      summary: action.inputText,
      createdAt: action.createdAt,
      payload: {
        ...action,
        acceptedCount: action.acceptedUpdates.length,
        rejectedCount: action.rejectedUpdates.length,
      },
    })),
  ].map(entry => {
    const curation = curationByEntryId.get(entry.id) || null;
    return {
      ...entry,
      curation,
      displaySummary: curation?.correction?.trim() || entry.summary,
    };
  }).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.id.localeCompare(b.id));

  const importantTypes = new Set([
    'feeding_resolved',
    'moral_consequence_recorded',
    'roll_resolved',
    'rouse_check_resolved',
    'agenda_updated',
    'agenda_threshold',
    'world_advanced',
    'gm_scene_state_override',
    'gm_known_fact_override',
    'character_sheet_updated',
    'character_progression_recorded',
    'npc_roll_resolved',
  ]);

  return {
    campaign: mapCampaign(campaignRow),
    session: mapSession(sessionRow),
    messages,
    actions,
    rolls,
    events,
    curation: curationRows,
    timeline,
    highlights: timeline.filter(item => item.curation?.important || item.curation?.pinned || importantTypes.has(item.kind) || item.kind === 'roll' || item.kind === 'rouse_check').slice(-30),
  };
}

function sessionHasMeaningfulPlay(db, campaignId, sessionRow) {
  if (!sessionRow?.id) return false;
  const nonIntroMessages = db.prepare(`SELECT COUNT(*) AS count FROM messages
    WHERE session_id = ?
      AND NOT (role = 'storyteller' AND content = ?)`).get(sessionRow.id, DEFAULT_INTRO).count;
  if (nonIntroMessages > 0) return true;
  const actionCount = db.prepare('SELECT COUNT(*) AS count FROM action_records WHERE campaign_id = ? AND session_id = ?')
    .get(campaignId, sessionRow.id).count;
  if (actionCount > 0) return true;
  const rollCount = db.prepare('SELECT COUNT(*) AS count FROM roll_records WHERE campaign_id = ? AND session_id = ?')
    .get(campaignId, sessionRow.id).count;
  return rollCount > 0;
}

function latestMeaningfulSessionBefore(db, campaignId, sessionRow) {
  if (!sessionRow?.sequence_number) return null;
  const candidates = db.prepare(`SELECT * FROM sessions
    WHERE campaign_id = ?
      AND sequence_number < ?
    ORDER BY sequence_number DESC`).all(campaignId, sessionRow.sequence_number);
  return candidates.find(candidate => sessionHasMeaningfulPlay(db, campaignId, candidate)) || null;
}

export function getPreviouslyOnJournal(campaignId, sessionId = null) {
  const db = getDatabase();
  const requestedSession = sessionId
    ? db.prepare('SELECT * FROM sessions WHERE campaign_id = ? AND id = ?').get(campaignId, sessionId)
    : db.prepare(`SELECT * FROM sessions
        WHERE campaign_id = ?
        ORDER BY status = 'active' DESC, sequence_number DESC
        LIMIT 1`).get(campaignId);
  const fallbackSession = requestedSession && !sessionHasMeaningfulPlay(db, campaignId, requestedSession)
    ? latestMeaningfulSessionBefore(db, campaignId, requestedSession)
    : null;
  return getSessionJournal(campaignId, fallbackSession?.id || requestedSession?.id || sessionId || null);
}

export function updateJournalEntryCuration(campaignId, input = {}) {
  const db = getDatabase();
  const campaignRow = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaignRow) return null;
  const sessionId = input.sessionId || db.prepare(`SELECT id FROM sessions
    WHERE campaign_id = ?
    ORDER BY status = 'active' DESC, sequence_number DESC
    LIMIT 1`).get(campaignId)?.id;
  if (!sessionId) throw new Error('Campaign has no active session.');
  const entryId = String(input.entryId || '').trim();
  if (!entryId || !/^(message|roll|event|action):/.test(entryId)) {
    throw new Error('Journal entry id is required.');
  }
  const timestamp = now();
  const existing = db.prepare(`SELECT * FROM journal_entry_curation
    WHERE campaign_id = ? AND session_id = ? AND entry_id = ?`).get(campaignId, sessionId, entryId);
  const important = input.important === undefined ? Boolean(existing?.important) : Boolean(input.important);
  const hidden = input.hidden === undefined ? Boolean(existing?.hidden) : Boolean(input.hidden);
  const excluded = input.excluded === undefined ? Boolean(existing?.excluded) : Boolean(input.excluded);
  const pinned = input.pinned === undefined ? Boolean(existing?.pinned) : Boolean(input.pinned);
  const correction = input.correction === undefined ? (existing?.correction || '') : String(input.correction || '').trim().slice(0, 2000);
  const note = input.note === undefined ? (existing?.note || '') : String(input.note || '').trim().slice(0, 2000);

  db.prepare(`INSERT INTO journal_entry_curation
    (campaign_id, session_id, entry_id, important, hidden, excluded, pinned, correction, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(campaign_id, session_id, entry_id) DO UPDATE SET
      important = excluded.important,
      hidden = excluded.hidden,
      excluded = excluded.excluded,
      pinned = excluded.pinned,
      correction = excluded.correction,
      note = excluded.note,
      updated_at = excluded.updated_at`)
    .run(campaignId, sessionId, entryId, important ? 1 : 0, hidden ? 1 : 0, excluded ? 1 : 0, pinned ? 1 : 0, correction, note, existing?.created_at || timestamp, timestamp);

  db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
    VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, ?, ?)`)
    .run(randomUUID(), campaignId, campaignId, 'journal_entry_curated',
      `GM curated journal entry ${entryId}.`,
      JSON.stringify({ entryId, sessionId, important, hidden, excluded, pinned, hasCorrection: Boolean(correction), hasNote: Boolean(note) }),
      'gm_override', timestamp);

  return getSessionJournal(campaignId, sessionId);
}

export function getOrCreateActiveCampaign() {
  const db = getDatabase();
  const campaignId = selectedCampaignId(db);
  return campaignId ? getCampaignState(campaignId) : createCampaign({});
}

export function listCampaigns() {
  const db = getDatabase();
  const selectedId = selectedCampaignId(db);
  const rows = db.prepare(`SELECT * FROM campaigns
    ORDER BY CASE WHEN id = ? THEN 0 WHEN status = 'active' THEN 1 ELSE 2 END,
      updated_at DESC, created_at DESC`).all(selectedId || '');
  return {
    selectedCampaignId: selectedId,
    campaigns: rows.map(row => campaignLibraryRow(db, row, selectedId)),
  };
}

export function openCampaign(campaignId) {
  const db = getDatabase();
  const open = db.transaction(() => {
    const campaign = db.prepare('SELECT id, status FROM campaigns WHERE id = ?').get(campaignId);
    if (!campaign) throw new Error('Campaign not found.');
    if (campaign.status !== 'active') {
      db.prepare("UPDATE campaigns SET status = 'active', updated_at = ? WHERE id = ?")
        .run(now(), campaignId);
    }
    setSelectedCampaignId(db, campaignId);
    return getCampaignState(campaignId);
  });
  return open();
}

export function archiveCampaign(campaignId) {
  const db = getDatabase();
  const archive = db.transaction(() => {
    const campaign = db.prepare('SELECT id, status FROM campaigns WHERE id = ?').get(campaignId);
    if (!campaign) throw new Error('Campaign not found.');
    if (selectedCampaignId(db) === campaignId) {
      throw new Error('Cannot archive the current campaign. Open another campaign first.');
    }
    if (campaign.status !== 'archived') {
      db.prepare("UPDATE campaigns SET status = 'archived', updated_at = ? WHERE id = ?")
        .run(now(), campaignId);
    }
  });
  archive();
  return listCampaigns();
}

export function createCampaignSession(campaignId, title) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state) throw new Error('Campaign not found.');
  if (state.world.pendingRoll) {
    throw new Error('Resolve the pending physical request before starting a new session.');
  }
  if (state.pendingReview) {
    throw new Error('Approve or reject the pending high-risk turn before starting a new session.');
  }
  const transaction = db.transaction(() => createSession(db, campaignId, title));
  transaction();
  return getCampaignState(campaignId);
}

export function importLoreSource(campaignId, payload = {}) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT id FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const save = db.transaction(() => {
    upsertLoreSourceRecord(db, campaignId, {
      logicalPath: payload.logicalPath || payload.logical_path || payload.title || 'lore-source',
      title: payload.title || payload.logicalPath || payload.logical_path,
      kind: payload.kind || 'campaign',
      sourceType: payload.sourceType || payload.source_type || 'text/plain',
      visibility: payload.visibility || 'gm',
      tags: Array.isArray(payload.tags) ? payload.tags : parseJsonArray(payload.tags_json),
      content: payload.content,
      sourcePriority: payload.sourcePriority || payload.source_priority || 'campaign',
      sourceFilePath: payload.sourceFilePath || payload.source_file_path,
      timestamp: now(),
    });
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(now(), campaignId);
  });
  save();
  return getCampaignState(campaignId);
}

export function previewLoreSourceRefresh(campaignId, sourceId) {
  const db = getDatabase();
  const source = db.prepare(`SELECT *, length(content) AS stored_content_length
    FROM lore_sources WHERE id = ? AND campaign_id = ?`).get(sourceId, campaignId);
  if (!source) throw new Error('Lore source not found.');
  const freshness = inspectLoreSourceFreshness(source);
  if (!freshness.sourceFilePath || !['fresh', 'changed'].includes(freshness.status)) {
    throw new Error(freshness.explanation || 'Lore source cannot be refreshed from a project file.');
  }
  const approvedPath = approvedLoreSourcePath(source.source_file_path);
  if (!approvedPath) throw new Error('Lore source path is not approved for refresh.');
  const currentContent = readFileSync(approvedPath.resolvedPath, 'utf8');
  return buildLoreRefreshPreview(source, currentContent, freshness);
}

export function refreshLoreSourceFromFile(campaignId, sourceId, { expectedHash } = {}) {
  const db = getDatabase();
  const source = db.prepare(`SELECT *, length(content) AS stored_content_length
    FROM lore_sources WHERE id = ? AND campaign_id = ?`).get(sourceId, campaignId);
  if (!source) throw new Error('Lore source not found.');
  const approvedPath = approvedLoreSourcePath(source.source_file_path);
  if (!approvedPath) throw new Error('Lore source is not linked to an approved project file.');
  if (!existsSync(approvedPath.resolvedPath)) throw new Error('The linked project lore file is missing.');
  const currentContent = readFileSync(approvedPath.resolvedPath, 'utf8');
  const currentHash = hash(currentContent);
  if (!expectedHash || expectedHash !== currentHash) {
    throw new Error('The lore file changed after preview. Review the latest preview before applying it.');
  }
  if (currentHash === source.content_hash) return getCampaignState(campaignId);

  db.transaction(() => {
    const timestamp = now();
    const previousChunkCount = db.prepare('SELECT COUNT(*) AS count FROM lore_chunks WHERE source_id = ?').get(sourceId).count;
    upsertLoreSourceRecord(db, campaignId, {
      logicalPath: source.logical_path,
      title: source.title,
      kind: source.kind,
      sourceType: source.source_type,
      visibility: source.visibility,
      tags: parseJsonArray(source.tags_json),
      content: currentContent,
      sourcePriority: source.source_priority,
      sourceFilePath: source.source_file_path,
      timestamp,
    });
    const nextChunkCount = db.prepare('SELECT COUNT(*) AS count FROM lore_chunks WHERE source_id = ?').get(sourceId).count;
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'lore_source_refreshed', ?, ?, 'gm_tool', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `GM refreshed lore source: ${source.title}.`,
        JSON.stringify({
          sourceId,
          logicalPath: source.logical_path,
          sourceFilePath: approvedPath.relativePath,
          previousHash: source.content_hash,
          currentHash,
          previousChunkCount,
          nextChunkCount,
        }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  })();
  return getCampaignState(campaignId);
}

export function startPlayerTurn({ campaignId, playerMessage, provider, model }) {
  const db = getDatabase();
  const state = getCampaignState(campaignId);
  if (!state?.activeSession) throw new Error('Campaign has no active session.');
  if (state.world.pendingRoll) {
    throw new Error('Resolve the pending physical request before sending another player action.');
  }
  if (state.pendingReview) {
    throw new Error('Approve or reject the pending high-risk turn before sending another player action.');
  }

  const timestamp = now();
  const messageId = randomUUID();
  const sequenceNumber = db.prepare(`SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_sequence
    FROM messages WHERE session_id = ?`).get(state.activeSession.id).next_sequence;
  db.prepare(`INSERT INTO messages
    (id, session_id, sequence_number, role, content, provider, model, status, created_at)
    VALUES (?, ?, ?, 'player', ?, ?, ?, 'pending', ?)`)
    .run(messageId, state.activeSession.id, sequenceNumber, playerMessage, provider, model, timestamp);
  return { messageId, state };
}

export function restartFailedPlayerTurn({ campaignId, playerMessageId, provider, model }) {
  const db = getDatabase();
  const restart = db.transaction(() => {
    const message = db.prepare(`SELECT messages.*, sessions.campaign_id, sessions.status AS session_status
      FROM messages
      JOIN sessions ON sessions.id = messages.session_id
      WHERE messages.id = ?`).get(playerMessageId);
    if (!message || message.campaign_id !== campaignId || message.role !== 'player') {
      throw new Error('Failed player turn not found.');
    }
    if (message.status !== 'failed') {
      throw new Error('Only a failed player turn can be retried.');
    }
    if (message.session_status !== 'active') {
      throw new Error('Only a failed turn in the active session can be retried.');
    }
    const state = getCampaignState(campaignId);
    if (state.world.pendingRoll) {
      throw new Error('Resolve the pending physical request before retrying a player action.');
    }
    if (state.pendingReview) {
      throw new Error('Approve or reject the pending high-risk turn before retrying a player action.');
    }
    const otherPending = db.prepare(`SELECT id FROM messages
      WHERE session_id = ? AND role = 'player' AND status = 'pending' AND id <> ?`).get(message.session_id, playerMessageId);
    if (otherPending) throw new Error('Another player action is already being processed.');

    const timestamp = now();
    db.prepare(`UPDATE messages SET status = 'pending', provider = ?, model = ? WHERE id = ?`)
      .run(provider, model, playerMessageId);
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'turn_retry_started', ?, ?, 'system', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `Retrying a failed Storyteller turn for: ${compactString(message.content, 160)}`,
        JSON.stringify({ playerMessageId, provider, model }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
    return message.content;
  });
  const playerMessage = restart();
  return { messageId: playerMessageId, playerMessage, state: getCampaignState(campaignId) };
}

function completePlayerTurnRecord(db, {
  campaignId, playerMessageId, storytellerReply, summaryContent, provider, model, playerMessage, proposals = [], acceptedUpdates = [], rejectedUpdates = [], loreContext = [], telemetry = {},
}, timestamp = now()) {
    const playerMessageRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(playerMessageId);
    if (!playerMessageRow) throw new Error('Pending player message not found.');
    if (playerMessageRow.status !== 'pending') throw new Error('Player message is no longer pending.');
    const replyId = randomUUID();
    const nextSequence = playerMessageRow.sequence_number + 1;

    db.prepare(`UPDATE messages SET status = 'complete' WHERE id = ?`).run(playerMessageId);
    db.prepare(`INSERT INTO messages
      (id, session_id, sequence_number, role, content, provider, model, status, created_at)
      VALUES (?, ?, ?, 'storyteller', ?, ?, ?, 'complete', ?)`)
      .run(replyId, playerMessageRow.session_id, nextSequence, storytellerReply, provider, model, timestamp);
    db.prepare(`UPDATE memory_snapshots SET superseded_at = ?
      WHERE campaign_id = ? AND superseded_at IS NULL`).run(timestamp, campaignId);
    db.prepare(`INSERT INTO memory_snapshots
      (id, campaign_id, session_id, content, through_message_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), campaignId, playerMessageRow.session_id, summaryContent, replyId, timestamp);
    applyWorldUpdates(db, campaignId, acceptedUpdates, timestamp);
    db.prepare(`INSERT INTO action_records
      (id, campaign_id, session_id, player_message_id, input_text, lore_context_json, telemetry_json, proposal_json, accepted_json, rejected_json, status, created_at, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), campaignId, playerMessageRow.session_id, playerMessageId, playerMessage,
        JSON.stringify(loreContext),
        JSON.stringify(telemetry || {}),
        JSON.stringify(proposals), JSON.stringify(acceptedUpdates), JSON.stringify(rejectedUpdates),
        rejectedUpdates.length ? 'completed_with_rejections' : 'completed', timestamp, timestamp);
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
}

export function completePlayerTurn(payload) {
  const db = getDatabase();
  db.transaction(() => completePlayerTurnRecord(db, payload))();
  return getCampaignState(payload.campaignId);
}

export function createPendingTurnReview({
  campaignId, playerMessageId, storytellerReply, summaryContent, provider, model, playerMessage,
  proposals = [], acceptedUpdates = [], rejectedUpdates = [], loreContext = [], telemetry = {}, risks = [],
}) {
  const db = getDatabase();
  const create = db.transaction(() => {
    const message = db.prepare(`SELECT messages.*, sessions.campaign_id
      FROM messages JOIN sessions ON sessions.id = messages.session_id
      WHERE messages.id = ?`).get(playerMessageId);
    if (!message || message.campaign_id !== campaignId || message.status !== 'pending') {
      throw new Error('Pending player message not found.');
    }
    const existing = db.prepare(`SELECT id FROM turn_reviews
      WHERE campaign_id = ? AND status = 'pending'`).get(campaignId);
    if (existing) throw new Error('A high-risk turn is already awaiting GM review.');
    const timestamp = now();
    const reviewId = randomUUID();
    const reviewTelemetry = {
      ...(telemetry || {}),
      highRiskReview: {
        ...(telemetry?.highRiskReview || {}),
        enabled: true,
        required: true,
        status: 'pending',
        risks,
      },
    };
    db.prepare(`INSERT INTO turn_reviews
      (id, campaign_id, session_id, player_message_id, storyteller_reply, summary_content,
       provider, model, input_text, lore_context_json, telemetry_json, proposal_json,
       accepted_json, rejected_json, risks_json, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`)
      .run(
        reviewId,
        campaignId,
        message.session_id,
        playerMessageId,
        storytellerReply,
        summaryContent,
        provider,
        model,
        playerMessage,
        JSON.stringify(loreContext),
        JSON.stringify(reviewTelemetry),
        JSON.stringify(proposals),
        JSON.stringify(acceptedUpdates),
        JSON.stringify(rejectedUpdates),
        JSON.stringify(risks),
        timestamp,
      );
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'turn_review_requested', ?, ?, 'system', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        `A proposed turn is awaiting GM review (${risks.map(risk => risk.title).join(', ')}).`,
        JSON.stringify({ reviewId, riskTypes: risks.map(risk => risk.type) }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  });
  create();
  return getCampaignState(campaignId);
}

export function resolvePendingTurnReview(campaignId, reviewId, { decision, note = '' } = {}) {
  if (!['approve', 'reject'].includes(decision)) throw new Error('Turn review decision must be approve or reject.');
  const db = getDatabase();
  const resolve = db.transaction(() => {
    const row = db.prepare(`SELECT * FROM turn_reviews
      WHERE id = ? AND campaign_id = ?`).get(reviewId, campaignId);
    if (!row) throw new Error('Turn review not found.');
    if (row.status !== 'pending') throw new Error('Turn review has already been resolved.');
    const timestamp = now();
    const risks = parseJsonArray(row.risks_json);
    const telemetry = {
      ...parseJsonObject(row.telemetry_json),
      highRiskReview: {
        ...parseJsonObject(row.telemetry_json).highRiskReview,
        enabled: true,
        required: true,
        status: decision === 'approve' ? 'approved' : 'rejected',
        risks,
      },
    };

    if (decision === 'approve') {
      completePlayerTurnRecord(db, {
        campaignId,
        playerMessageId: row.player_message_id,
        storytellerReply: row.storyteller_reply,
        summaryContent: row.summary_content,
        provider: row.provider,
        model: row.model,
        playerMessage: row.input_text,
        proposals: parseJsonArray(row.proposal_json),
        acceptedUpdates: parseJsonArray(row.accepted_json),
        rejectedUpdates: parseJsonArray(row.rejected_json),
        loreContext: parseJsonArray(row.lore_context_json),
        telemetry,
      }, timestamp);
    } else {
      db.prepare(`UPDATE messages SET status = 'failed'
        WHERE id = ? AND status = 'pending'`).run(row.player_message_id);
      const rejectedByGm = parseJsonArray(row.accepted_json).map(update => ({
        ...update,
        reason: 'Rejected by GM during high-risk turn review.',
      }));
      db.prepare(`INSERT INTO action_records
        (id, campaign_id, session_id, player_message_id, input_text, lore_context_json,
         telemetry_json, proposal_json, accepted_json, rejected_json, status, created_at, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 'rejected_by_gm', ?, ?)`)
        .run(
          randomUUID(),
          campaignId,
          row.session_id,
          row.player_message_id,
          row.input_text,
          row.lore_context_json,
          JSON.stringify(telemetry),
          row.proposal_json,
          JSON.stringify([...parseJsonArray(row.rejected_json), ...rejectedByGm]),
          timestamp,
          timestamp,
        );
    }

    const status = decision === 'approve' ? 'approved' : 'rejected';
    const resolutionNote = compactString(note, 500);
    db.prepare(`UPDATE turn_reviews
      SET status = ?, resolution_note = ?, resolved_at = ? WHERE id = ?`)
      .run(status, resolutionNote, timestamp, reviewId);
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), ?, ?, ?, 'gm_tool', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        decision === 'approve' ? 'turn_review_approved' : 'turn_review_rejected',
        `GM ${status} a proposed high-risk turn.`,
        JSON.stringify({ reviewId, riskTypes: risks.map(risk => risk.type), note: resolutionNote }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  });
  resolve();
  return getCampaignState(campaignId);
}

export function advanceWorld({
  campaignId,
  minutes,
  reason,
  provider,
  model,
  summary,
  proposals = [],
  acceptedUpdates = [],
  rejectedUpdates = [],
  telemetry = {},
  maxMinutes = 720,
}) {
  const db = getDatabase();
  const elapsedMinutes = Number(minutes);
  const maximumMinutes = Number.isInteger(maxMinutes) && maxMinutes >= 1 ? maxMinutes : 720;
  if (!Number.isInteger(elapsedMinutes) || elapsedMinutes < 1 || elapsedMinutes > maximumMinutes) {
    throw new Error(`World advancement requires 1 to ${maximumMinutes} minutes.`);
  }
  if (!reason?.trim()) {
    throw new Error('World advancement requires a GM reason.');
  }
  if (!getCampaignState(campaignId)) {
    throw new Error('Campaign not found.');
  }

  const advance = db.transaction(() => {
    const timestamp = now();
    const currentTime = db.prepare('SELECT "current_time" AS current_time FROM campaign_worlds WHERE campaign_id = ?').get(campaignId)?.current_time;
    db.prepare(`UPDATE campaign_worlds
      SET "current_time" = ?, updated_at = ? WHERE campaign_id = ?`)
      .run(addCampaignMinutes(currentTime, elapsedMinutes), timestamp, campaignId);
    applyWorldUpdates(db, campaignId, acceptedUpdates, timestamp, {
      provenance: 'world_advancement',
      eventType: 'world_event',
    });
    db.prepare(`INSERT INTO events (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'world_advanced', ?, ?, 'gm_world_advance', ?)`)
      .run(
        randomUUID(),
        campaignId,
        campaignId,
        summary?.trim() || `World advanced by ${elapsedMinutes} minute${elapsedMinutes === 1 ? '' : 's'}.`,
        JSON.stringify({
          minutes: elapsedMinutes,
          reason: reason.trim(),
          provider,
          model,
          proposals,
          acceptedUpdates,
          rejectedUpdates,
          telemetry,
        }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, campaignId);
  });

  advance();
  return getCampaignState(campaignId);
}

export function failPlayerTurn(playerMessageId, error = null) {
  const db = getDatabase();
  db.transaction(() => {
    const message = db.prepare(`SELECT messages.*, sessions.campaign_id
      FROM messages
      JOIN sessions ON sessions.id = messages.session_id
      WHERE messages.id = ?`).get(playerMessageId);
    if (!message || message.status !== 'pending') return;
    const timestamp = now();
    db.prepare(`UPDATE messages SET status = 'failed' WHERE id = ? AND status = 'pending'`).run(playerMessageId);
    const errorMessage = compactString(error?.message || error, 800) || 'The Storyteller turn failed before it could be committed.';
    db.prepare(`INSERT INTO events
      (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
      VALUES (?, ?, (SELECT "current_time" FROM campaign_worlds WHERE campaign_id = ?), 'turn_failed', ?, ?, 'system', ?)`)
      .run(
        randomUUID(),
        message.campaign_id,
        message.campaign_id,
        `Storyteller turn failed for: ${compactString(message.content, 160)}`,
        JSON.stringify({
          playerMessageId,
          provider: message.provider,
          model: message.model,
          error: errorMessage,
        }),
        timestamp,
      );
    db.prepare('UPDATE campaigns SET updated_at = ? WHERE id = ?').run(timestamp, message.campaign_id);
  })();
}

function remapForkJson(value, idMap) {
  if (Array.isArray(value)) return value.map(item => remapForkJson(item, idMap));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        idMap.get(key) || key,
        remapForkJson(item, idMap),
      ]),
    );
  }
  if (typeof value === 'string') {
    const directMatch = idMap.get(value);
    if (directMatch) return directMatch;
    const separatorIndex = value.lastIndexOf(':');
    if (separatorIndex >= 0) {
      const referencedId = value.slice(separatorIndex + 1);
      const remappedId = idMap.get(referencedId);
      if (remappedId) return `${value.slice(0, separatorIndex + 1)}${remappedId}`;
    }
  }
  return value;
}

function remapForkJsonText(value, idMap) {
  if (typeof value !== 'string' || !value.trim()) return value;
  try {
    return JSON.stringify(remapForkJson(JSON.parse(value), idMap));
  } catch {
    return value;
  }
}

function remapEmbeddedIds(value, idMap) {
  let remapped = String(value || '');
  for (const [sourceId, targetId] of idMap) {
    if (!sourceId || !targetId || !remapped.includes(sourceId)) continue;
    remapped = remapped.split(sourceId).join(targetId);
  }
  return remapped;
}

function remapForkRowJson(row, idMap) {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      key.endsWith('_json') ? remapForkJsonText(value, idMap) : value,
    ]),
  );
}

function insertForkRow(db, table, row) {
  const columns = Object.keys(row);
  const quotedColumns = columns.map(column => `"${column}"`).join(', ');
  const placeholders = columns.map(() => '?').join(', ');
  db.prepare(`INSERT INTO "${table}" (${quotedColumns}) VALUES (${placeholders})`)
    .run(...columns.map(column => row[column]));
}

function remapJournalEntryId(entryId, idMap) {
  const separatorIndex = String(entryId || '').indexOf(':');
  if (separatorIndex < 0) return entryId;
  const prefix = entryId.slice(0, separatorIndex);
  const sourceId = entryId.slice(separatorIndex + 1);
  return `${prefix}:${idMap.get(sourceId) || sourceId}`;
}

export function forkCampaign(campaignId, { name } = {}) {
  const db = getDatabase();
  const sourceCampaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId);
  if (!sourceCampaign) throw new Error('Campaign not found.');

  const requestedName = compactString(name, 120);
  const forkName = requestedName || `${sourceCampaign.name} — Fork`;
  const forkId = randomUUID();
  const forkedAt = now();

  const fork = db.transaction(() => {
    const rows = {
      sessions: db.prepare('SELECT * FROM sessions WHERE campaign_id = ? ORDER BY sequence_number').all(campaignId),
      memory_snapshots: db.prepare('SELECT * FROM memory_snapshots WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      lore_sources: db.prepare('SELECT * FROM lore_sources WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      lore_chunks: db.prepare('SELECT * FROM lore_chunks WHERE campaign_id = ? ORDER BY source_id, sequence_number').all(campaignId),
      entities: db.prepare('SELECT * FROM entities WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      relationships: db.prepare('SELECT * FROM relationships WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      relationship_memories: db.prepare('SELECT * FROM relationship_memories WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      facts: db.prepare('SELECT * FROM facts WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      entity_knowledge: db.prepare('SELECT * FROM entity_knowledge WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      events: db.prepare('SELECT * FROM events WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      clocks: db.prepare('SELECT * FROM clocks WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      action_records: db.prepare('SELECT * FROM action_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      turn_reviews: db.prepare('SELECT * FROM turn_reviews WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      roll_records: db.prepare('SELECT * FROM roll_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      character_states: db.prepare('SELECT * FROM character_states WHERE campaign_id = ? ORDER BY entity_id').all(campaignId),
      character_effects: db.prepare('SELECT * FROM character_effects WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      roll_requests: db.prepare('SELECT * FROM roll_requests WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      journal_entry_curation: db.prepare('SELECT * FROM journal_entry_curation WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      campaign_notes: db.prepare('SELECT * FROM campaign_notes WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      character_progression_records: db.prepare('SELECT * FROM character_progression_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      character_traits: db.prepare('SELECT * FROM character_traits WHERE campaign_id = ? ORDER BY entity_id, category, name').all(campaignId),
      character_sheets: db.prepare('SELECT * FROM character_sheets WHERE campaign_id = ? ORDER BY entity_id').all(campaignId),
      agendas: db.prepare('SELECT * FROM agendas WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      chronicle_planning_items: db.prepare('SELECT * FROM chronicle_planning_items WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      gm_attention_acknowledgements: db.prepare('SELECT * FROM gm_attention_acknowledgements WHERE campaign_id = ? ORDER BY acknowledged_at').all(campaignId),
    };
    const sessionIds = rows.sessions.map(session => session.id);
    rows.messages = sessionIds.length
      ? db.prepare(`SELECT * FROM messages
          WHERE session_id IN (${sessionIds.map(() => '?').join(', ')})
          ORDER BY created_at, sequence_number`).all(...sessionIds)
      : [];
    rows.campaign_worlds = db.prepare('SELECT * FROM campaign_worlds WHERE campaign_id = ?').all(campaignId);
    rows.scene_states = db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').all(campaignId);

    const idMap = new Map([[campaignId, forkId]]);
    for (const tableRows of Object.values(rows)) {
      for (const row of tableRows) {
        if (row.id) idMap.set(row.id, randomUUID());
      }
    }

    const sourceMetadata = parseJsonObject(sourceCampaign.metadata_json);
    const sourceLineage = sourceMetadata.forkLineage || {};
    const forkMetadata = {
      ...sourceMetadata,
      forkLineage: {
        rootCampaignId: sourceLineage.rootCampaignId || campaignId,
        parentCampaignId: campaignId,
        parentCampaignName: sourceCampaign.name,
        forkedAt,
      },
    };
    insertForkRow(db, 'campaigns', {
      ...sourceCampaign,
      id: forkId,
      name: forkName,
      status: 'active',
      metadata_json: JSON.stringify(forkMetadata),
      created_at: forkedAt,
      updated_at: forkedAt,
    });

    const insertRows = (table, transform) => {
      for (const sourceRow of rows[table]) {
        const row = remapForkRowJson(sourceRow, idMap);
        insertForkRow(db, table, transform(row));
      }
    };
    const withCampaign = row => ({ ...row, campaign_id: forkId });
    const withGeneratedId = row => ({ ...withCampaign(row), id: idMap.get(row.id) });

    insertRows('campaign_worlds', row => withCampaign(row));
    insertRows('sessions', row => withGeneratedId(row));
    insertRows('messages', row => ({
      ...row,
      id: idMap.get(row.id),
      session_id: idMap.get(row.session_id),
    }));
    insertRows('memory_snapshots', row => ({
      ...withGeneratedId(row),
      session_id: idMap.get(row.session_id),
      through_message_id: row.through_message_id ? idMap.get(row.through_message_id) || null : null,
    }));
    insertRows('lore_sources', row => withGeneratedId(row));
    insertRows('lore_chunks', row => ({
      ...withGeneratedId(row),
      source_id: idMap.get(row.source_id),
    }));
    insertRows('entities', row => withGeneratedId(row));
    insertRows('character_effects', row => ({
      ...withGeneratedId(row),
      entity_id: idMap.get(row.entity_id),
    }));
    insertRows('relationships', row => ({
      ...withGeneratedId(row),
      from_entity_id: idMap.get(row.from_entity_id),
      to_entity_id: idMap.get(row.to_entity_id),
    }));
    insertRows('relationship_memories', row => ({
      ...withGeneratedId(row),
      source_entity_id: idMap.get(row.source_entity_id),
      target_entity_id: idMap.get(row.target_entity_id),
    }));
    insertRows('facts', row => ({
      ...withGeneratedId(row),
      subject_entity_id: row.subject_entity_id ? idMap.get(row.subject_entity_id) || null : null,
      supersedes_fact_id: row.supersedes_fact_id ? idMap.get(row.supersedes_fact_id) || null : null,
    }));
    insertRows('entity_knowledge', row => ({
      ...withGeneratedId(row),
      entity_id: idMap.get(row.entity_id),
      fact_id: idMap.get(row.fact_id),
    }));
    insertRows('events', row => withGeneratedId(row));
    insertRows('clocks', row => withGeneratedId(row));
    insertRows('scene_states', row => withCampaign(row));
    insertRows('agendas', row => ({
      ...withGeneratedId(row),
      owner_entity_id: row.owner_entity_id ? idMap.get(row.owner_entity_id) || null : null,
    }));
    insertRows('chronicle_planning_items', row => ({
      ...withGeneratedId(row),
      parent_id: row.parent_id ? idMap.get(row.parent_id) || null : null,
    }));
    insertRows('campaign_notes', row => ({
      ...withGeneratedId(row),
      session_id: row.session_id ? idMap.get(row.session_id) || null : null,
    }));
    insertRows('character_progression_records', row => ({
      ...withGeneratedId(row),
      session_id: row.session_id ? idMap.get(row.session_id) || null : null,
      entity_id: idMap.get(row.entity_id),
    }));
    insertRows('character_states', row => ({
      ...withCampaign(row),
      entity_id: idMap.get(row.entity_id),
    }));
    insertRows('character_traits', row => ({
      ...withCampaign(row),
      entity_id: idMap.get(row.entity_id),
    }));
    insertRows('character_sheets', row => ({
      ...withCampaign(row),
      entity_id: idMap.get(row.entity_id),
    }));
    insertRows('roll_requests', row => ({
      ...withGeneratedId(row),
      session_id: idMap.get(row.session_id),
      actor_entity_id: idMap.get(row.actor_entity_id),
      player_message_id: row.player_message_id ? idMap.get(row.player_message_id) || null : null,
    }));
    insertRows('roll_records', row => ({
      ...withGeneratedId(row),
      session_id: idMap.get(row.session_id),
      actor_entity_id: row.actor_entity_id ? idMap.get(row.actor_entity_id) || null : null,
      roll_request_id: row.roll_request_id ? idMap.get(row.roll_request_id) || null : null,
      consumed_by_message_id: row.consumed_by_message_id ? idMap.get(row.consumed_by_message_id) || null : null,
    }));
    insertRows('action_records', row => ({
      ...withGeneratedId(row),
      session_id: idMap.get(row.session_id),
      player_message_id: idMap.get(row.player_message_id),
    }));
    insertRows('turn_reviews', row => ({
      ...withGeneratedId(row),
      session_id: idMap.get(row.session_id),
      player_message_id: idMap.get(row.player_message_id),
    }));
    insertRows('journal_entry_curation', row => ({
      ...withCampaign(row),
      session_id: idMap.get(row.session_id),
      entry_id: remapJournalEntryId(row.entry_id, idMap),
    }));
    insertRows('gm_attention_acknowledgements', row => ({
      ...withCampaign(row),
      item_id: remapEmbeddedIds(row.item_id, idMap),
    }));

    insertForkRow(db, 'events', {
      id: randomUUID(),
      campaign_id: forkId,
      occurred_at: rows.campaign_worlds[0]?.current_time || forkedAt,
      type: 'campaign_forked',
      summary: `Forked from ${sourceCampaign.name}.`,
      payload_json: JSON.stringify({
        sourceCampaignId: campaignId,
        sourceCampaignName: sourceCampaign.name,
        sourceUpdatedAt: sourceCampaign.updated_at,
        forkCampaignId: forkId,
        forkCampaignName: forkName,
        forkedAt,
      }),
      provenance: 'campaign_fork',
      created_at: forkedAt,
    });

    setSelectedCampaignId(db, forkId);

    return {
      sourceCampaign: mapCampaign(sourceCampaign),
      campaign: getCampaignState(forkId),
      forkedAt,
    };
  });

  return fork();
}

export function exportCampaign(campaignId) {
  const db = getDatabase();
  const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId);
  if (!campaign) throw new Error('Campaign not found.');
  const sessions = db.prepare('SELECT * FROM sessions WHERE campaign_id = ? ORDER BY sequence_number').all(campaignId);
  const sessionIds = sessions.map(session => session.id);
  const messages = sessionIds.length
    ? db.prepare(`SELECT * FROM messages WHERE session_id IN (${sessionIds.map(() => '?').join(',')}) ORDER BY created_at, sequence_number`).all(...sessionIds)
    : [];

  return {
    formatVersion: 1,
    exportedAt: now(),
    gamePackage: db.prepare('SELECT * FROM game_packages WHERE id = ?').get(campaign.game_package_id),
    campaign,
    sessions,
    messages,
    memorySnapshots: db.prepare('SELECT * FROM memory_snapshots WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    characterTraits: db.prepare('SELECT * FROM character_traits WHERE campaign_id = ? ORDER BY entity_id, category, name').all(campaignId),
    characterStates: db.prepare('SELECT * FROM character_states WHERE campaign_id = ? ORDER BY entity_id').all(campaignId),
    characterSheets: db.prepare('SELECT * FROM character_sheets WHERE campaign_id = ? ORDER BY entity_id').all(campaignId),
    rollRequests: db.prepare('SELECT * FROM roll_requests WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    rollRecords: db.prepare('SELECT * FROM roll_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    journalCuration: db.prepare('SELECT * FROM journal_entry_curation WHERE campaign_id = ? ORDER BY session_id, entry_id').all(campaignId),
    loreSources: db.prepare('SELECT * FROM lore_sources WHERE campaign_id = ? ORDER BY logical_path, created_at').all(campaignId),
    loreChunks: db.prepare('SELECT * FROM lore_chunks WHERE campaign_id = ? ORDER BY source_id, sequence_number').all(campaignId),
    world: {
      campaignWorld: db.prepare('SELECT * FROM campaign_worlds WHERE campaign_id = ?').get(campaignId),
      entities: db.prepare('SELECT * FROM entities WHERE campaign_id = ?').all(campaignId),
      relationships: db.prepare('SELECT * FROM relationships WHERE campaign_id = ?').all(campaignId),
      relationshipMemories: db.prepare('SELECT * FROM relationship_memories WHERE campaign_id = ?').all(campaignId),
      facts: db.prepare('SELECT * FROM facts WHERE campaign_id = ?').all(campaignId),
      entityKnowledge: db.prepare('SELECT * FROM entity_knowledge WHERE campaign_id = ?').all(campaignId),
      events: db.prepare('SELECT * FROM events WHERE campaign_id = ?').all(campaignId),
      clocks: db.prepare('SELECT * FROM clocks WHERE campaign_id = ?').all(campaignId),
      sceneState: db.prepare('SELECT * FROM scene_states WHERE campaign_id = ?').get(campaignId),
      agendas: db.prepare('SELECT * FROM agendas WHERE campaign_id = ?').all(campaignId),
      planningItems: db.prepare('SELECT * FROM chronicle_planning_items WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      campaignNotes: db.prepare('SELECT * FROM campaign_notes WHERE campaign_id = ? ORDER BY updated_at').all(campaignId),
      progressionRecords: db.prepare('SELECT * FROM character_progression_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
      characterEffects: db.prepare('SELECT * FROM character_effects WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    },
    actionRecords: db.prepare('SELECT * FROM action_records WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    turnReviews: db.prepare('SELECT * FROM turn_reviews WHERE campaign_id = ? ORDER BY created_at').all(campaignId),
    gmAttentionAcknowledgements: db.prepare('SELECT * FROM gm_attention_acknowledgements WHERE campaign_id = ? ORDER BY acknowledged_at').all(campaignId),
  };
}

export function importCampaign(payload) {
  if (!payload || payload.formatVersion !== 1 || !payload.campaign || !Array.isArray(payload.sessions)) {
    throw new Error('Unsupported or invalid campaign export.');
  }
  if (!listGameSystems().some(system => system.id === payload.campaign.game_package_id)) {
    throw new Error('The export requires an unavailable game package.');
  }
  const starter = getCampaignStarter(parseJsonObject(payload.campaign.metadata_json).starterProfile);

  const db = getDatabase();
  const importedId = randomUUID();
  const importTransaction = db.transaction(() => {
    const timestamp = now();
    db.prepare(`INSERT INTO campaigns
      (id, name, game_package_id, status, metadata_json, created_at, updated_at)
      VALUES (?, ?, ?, 'active', ?, ?, ?)`)
      .run(importedId, `${payload.campaign.name} (Imported)`, payload.campaign.game_package_id,
        payload.campaign.metadata_json || '{}', timestamp, timestamp);

    const sessionIds = new Map();
    for (const session of payload.sessions) {
      const newId = randomUUID();
      sessionIds.set(session.id, newId);
      db.prepare(`INSERT INTO sessions
        (id, campaign_id, sequence_number, title, status, started_at, ended_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(newId, importedId, session.sequence_number, session.title, session.status,
          session.started_at, session.ended_at, session.created_at, timestamp);
    }

    const messageIds = new Map();
    for (const message of payload.messages || []) {
      const sessionId = sessionIds.get(message.session_id);
      if (!sessionId) continue;
      const newId = randomUUID();
      messageIds.set(message.id, newId);
      db.prepare(`INSERT INTO messages
        (id, session_id, sequence_number, role, content, provider, model, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(newId, sessionId, message.sequence_number, message.role, message.content,
          message.provider, message.model, message.status || 'complete', message.created_at);
    }

    for (const snapshot of payload.memorySnapshots || []) {
      const sessionId = sessionIds.get(snapshot.session_id);
      if (!sessionId) continue;
      db.prepare(`INSERT INTO memory_snapshots
        (id, campaign_id, session_id, content, through_message_id, created_at, superseded_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(randomUUID(), importedId, sessionId, snapshot.content,
          messageIds.get(snapshot.through_message_id) || null, snapshot.created_at, snapshot.superseded_at);
    }

    const entityIds = new Map();
    const effectIds = new Map();
    const eventIds = new Map();
    const rollRequestIds = new Map();
    const rollRecordIds = new Map();
    const actionIds = new Map();
    const factIds = new Map();
    const planningItemIds = new Map();
    const loreSourceIds = new Map();

    for (const source of payload.loreSources || []) {
      if (typeof source.content !== 'string' || typeof source.logical_path !== 'string') continue;
      upsertLoreSourceRecord(db, importedId, {
        logicalPath: source.logical_path,
        title: source.title || titleFromLogicalPath(source.logical_path),
        kind: source.kind || 'campaign',
        sourceType: source.source_type || 'text',
        visibility: source.visibility || 'gm',
        tags: parseJsonArray(source.tags_json),
        content: source.content,
        sourcePriority: source.source_priority || 'campaign',
        sourceFilePath: source.source_file_path,
        timestamp: source.created_at || timestamp,
      });
      const importedSource = db.prepare('SELECT id FROM lore_sources WHERE campaign_id = ? AND logical_path = ?')
        .get(importedId, source.logical_path);
      if (source.id && importedSource?.id) loreSourceIds.set(source.id, importedSource.id);
    }

    if (payload.world?.campaignWorld) {
      const world = payload.world;
      db.prepare(`INSERT INTO campaign_worlds (campaign_id, current_time, created_at, updated_at)
        VALUES (?, ?, ?, ?)`)
        .run(importedId, world.campaignWorld.current_time, timestamp, timestamp);
      for (const entity of world.entities || []) {
        const entityId = randomUUID();
        entityIds.set(entity.id, entityId);
        db.prepare(`INSERT INTO entities
          (id, campaign_id, type, name, slug, status, metadata_json, source, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(entityId, importedId, entity.type, entity.name, entity.slug, entity.status, entity.metadata_json, entity.source, timestamp, timestamp);
      }
      for (const trait of payload.characterTraits || []) {
        const entityId = entityIds.get(trait.entity_id);
        if (!entityId) continue;
        db.prepare(`INSERT INTO character_traits
          (campaign_id, entity_id, category, name, value, source, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(importedId, entityId, trait.category, trait.name, trait.value, trait.source || 'imported', timestamp);
      }
      for (const state of payload.characterStates || []) {
        const entityId = entityIds.get(state.entity_id);
        if (!entityId) continue;
        db.prepare(`INSERT INTO character_states
          (campaign_id, entity_id, hunger, superficial_health, aggravated_health,
           superficial_willpower, aggravated_willpower, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            importedId,
            entityId,
            state.hunger,
            state.superficial_health,
            state.aggravated_health,
            state.superficial_willpower,
            state.aggravated_willpower,
            timestamp,
          );
      }
      for (const effect of world.characterEffects || []) {
        const entityId = entityIds.get(effect.entity_id);
        if (!entityId) continue;
        const effectId = randomUUID();
        effectIds.set(effect.id, effectId);
        const kind = EFFECT_KINDS.has(effect.kind) ? effect.kind : 'condition';
        const durationKind = EFFECT_DURATIONS.has(effect.duration_kind) ? effect.duration_kind : 'manual';
        const status = ['active', 'resolved', 'expired'].includes(effect.status) ? effect.status : 'resolved';
        db.prepare(`INSERT INTO character_effects
          (id, campaign_id, entity_id, definition_key, kind, name, description, source,
           visibility, status, duration_kind, remaining_uses, expires_at, end_condition,
           modifiers_json, metadata_json, provenance, created_at, updated_at, ended_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            effectId,
            importedId,
            entityId,
            compactString(effect.definition_key, 120) || 'custom',
            kind,
            compactString(effect.name, 120) || 'Imported condition',
            compactString(effect.description, 600),
            compactString(effect.source, 240) || 'Imported campaign state',
            effect.visibility === 'gm' ? 'gm' : 'player',
            status,
            durationKind,
            durationKind === 'uses' ? Math.max(0, Number(effect.remaining_uses || 0)) : null,
            durationKind === 'campaign_time' ? effect.expires_at || null : null,
            compactString(effect.end_condition, 300),
            JSON.stringify(normalizeEffectModifiers(parseJsonArray(effect.modifiers_json))),
            effect.metadata_json || '{}',
            effect.provenance || 'imported',
            effect.created_at || timestamp,
            effect.updated_at || timestamp,
            effect.ended_at || null,
          );
      }
      for (const sheet of payload.characterSheets || []) {
        const entityId = entityIds.get(sheet.entity_id);
        if (!entityId) continue;
        db.prepare(`INSERT INTO character_sheets
          (campaign_id, entity_id, name, schema_version, character_version, sheet_json, imported_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(
            importedId,
            entityId,
            sheet.name,
            sheet.schema_version,
            sheet.character_version,
            sheet.sheet_json,
            sheet.imported_at || timestamp,
          );
      }
      for (const request of payload.rollRequests || []) {
        const sessionId = sessionIds.get(request.session_id);
        const actorEntityId = entityIds.get(request.actor_entity_id);
        if (!sessionId || !actorEntityId) continue;
        const requestId = randomUUID();
        rollRequestIds.set(request.id, requestId);
        db.prepare(`INSERT INTO roll_requests
          (id, campaign_id, session_id, actor_entity_id, player_message_id, provider, prompt,
           scene_index, setup_narration, activation_json, request_kind, label, pool_description,
           base_dice, effect_snapshot_json, normal_dice, hunger_dice, difficulty, status, created_at, resolved_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            requestId,
            importedId,
            sessionId,
            actorEntityId,
            messageIds.get(request.player_message_id) || null,
            request.provider,
            request.prompt,
            request.scene_index,
            request.setup_narration,
            request.activation_json || '{}',
            request.request_kind || 'roll',
            request.label,
            request.pool_description,
            request.base_dice ?? null,
            remapForkJsonText(request.effect_snapshot_json || '[]', effectIds),
            request.normal_dice,
            request.hunger_dice,
            request.difficulty,
            request.status || 'resolved',
            request.created_at || timestamp,
            request.resolved_at,
          );
      }
      for (const roll of payload.rollRecords || []) {
        const sessionId = sessionIds.get(roll.session_id);
        if (!sessionId) continue;
        const rollId = randomUUID();
        rollRecordIds.set(roll.id, rollId);
        db.prepare(`INSERT INTO roll_records
          (id, campaign_id, session_id, actor_entity_id, roll_request_id, label,
           pool_description, base_dice, effect_snapshot_json, result_json, ownership, created_at,
           consumed_at, consumed_by_message_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            rollId,
            importedId,
            sessionId,
            entityIds.get(roll.actor_entity_id) || null,
            rollRequestIds.get(roll.roll_request_id) || null,
            roll.label,
            roll.pool_description,
            roll.base_dice ?? null,
            remapForkJsonText(roll.effect_snapshot_json || '[]', effectIds),
            roll.result_json,
            roll.ownership || 'player_physical',
            roll.created_at || timestamp,
            roll.consumed_at,
            messageIds.get(roll.consumed_by_message_id) || null,
          );
      }
      for (const relationship of world.relationships || []) {
        const fromId = entityIds.get(relationship.from_entity_id);
        const toId = entityIds.get(relationship.to_entity_id);
        if (!fromId || !toId) continue;
        db.prepare(`INSERT INTO relationships
          (id, campaign_id, from_entity_id, to_entity_id, kind, value, visibility, provenance, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), importedId, fromId, toId, relationship.kind, relationship.value, relationship.visibility, relationship.provenance, timestamp);
      }
      for (const memory of world.relationshipMemories || []) {
        const sourceId = entityIds.get(memory.source_entity_id);
        const targetId = entityIds.get(memory.target_entity_id);
        if (!sourceId || !targetId || sourceId === targetId) continue;
        db.prepare(`INSERT OR IGNORE INTO relationship_memories
          (id, campaign_id, source_entity_id, target_entity_id, current_feeling, reason,
           scores_json, debts_json, promises_json, leverage_json, boundaries_json,
           shared_history_json, notes, visibility, provenance, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), importedId, sourceId, targetId,
            memory.current_feeling || '', memory.reason || '',
            memory.scores_json || '{}', memory.debts_json || '[]', memory.promises_json || '[]',
            memory.leverage_json || '[]', memory.boundaries_json || '[]', memory.shared_history_json || '[]',
            memory.notes || '', memory.visibility === 'player' ? 'player' : 'gm',
            memory.provenance || 'imported', memory.created_at || timestamp, timestamp);
      }
      for (const fact of world.facts || []) {
        factIds.set(fact.id, randomUUID());
      }
      for (const fact of world.facts || []) {
        const factId = factIds.get(fact.id);
        db.prepare(`INSERT INTO facts
          (id, campaign_id, subject_entity_id, predicate, content, visibility, provenance, source,
           created_at, retired_at, effective_from, effective_until, stale_at, stale_reason, retirement_reason)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(factId, importedId, entityIds.get(fact.subject_entity_id) || null, fact.predicate, fact.content,
            fact.visibility, fact.provenance, fact.source, fact.created_at || timestamp, fact.retired_at,
            fact.effective_from || null, fact.effective_until || null, fact.stale_at || null,
            fact.stale_reason || '', fact.retirement_reason || '');
      }
      for (const fact of world.facts || []) {
        if (!fact.supersedes_fact_id || !factIds.has(fact.supersedes_fact_id)) continue;
        db.prepare('UPDATE facts SET supersedes_fact_id = ? WHERE id = ? AND campaign_id = ?')
          .run(factIds.get(fact.supersedes_fact_id), factIds.get(fact.id), importedId);
      }
      for (const knowledge of world.entityKnowledge || []) {
        const entityId = entityIds.get(knowledge.entity_id);
        const factId = factIds.get(knowledge.fact_id);
        if (!entityId || !factId) continue;
        db.prepare(`INSERT INTO entity_knowledge
          (id, campaign_id, entity_id, fact_id, confidence, visibility, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), importedId, entityId, factId, knowledge.confidence, knowledge.visibility, knowledge.created_at || timestamp);
      }
      for (const event of world.events || []) {
        const eventId = randomUUID();
        eventIds.set(event.id, eventId);
        const eventPayloadIdMap = new Map([
          [payload.campaign.id, importedId],
          ...sessionIds,
          ...messageIds,
          ...entityIds,
          ...factIds,
        ]);
        db.prepare(`INSERT INTO events
          (id, campaign_id, occurred_at, type, summary, payload_json, provenance, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            eventId,
            importedId,
            event.occurred_at,
            event.type,
            event.summary,
            remapForkJsonText(event.payload_json, eventPayloadIdMap),
            event.provenance,
            event.created_at || timestamp,
          );
      }
      for (const clock of world.clocks || []) {
        db.prepare(`INSERT INTO clocks
          (id, campaign_id, name, current_value, target_value, visibility, description, status, provenance, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), importedId, clock.name, clock.current_value, clock.target_value, clock.visibility,
            clock.description, clock.status, clock.provenance, clock.created_at || timestamp, timestamp);
      }
      if (world.sceneState) {
        db.prepare(`INSERT INTO scene_states
          (campaign_id, location, summary, participants_json, visible_threats_json, open_questions_json, gm_notes_json, zones_json, routes_json, recent_beats_json, provenance, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(importedId, world.sceneState.location || '', world.sceneState.summary || '',
            world.sceneState.participants_json || '[]', world.sceneState.visible_threats_json || '[]',
            world.sceneState.open_questions_json || '[]', world.sceneState.gm_notes_json || '[]',
            world.sceneState.zones_json || '[]',
            world.sceneState.routes_json || '[]',
            world.sceneState.recent_beats_json || '[]',
            world.sceneState.provenance || 'imported', world.sceneState.created_at || timestamp, timestamp);
      }
      for (const agenda of world.agendas || []) {
        const pressure = Number.isInteger(agenda.pressure) ? agenda.pressure : 0;
        const pressureBand = agenda.last_pressure_band || agendaPressureBand(pressure);
        const consequences = agenda.consequence_json || JSON.stringify(defaultAgendaConsequences(agenda.name, starter));
        db.prepare(`INSERT INTO agendas
          (id, campaign_id, owner_entity_id, name, goal, current_step, pressure, status, visibility, provenance, consequence_json, last_pressure_band, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), importedId, null, agenda.name, agenda.goal, agenda.current_step,
            agenda.pressure, agenda.status, agenda.visibility, agenda.provenance || 'imported',
            consequences, pressureBand, agenda.created_at || timestamp, timestamp);
      }
      for (const item of world.planningItems || []) {
        const itemId = randomUUID();
        planningItemIds.set(item.id, itemId);
        db.prepare(`INSERT INTO chronicle_planning_items
          (id, campaign_id, parent_id, kind, title, summary, details, status, importance, visibility,
           requiredness, tone, dramatic_question, tags_json, linked_entities_json, secrets_json,
           clues_json, hooks_json, notes, provenance, created_at, updated_at, used_at)
          VALUES (?, ?, null, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            itemId,
            importedId,
            PLANNING_ITEM_KINDS.has(item.kind) ? item.kind : 'other',
            item.title || 'Imported planning item',
            item.summary || '',
            item.details || '',
            PLANNING_ITEM_STATUSES.has(item.status) ? item.status : 'planned',
            PLANNING_ITEM_IMPORTANCE.has(item.importance) ? item.importance : 'flexible',
            item.visibility === 'player' ? 'player' : 'gm',
            PLANNING_ITEM_REQUIREDNESS.has(item.requiredness) ? item.requiredness : 'optional',
            item.tone || '',
            item.dramatic_question || '',
            item.tags_json || '[]',
            item.linked_entities_json || '[]',
            item.secrets_json || '[]',
            item.clues_json || '[]',
            item.hooks_json || '[]',
            item.notes || '',
            item.provenance || 'imported',
            item.created_at || timestamp,
            timestamp,
            item.used_at || null,
          );
      }
      for (const item of world.planningItems || []) {
        if (!item.parent_id || !planningItemIds.has(item.id) || !planningItemIds.has(item.parent_id)) continue;
        db.prepare('UPDATE chronicle_planning_items SET parent_id = ? WHERE id = ? AND campaign_id = ?')
          .run(planningItemIds.get(item.parent_id), planningItemIds.get(item.id), importedId);
      }
      for (const note of world.campaignNotes || []) {
        db.prepare(`INSERT INTO campaign_notes
          (id, campaign_id, session_id, title, body, category, visibility, status, pinned, related_entities_json, created_at, updated_at, archived_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            randomUUID(),
            importedId,
            sessionIds.get(note.session_id) || null,
            note.title || 'Imported note',
            note.body || '',
            CAMPAIGN_NOTE_CATEGORIES.has(note.category) ? note.category : 'general',
            note.visibility === 'player' ? 'player' : 'gm',
            CAMPAIGN_NOTE_STATUSES.has(note.status) ? note.status : 'active',
            note.pinned ? 1 : 0,
            note.related_entities_json || '[]',
            note.created_at || timestamp,
            timestamp,
            note.archived_at || null,
          );
      }
      for (const record of world.progressionRecords || []) {
        const entityId = entityIds.get(record.entity_id);
        if (!entityId) continue;
        db.prepare(`INSERT INTO character_progression_records
          (id, campaign_id, session_id, entity_id, kind, amount, reason, trait_category, trait_name, from_value, to_value, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(
            randomUUID(),
            importedId,
            sessionIds.get(record.session_id) || null,
            entityId,
            ['award', 'spend', 'adjust'].includes(record.kind) ? record.kind : 'award',
            Number.isInteger(record.amount) ? record.amount : 0,
            record.reason || 'Imported progression record.',
            record.trait_category || null,
            record.trait_name || null,
            Number.isInteger(record.from_value) ? record.from_value : null,
            Number.isInteger(record.to_value) ? record.to_value : null,
            record.notes || '',
            record.created_at || timestamp,
          );
      }
    }

    for (const action of payload.actionRecords || []) {
      const sessionId = sessionIds.get(action.session_id);
      const playerMessageId = messageIds.get(action.player_message_id);
      if (!sessionId || !playerMessageId) continue;
      const actionId = randomUUID();
      actionIds.set(action.id, actionId);
      db.prepare(`INSERT INTO action_records
        (id, campaign_id, session_id, player_message_id, input_text, lore_context_json, telemetry_json, proposal_json, accepted_json, rejected_json, status, created_at, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(actionId, importedId, sessionId, playerMessageId, action.input_text, action.lore_context_json || '[]',
          action.telemetry_json || '{}',
          action.proposal_json, action.accepted_json, action.rejected_json, action.status, action.created_at || timestamp, action.completed_at);
    }

    for (const review of payload.turnReviews || []) {
      const sessionId = sessionIds.get(review.session_id);
      const playerMessageId = messageIds.get(review.player_message_id);
      if (!sessionId || !playerMessageId) continue;
      const proposals = parseJsonArray(review.proposal_json);
      const validation = review.status === 'pending'
        ? validateWorldUpdates(db, importedId, proposals)
        : {
            accepted: parseJsonArray(review.accepted_json),
            rejected: parseJsonArray(review.rejected_json),
          };
      db.prepare(`INSERT INTO turn_reviews
        (id, campaign_id, session_id, player_message_id, storyteller_reply, summary_content,
         provider, model, input_text, lore_context_json, telemetry_json, proposal_json,
         accepted_json, rejected_json, risks_json, status, resolution_note, created_at, resolved_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          randomUUID(),
          importedId,
          sessionId,
          playerMessageId,
          review.storyteller_reply,
          review.summary_content,
          review.provider,
          review.model,
          review.input_text,
          review.lore_context_json || '[]',
          review.telemetry_json || '{}',
          JSON.stringify(proposals),
          JSON.stringify(validation.accepted),
          JSON.stringify(validation.rejected),
          review.risks_json || '[]',
          ['pending', 'approved', 'rejected'].includes(review.status) ? review.status : 'rejected',
          review.resolution_note || '',
          review.created_at || timestamp,
          review.resolved_at || null,
        );
    }

    const journalEntryMaps = {
      message: messageIds,
      roll: rollRecordIds,
      event: eventIds,
      action: actionIds,
    };
    for (const curation of payload.journalCuration || []) {
      const sessionId = sessionIds.get(curation.session_id);
      const separator = String(curation.entry_id || '').indexOf(':');
      if (!sessionId || separator < 1) continue;
      const kind = curation.entry_id.slice(0, separator);
      const sourceId = curation.entry_id.slice(separator + 1);
      const entryId = journalEntryMaps[kind]?.get(sourceId);
      if (!entryId) continue;
      db.prepare(`INSERT INTO journal_entry_curation
        (campaign_id, session_id, entry_id, important, hidden, excluded, pinned,
         correction, note, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(
          importedId,
          sessionId,
          `${kind}:${entryId}`,
          curation.important || 0,
          curation.hidden || 0,
          curation.excluded || 0,
          curation.pinned || 0,
          curation.correction || '',
          curation.note || '',
          curation.created_at || timestamp,
          timestamp,
        );
    }

    const attentionIdMap = new Map([
      [payload.campaign.id, importedId],
      ...sessionIds,
      ...messageIds,
      ...loreSourceIds,
      ...entityIds,
      ...effectIds,
      ...factIds,
      ...eventIds,
      ...planningItemIds,
      ...rollRequestIds,
      ...rollRecordIds,
      ...actionIds,
    ]);
    for (const acknowledgement of payload.gmAttentionAcknowledgements || []) {
      const itemId = remapEmbeddedIds(acknowledgement.item_id, attentionIdMap);
      if (!itemId) continue;
      db.prepare(`INSERT OR REPLACE INTO gm_attention_acknowledgements
        (campaign_id, item_id, note, acknowledged_at) VALUES (?, ?, ?, ?)`)
        .run(importedId, itemId, acknowledgement.note || '', acknowledgement.acknowledged_at || timestamp);
    }

    setSelectedCampaignId(db, importedId);
  });

  importTransaction();
  return getCampaignState(importedId);
}
