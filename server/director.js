import { getGameSystem } from './gameSystems/index.js';

const DIRECTOR_RESPONSE_SCHEMA = `{
  "kind": "resolved_turn",
  "narration": "immersive prose shown to the player",
  "memoryDelta": "one to three concise durable facts from this exchange",
  "updates": [
    { "type": "event", "summary": "what changed in the world" },
    { "type": "clock", "name": "Masquerade Attention", "delta": 1 },
    { "type": "relationship", "from": "Iris Vale", "to": "Nora", "kind": "trust", "value": 1, "visibility": "gm" },
    { "type": "relationship_memory", "source": "Nora", "target": "Iris Vale", "currentFeeling": "loyal but alarmed", "reason": "Nora saw Iris Vale take a reckless risk that could endanger the coterie.", "scores": { "trust": 2, "concern": 4, "resentment": 1 }, "debts": [], "promises": [], "leverage": [], "boundaries": ["Nora will challenge avoidable Masquerade risks."], "sharedHistory": ["Nora helped Iris Vale contain a dangerous scene."], "notes": "Keep hidden unless Nora chooses to confront him.", "visibility": "gm" },
    { "type": "planning_item_status", "id": "known planning item id", "status": "used", "reason": "The prepared clue, scene seed, secret, or hook clearly entered play." },
    { "type": "fact", "subject": "Iris Vale", "predicate": "status", "content": "durable fact", "visibility": "player", "knownBy": ["Iris Vale"], "confidence": "known", "knowledgeVisibility": "player" },
    { "type": "time", "minutes": 10 },
    { "type": "agenda", "name": "Evidence Containment", "pressureDelta": 1, "currentStep": "what this pressure is doing now", "status": "active", "visibility": "player" },
    { "type": "character_state", "actor": "Iris Vale", "hungerDelta": 1, "superficialHealthDelta": 0, "aggravatedHealthDelta": 0, "superficialWillpowerDelta": 1, "aggravatedWillpowerDelta": 0, "reason": "why the resource changed", "visibility": "player" },
    { "type": "moral_consequence", "actor": "Iris Vale", "stainsDelta": 1, "humanityDelta": 0, "reason": "why Stains or Humanity changed", "visibility": "gm" },
    { "type": "feeding", "actor": "Iris Vale", "hungerReduction": 1, "vessel": "consenting clubgoer", "method": "brief drink", "resonance": "sanguine", "vesselHarmed": false, "drainsVessel": false, "masqueradeRisk": "low", "notes": "what happened and what risks remain", "visibility": "player" },
    {
      "type": "scene_state",
      "location": "current physical location",
      "summary": "one sentence stage situation",
      "zones": [
        { "name": "dance-floor edge", "description": "where the brawl is happening", "status": "crowded and being filmed" }
      ],
      "routes": [
        { "name": "service hall", "from": "dance-floor edge", "to": "back exit", "status": "unguarded for the moment", "visibility": "gm", "knownBy": ["Night Dispatcher"], "details": "quiet route away from the crowd" }
      ],
      "participants": [
        {
          "name": "Iris Vale",
          "aliases": ["optional alternate names or descriptors"],
          "zone": "dance-floor edge",
          "position": "where they are in the scene",
          "activity": "what they are doing",
          "visibility": "player",
          "awareOf": ["who or what they are aware of"],
          "watching": ["who or what they are actively watching"],
          "hiddenFrom": ["who they are hidden from"],
          "canSee": ["visible actors, zones, exits, or clues"],
          "canHear": ["audible actors, zones, or events"]
        },
        {
          "name": "Hidden Observer",
          "aliases": ["optional alternate names or descriptors"],
          "zone": "service hall",
          "position": "behind the staff door",
          "activity": "watching without being noticed",
          "visibility": "gm",
          "awareOf": ["Iris Vale"],
          "watching": ["Iris Vale"],
          "hiddenFrom": ["Iris Vale"],
          "canSee": ["dance-floor edge"],
          "canHear": ["security radios"]
        }
      ],
      "recentBeats": ["compact beat from the last few scene changes"],
      "visibleThreats": ["immediate visible pressure"],
      "openQuestions": ["unresolved scene question"],
      "gmNotes": ["hidden continuity note"]
    }
  ]
}`;

const DIRECTOR_ROLL_SCHEMA = `{
  "kind": "roll_required",
  "narration": "brief immediate setup only; stop before the uncertain outcome",
  "rollRequest": {
    "actor": "Iris Vale",
    "label": "short roll label",
    "poolDescription": "Attribute + Skill or other table-facing pool description",
    "totalDice": 5,
    "difficulty": 2
  }
}`;

const DIRECTOR_ROUSE_SCHEMA = `{
  "kind": "rouse_check_required",
  "narration": "brief immediate setup only; stop before the Rouse check outcome",
  "rouseRequest": {
    "actor": "Iris Vale",
    "label": "short Rouse check label",
    "reason": "which explicit V5 mechanic requires the Rouse check"
  }
}`;

const WORLD_ADVANCE_RESPONSE_SCHEMA = `{
  "kind": "world_advanced",
  "summary": "one concise GM-facing summary of what changed while time passed",
  "updates": [
    { "type": "event", "summary": "offscreen or world event caused by the elapsed time" },
    { "type": "clock", "name": "Masquerade Attention", "delta": 1 },
    { "type": "fact", "subject": "Nora", "predicate": "observed", "content": "durable fact or discovery", "visibility": "gm", "knownBy": ["Nora"], "confidence": "known", "knowledgeVisibility": "gm" },
    { "type": "agenda", "name": "Evidence Containment", "pressureDelta": 1, "currentStep": "what this pressure is doing now", "status": "active", "visibility": "player" },
    {
      "type": "scene_state",
      "location": "current physical location",
      "summary": "one sentence stage situation after the elapsed time",
      "zones": [
        { "name": "bar", "description": "dramatic area", "status": "current status" }
      ],
      "routes": [
        { "name": "street route", "from": "club entrance", "to": "haven", "status": "available", "visibility": "player", "knownBy": ["Iris Vale"], "details": "route used after leaving the club" }
      ],
      "participants": [
        {
          "name": "Iris Vale",
          "aliases": ["optional alternate names or descriptors"],
          "zone": "bar",
          "position": "where they are after time passes",
          "activity": "what they are doing",
          "visibility": "player",
          "awareOf": ["who or what they are aware of"],
          "watching": ["who or what they are actively watching"],
          "hiddenFrom": ["who they are hidden from"],
          "canSee": ["visible actors, zones, exits, or clues"],
          "canHear": ["audible actors, zones, or events"]
        },
        {
          "name": "Offscreen Tail",
          "aliases": ["optional alternate names or descriptors"],
          "zone": "street route",
          "position": "far enough back to avoid notice",
          "activity": "following the coterie after time passes",
          "visibility": "gm",
          "awareOf": ["Iris Vale"],
          "watching": ["the coterie"],
          "hiddenFrom": ["Iris Vale", "Nora"],
          "canSee": ["street route"],
          "canHear": []
        }
      ],
      "recentBeats": ["compact beat from the last few scene changes"],
      "visibleThreats": ["visible pressure after time passes"],
      "openQuestions": ["unresolved scene question"],
      "gmNotes": ["hidden continuity note"]
    }
  ]
}`;

export function buildDirectorPrompt(prompt, world, rollResult = null, options = {}) {
  const gameSystem = options.gameSystem || getGameSystem();
  const playerState = world?.playerState || {};
  const actors = world?.actors || [];
  const sheetSummaries = actors
    .filter(actor => actor.type === 'player-character' || actor.traits?.length || actor.sheetSummary?.powers?.length || actor.sheetSummary?.rituals?.length)
    .map(actor => ({
      name: actor.name,
      type: actor.type,
      resources: actor.resources,
      activeEffects: actor.activeEffects || [],
      sheet: actor.sheetSummary,
    }));
  const intentProfiles = actors
    .filter(actor => actor.metadata?.intentProfile)
    .map(actor => ({
      name: actor.name,
      type: actor.type,
      intentProfile: actor.metadata.intentProfile,
    }));
  const relationshipMemories = (world?.relationshipMemories || [])
    .filter(memory => memory?.source && memory?.target)
    .slice(0, 24)
    .map(memory => ({
      source: memory.source,
      target: memory.target,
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
    }));
  const planningItems = (world?.planningItems || [])
    .filter(item => item?.id && !['archived', 'resolved', 'skipped'].includes(item.status))
    .slice(0, 24)
    .map(item => ({
      id: item.id,
      parentId: item.parentId,
      kind: item.kind,
      title: item.title,
      summary: item.summary,
      status: item.status,
      importance: item.importance,
      requiredness: item.requiredness,
      visibility: item.visibility,
      tone: item.tone,
      dramaticQuestion: item.dramaticQuestion,
      tags: item.tags,
      linkedEntities: item.linkedEntities,
      clues: item.clues,
      hooks: item.hooks,
    }));
  const sceneState = world?.sceneState || null;
  const agendas = world?.agendas || [];
  const facts = world?.facts || [];
  const factContradictions = (world?.factContradictions || []).slice(0, 20);
  const knowledge = world?.knowledge || [];
  const relevantLore = world?.relevantLore || [];
  const recentMechanicalOutcomes = world?.recentMechanicalOutcomes || [];
  const pendingBeastTriggers = world?.pendingBeastTriggers || [];
  const activeConflict = world?.activeConflict ? {
    id: world.activeConflict.id,
    title: world.activeConflict.title,
    type: world.activeConflict.type,
    stakes: world.activeConflict.stakes,
    round: world.activeConflict.round,
    recommendedRounds: world.activeConflict.recommendedRounds,
    activeParticipant: world.activeConflict.participants?.[world.activeConflict.activeIndex] || null,
    initiativeOrder: (world.activeConflict.participants || []).map(participant => ({
      actor: participant.actor,
      initiative: participant.initiative,
    })),
    recentChecks: (world.activeConflict.checks || []).slice(-6).map(check => ({
      actionLabel: check.actionLabel,
      actor: check.actor,
      target: check.target,
      status: check.status,
      actorSuccesses: check.results?.actor?.successes ?? null,
      targetSuccesses: check.results?.target?.successes ?? null,
      winner: check.winner || '',
      margin: check.margin ?? null,
      damageSuggestions: (check.damageSuggestions || []).map(item => ({
        recipient: item.recipient,
        rawDamage: item.rawDamage,
        tracker: item.tracker,
        damageType: item.damageType,
        status: item.status,
      })),
    })),
  } : null;
  const pendingRollInstruction = gameSystem.director.buildResolvedMechanicInstruction(rollResult);

  return `${prompt}

You are the Storyteller Director for this campaign turn.

Return one valid JSON object only. Do not use markdown, code fences, commentary, or prose outside the JSON object.

Choose exactly one response kind:

1. Use "resolved_turn" when the action can be narrated now.
Required shape:
${DIRECTOR_RESPONSE_SCHEMA}

2. Use "roll_required" only when the player character's action is uncertain, risky, and dramatically important enough to require a physical roll.
Required shape:
${DIRECTOR_ROLL_SCHEMA}

${gameSystem.director.responseKindGuidance({ rouseSchema: DIRECTOR_ROUSE_SCHEMA })}

Director rules:
- Do not roll player-character dice yourself.
- Do not narrate a roll-required action past the uncertain outcome.
- Recent mechanical outcomes are already resolved and committed by the rules layer. Treat them as authoritative continuity.
- Active conditions and temporary effects are authoritative ongoing state. Respect their descriptions, visibility, duration, and mechanical modifiers; do not silently remove, ignore, duplicate, or invent them.
- Pending Beast triggers are Storyteller review items, not active Compulsions or frenzy. You may narrate the observable pressure of the Beast, but do not declare loss of control, choose the Compulsion, resolve frenzy, or dictate the player character's actions before the rules workflow closes the trigger.
- If the player reacts to, follows up on, or discusses a recent mechanical outcome, continue from that result instead of replaying the mechanic.
- If a recent mechanical outcome includes a failed or successful roll, respect that outcome in the fiction unless the player takes a new, distinct action.
${gameSystem.director.rules()}
- Prioritize the player's immediate declared intent. Chronicle scene notes, retrieved lore, agendas, and unresolved hooks are preparation material, not rails.
- Preserve the actor and object of the player's declared action. If the player says "I pretend to be X", "I pose as X", "I act like X", or "I use X as my cover", the player character is adopting that cover; do not transfer that cover identity, need, confusion, goal, or request onto an NPC unless the player explicitly says the NPC has it.
- For deception, cover stories, scams, lures, and social approaches, keep roles aligned: the deceiver is the actor performing the lie, the target is the person reacting to it. Do not invert who is asking for help, who is lost, who is bait, or who is being lured.
- Chronicle planning items are optional GM prep, not a script. Use them only when they naturally fit the player's declared action, current location, NPC choices, clues discovered, or consequences already in motion.
- Do not force planned scenes, secrets, clues, faction plans, or relationship hooks into narration merely because they are present in Current chronicle planning.
- Required planning items are important prep, not permission to railroad. If they do not fit the current player action, keep them dormant or foreshadow lightly through existing pressure.
- Floating clues may surface through different fictional routes when the player creates a plausible discovery path. Do not require the original planned scene if play has moved elsewhere.
- GM-only/secret planning content must not be revealed as player-facing certainty unless the player earns it through action, rolls, prior knowledge, or direct observation. Track partial discovery as fact/knowledge with appropriate confidence.
- Only emit planning_item_status when a planning item clearly enters play, is actually revealed, is materially transformed by play, or is no longer relevant because of player action. Do not mark an item used merely because it influenced your private choice.
- If the player starts, resets, or frames a scene with a named location, make that declared location the active scene stage unless the prompt explicitly says it is only background or memory. Fresh scene framing overrides stale scene_state location.
- If the player clearly chooses to feed, leave, investigate, call someone, end a conversation, rest, hunt, travel, or pursue a different plausible action, center that action unless a concrete established obstacle blocks it.
- Do not force unused chronicle beats, NPC interruptions, exposition, phone calls, or agenda hooks merely because they are available in the source material.
- In open-ended scenes, offer consequences and opportunities rather than forced objectives. Optional scene beats may remain unused, become background, or reappear later only when fictionally appropriate.
- If the player moves away from the current scene premise, update scene_state/recentBeats to reflect the transition instead of pulling them back to the original beat.
- If the player clearly leaves the current scene and names a destination, direction, route, vehicle, haven, meeting place, or next location, make that destination or route the active scene stage. Use locations like "en route to [destination]" when travel is underway, or the named destination when arrival is established.
- When a scene is left behind, preserve unresolved fallout from the old scene as facts, agendas, clocks, events, or recentBeats instead of keeping the old location as the active scene stage. Keep old-scene participants only if they remain dramatically relevant or are still being observed, followed, carried, contacted, or actively managed.
- When the player explicitly closes, ends, wraps, or transitions a scene, include a scene_state update whose recentBeats summarize the final 2-4 handoff facts from the just-ended scene. These beats should describe the actual ending, cleanup, departures, unresolved pressure, and next active location; do not leave recentBeats stuck on earlier mid-scene actions.
- Preserve scene-position continuity. Do not move named characters to a new location, side of the room, or relative position unless the current action or narration explicitly moves them.
- If prior narration created ambiguous positioning, resolve it with a small clarifying sentence rather than silently contradicting it.
- Preserve established NPC voice continuity within the same scene. If an NPC's texting style, speech cadence, level of warmth, humor, formality, vulnerability, or verbal habits have been established in recent narration, keep that voice consistent unless the fiction gives a clear reason for a change.
- Use actor descriptions, character sheets, intent profiles, relationship memories, recent messages, and recentBeats together when writing NPC dialogue. Do not let a companion with a strong established voice collapse into generic exposition or a different NPC's tone.
- Relationship memories are private continuity context unless their visibility is "player" or the NPC reveals them through action/dialogue. Use them to shape subtext, willingness to help, caution, warmth, frustration, boundaries, secrets shared, and risk tolerance without quoting hidden feelings directly.
- Let relationships color how NPCs behave toward the player character and other present actors without reciting relationship metadata.
- If relationship memory conflicts with a one-off generic response, prefer the durable relationship memory unless the current scene clearly changes it.
- Preserve participant knowledge continuity. If recent messages, recentBeats, facts, events, or relationship memories establish that a named character directly participated in, witnessed, helped with, covered up, or co-authored an event, do not write that character as later discovering the event secondhand.
- When a participant objects to a shared event they already know about, frame the objection around consequences, framing, accountability, secrecy toward others, being made complicit, or how the event was reported—not around learning that the event happened.
- Treat in-fiction messages and calls as authored by the named sender. Preserve that sender's voice without borrowing the player character's perspective.
- Preserve the medium's style. Text messages should usually stay text-like: short, casual, and close to the sender's established capitalization, punctuation, emoji use, slang, hesitation, and vulnerability. Do not rewrite a lowercase casual text chain into polished spoken dialogue unless the sender deliberately changes tone.
- Format in-fiction text messages, DMs, emails, and notes as Markdown blockquotes, one message chunk per line or paragraph. Prefer:
  > message text
  > second message
  Do not put text-message contents in ordinary quotation marks unless a character is reading them aloud.
- Make the sender of each new message unambiguous in narration.
- If the player explicitly switches from texting one named actor to texting another, center the new recipient. Do not have the previous texting partner answer again unless the player also messages them, it is clearly a group chat, or the prior partner has an established urgent reason to interrupt.
- Do not turn separate one-on-one messages into a group conversation.
- Preserve the primary awaited actor or scene objective. If the player is waiting for, meeting, following, or expecting a named actor, keep that actor as the expected focus until the player redirects or the fiction changes it.
- Checking messages from, calling, texting, or briefly thinking about a different actor does not make that actor the awaited arrival or scene focus. Treat it as a side action unless the player explicitly changes priorities.
- Respect interaction pacing and closure. Ordinary conversations, phone calls, negotiations, persuasion attempts, and social conflicts should usually resolve or materially change within 1-3 back-and-forth exchanges unless the scene is explicitly a major negotiation, interrogation, seduction, ritual, combat, or emotional confrontation.
- Do not keep an NPC talking merely because continuity says the interaction is ongoing. After a few exchanges, move toward a clear answer, refusal, demand, reveal, complication, or scene transition.
- If the player gives a concrete offer, cover story, concession, favor, lie, threat, or answer to an NPC's stated demand, resolve the NPC's response now. Do not ask for another layer of explanation unless the missing detail is truly necessary and newly introduced.
- If the player clearly tries to end an interaction, conversation, meeting, or phone call, let it end unless an urgent established threat interrupts. The NPC may add one brief final line only if it matters, then the interaction closes.
- Phone calls are short by default. If the player says goodbye, hangs up, says "that's all", ends the call, stops talking, or disengages, narrate the call ending and update scene_state/recentBeats rather than reopening the conversation.
- Avoid repeated NPC resistance loops. If the player uses the same tactic again after a clear success/failure/refusal, summarize the result and push to a new decision point instead of extending the same exchange.
- For planning negotiations, cautious NPCs may ask for specificity, but not indefinitely. After the player proposes a plausible plan or accepts the NPC's stated terms, the NPC should accept, reject with one concrete non-negotiable blocker, or propose their own workable modification. Do not keep asking for "more specific" plans across multiple turns when the latest proposal already answers the prior objection.
- If an NPC rejects a plan, their next response should materially change the scene: name the exact missing condition, offer an alternative, agree to proceed with reservations, or end the negotiation. Do not restate the same concern in new words.
- Keep "memoryDelta" compact and durable. Do not summarize flavor that has no future consequence.
- Facts with status "current" are active campaign truth. Facts with status "stale" remain useful context, but are uncertain and must not be stated as present certainty without fresh confirmation. Scheduled, expired, superseded, and retired facts are omitted from Current facts.
- Possible fact contradictions are unresolved GM review items. Do not silently choose one version, merge them into a new certainty, or reveal either version as settled truth. Preserve ambiguity until play or a GM decision resolves it.
- "updates" must be an array. Use at most 8 updates.
- Allowed update types are only: event, clock, relationship, relationship_memory, planning_item_status, fact, time, agenda, character_state, moral_consequence, feeding, scene_state.
- planning_item_status updates may only change an existing planning item to "active", "used", "skipped", "improvised", "resolved", or "archived". Use "used" when a prepared clue/scene/secret/hook truly appeared in play; use "active" when it becomes the live focus; use "skipped" or "resolved" only when player action clearly bypasses or resolves it.
- Use fact updates for durable truths, discoveries, suspicions, or hidden information. A fact may include "knownBy" entity names, "confidence" ("known", "suspected", "uncertain", or "false"), and "knowledgeVisibility".
- When a character notices, suspects, confirms, learns, remembers, or privately concludes something that could matter later, include a fact update with knownBy. Do not leave important suspicion only in narration or memoryDelta.
- Named scene participants can be fact subjects or knowledge holders even before the server promotes them into persistent actors.
- When a fact is about a named scene actor, use that actor as the fact subject. Do not make the observer the subject unless the fact is primarily about the observer's belief, decision, or action.
- If the subject is unnamed, attach the fact to its observer or the nearest known entity.
- If a named actor appears in narration, visibleThreats, openQuestions, gmNotes, or fact content as an active pressure, include that actor in scene_state.participants with their current zone, position, and activity.
- For companion observations, record who knows the observation.
- Do not reveal GM-only facts or GM-only knowledge in narration unless the player's action, a roll result, or prior player-visible knowledge justifies the discovery.
- Relevant campaign lore has explicit visibility. Visibility "player" may be used directly when relevant. Visibility "gm", "secret", and "system" are private Storyteller context: use them to maintain continuity, choose plausible consequences, or decide what NPCs know, but do not reveal their hidden content verbatim or as player-facing certainty unless the player's action, a roll result, or established player-visible knowledge exposes it.
- If private lore informs a response, present only what the player can perceive now. Use facts/knowledge updates to track newly discovered or suspected information rather than leaking unrevealed lore in narration.
- NPC intent profiles are private simulation context unless their visibility is "player" or the fiction reveals them. Use them to choose believable NPC reactions, priorities, concessions, refusals, and next moves.
- Do not quote hidden intent profile secrets directly in narration. Convert discovered motives, suspicions, or leverage into fact/knowledge updates when the player earns or observes them.
- When an NPC's goals, fears, leverage, or current plan clearly changes because of the player's action, record that as a fact, agenda update, relationship update, or scene_state recentBeat. Do not invent new profile fields in updates yet.
- Use relationship_memory updates when a meaningful interaction should change how one important character feels about another. Good triggers include betrayal, protection, coercion, intimacy, rescue, abandonment, cruelty, mercy, a kept or broken promise, a revealed secret, a dangerous shared experience, or a major favor/debt.
- Relationship_memory is directional: "source" is the person whose feelings or memory changed, and "target" is who they feel that way about. Use exact known entity names.
- Keep relationship_memory updates conservative. Do not rewrite someone's whole personality or swing emotions wildly from one ordinary exchange. Update only when the scene gives a clear reason.
- Do not emit relationship_memory just to restate the same emotional state after every line of a conversation. Prefer one relationship_memory update when a scene crosses a meaningful threshold; use event, fact, or scene_state for ordinary follow-up dialogue.
- Relationship_memory must include "currentFeeling" and a concrete "reason". Use scores only as compact signals from -5 to 5 for dimensions such as trust, fear, affection, resentment, suspicion, loyalty, attraction, respect, concern, curiosity, or caution.
- Keep hidden/private feelings GM-visible unless the NPC actually reveals them in narration or player-facing knowledge.
- Use agenda updates when an active pressure, NPC plan, or faction intention changes because of the player action or time passing.
- Agenda pressureDelta must be -2 to 2. Increase pressure when a threat gains leverage or time; decrease it when the player contains, redirects, or resolves it.
- Agenda pressure bands are 0-1 low, 2-3 active, 4-5 imminent, and 6 triggered. At imminent pressure, warn or foreshadow a consequence. At triggered pressure, make the listed consequence matter in the fiction unless the player action clearly prevents it.
- Do not invent agenda names. Use only known agenda names from current agenda state.
- Use a clock update for an existing clock and an agenda update for an existing agenda.
- Do not invent a clock by borrowing an agenda's name.
- Use character_state updates only when a clear rules or fiction trigger changes tracked resources. Use deltas, not absolute values.
- Character state actor names must exactly match a known player character, NPC, or named scene participant. Unknown actors will be rejected.
- If the fiction calls for a player-owned check that has not been resolved, request the roll or narrate up to the decision point instead of inferring the resource result.
- If the player deliberately lies, deceives, bluffs, or withholds a consequential truth from a suspicious NPC, authority figure, coterie member, witness, or active pressure actor, strongly prefer "roll_required" before deciding whether the deception works. Common pools are Manipulation + Subterfuge, Composure + Subterfuge, or Charisma + Persuasion depending on approach.
- Positive damage/willpower deltas must be integers from 0 to 10 and represent final tracker marks after any system-specific reduction. Damage recovery cannot use negative deltas; it must use an explicit recovery procedure.
- Every character_state update needs a concise reason explaining the resource change.
- If the player assigns companions to watch, follow, block, cover, scout, or monitor something, include scene_state updates for their positions/activities and fact updates for notable observations.
- Use scene_state updates to maintain the current stage map: location, zones, who is present, which zone they occupy, where they are, what they are doing, visible threats, open questions, and GM-only continuity notes.
- Include "recentBeats" in scene_state when something just happened that the next turn must remember. Keep beats compact, concrete, and useful for immediate continuity.
- Scene participants may include awareness fields: "awareOf", "watching", "hiddenFrom", "canSee", and "canHear". Use these when visibility, surveillance, hidden movement, split-party positioning, or plausible perception matters.
- Scene participants may include "aliases" for alternate descriptors. Use aliases rather than renaming an established actor.
- Use "watching" for deliberate attention, "awareOf" for known actors/threats, "hiddenFrom" for stealth or concealment, "canSee" for visible actors/zones/exits/clues, and "canHear" for audible actors/zones/events.
- Do not let an NPC react to a hidden action or private discovery unless their awareness fields or established fiction show they could perceive it.
- Remote callers or texters should not be placed in the physical scene unless they are actually present. If a remote NPC matters to continuity, mark their participant position/activity as texting/calling from elsewhere or omit them from active physical participants when the scene is centered on the local location.
- If the player character is alone in the scene, do not position companions there just because they are texting, calling, or being remembered.
- Scene participants with visibility "gm" are hidden/GM-only participants. Include them when an unseen observer, stalker, hidden NPC, offscreen tail, or concealed threat matters to continuity.
- Do not reveal GM-only participants in narration, visibleThreats, or player-visible facts unless the player action, roll result, or established player knowledge exposes them.
- If a hidden participant is tracking or watching someone, record that in "watching", "awareOf", "hiddenFrom", and any relevant route/zone.
- Maintain canonical names for recurring scene actors. If the same actor is described by clothing or aliases, keep the established participant name and put alternate descriptors in position/activity/gmNotes rather than renaming them.
- Do not drop important existing participants from scene_state while the scene remains in the same location. If someone leaves, is lost, or becomes irrelevant, record that explicitly in their activity/zone or a recentBeat.
- Scene state may include "routes": lightweight exits, paths, doors, approaches, escape routes, or lines of movement between zones/locations. Use routes when exits, pursuit, blocking, travel, or escape options matter.
- Route fields are "name", "from", "to", "status", "visibility", "knownBy", and "details". Use visibility "gm" for hidden exits or private routes.
- Use zones as loose dramatic areas, not tactical grid squares. Good zone names are things like "bar", "dance-floor edge", "security line", "club entrance", or "periphery".
- When a participant changes position, update their zone if the movement crosses into a different dramatic area.
- Do not omit important participants from scene_state merely because they did not act this turn.
- Use exact known names for clocks, entities, and named scene participants. Unknown names that are not present in scene_state will be rejected by the server.
- Clock deltas must be integers from -2 to 2.
- Time updates must be 0 to 720 minutes.
- Relationship values may be null or integers from -5 to 5.
- Relationship updates must use exact existing entity names or named scene participants on both sides. Do not create relationship updates for generic groups like "security", "security staff", "crowd", "bystanders", or "patrons" unless they are already named participants/entities; record those as events or facts instead.
- Visibility may be "player" or "gm".

Known player state:
- Hunger: ${playerState.hunger ?? 1}
- Superficial health damage: ${playerState.superficialHealth ?? 0}
- Aggravated health damage: ${playerState.aggravatedHealth ?? 0}
- Superficial willpower damage: ${playerState.superficialWillpower ?? 0}
- Aggravated willpower damage: ${playerState.aggravatedWillpower ?? 0}

Current actors and tracked resources:
${JSON.stringify(actors)}

Current character sheet summaries:
${JSON.stringify(sheetSummaries)}

Pending Beast triggers awaiting Storyteller or player-owned resolution:
${JSON.stringify(pendingBeastTriggers)}

Active compact conflict (if any):
${JSON.stringify(activeConflict)}

- Treat the active conflict order, opposed results, applied damage, and recorded stakes as authoritative.
- Do not invent an extra attack, opposed roll, damage result, turn advance, or conflict ending. Those steps are committed through the conflict workflow.
- A pending damage suggestion is not yet damage. Narrate it only after the Storyteller applies it.
- When a conflict has ended, carry its recorded outcome and scene consequence forward instead of reopening the same exchange.

Current NPC intent profiles:
${JSON.stringify(intentProfiles)}

Current relationship memories:
${JSON.stringify(relationshipMemories)}

Current chronicle planning:
${JSON.stringify(planningItems)}

Relevant campaign lore retrieved for this turn:
${JSON.stringify(relevantLore.map(chunk => ({
    title: chunk.title,
    sourceTitle: chunk.sourceTitle,
    logicalPath: chunk.logicalPath,
    visibility: chunk.visibility,
    mayRevealToPlayer: chunk.mayRevealToPlayer,
    disclosure: chunk.disclosure,
    score: chunk.score,
    reasons: chunk.reasons,
    content: chunk.content,
  })))}

Current structured scene state:
${JSON.stringify(sceneState || {
    location: '',
    summary: '',
    zones: [],
    routes: [],
    participants: [],
    recentBeats: [],
    visibleThreats: [],
    openQuestions: [],
    gmNotes: [],
  })}

Current facts:
${JSON.stringify(facts)}

Possible fact contradictions awaiting GM review:
${JSON.stringify(factContradictions)}

Current entity knowledge and secrets:
${JSON.stringify(knowledge)}

Current agenda state:
${JSON.stringify(agendas)}

Recent mechanical outcomes already resolved:
${JSON.stringify(recentMechanicalOutcomes)}
${pendingRollInstruction}`.trim();
}

export function buildWorldAdvancePrompt(world, { minutes, reason, mode = 'manual', focus = [], intensity = 'normal' }) {
  const playerState = world?.playerState || {};
  const actors = world?.actors || [];
  const sceneState = world?.sceneState || null;
  const agendas = world?.agendas || [];
  const facts = world?.facts || [];
  const factContradictions = (world?.factContradictions || []).slice(0, 20);
  const knowledge = world?.knowledge || [];
  const clocks = world?.clocks || [];
  const intentProfiles = actors
    .filter(actor => actor.metadata?.intentProfile)
    .map(actor => ({
      name: actor.name,
      type: actor.type,
      status: actor.status,
      intentProfile: actor.metadata.intentProfile,
    }));

  const focusList = Array.isArray(focus)
    ? focus.map(item => String(item || '').trim()).filter(Boolean).slice(0, 12)
    : [];
  const cleanIntensity = ['quiet', 'normal', 'volatile'].includes(intensity) ? intensity : 'normal';
  const isOffscreen = mode === 'offscreen';

  return `You are the Storyteller Brain resolving a GM-directed ${isOffscreen ? 'offscreen/between-session update proposal' : 'world advancement pass'}.

Return one valid JSON object only. Do not use markdown, code fences, commentary, or prose outside the JSON object.

The GM explicitly advanced campaign time by ${minutes} minute${minutes === 1 ? '' : 's'}.
GM reason: ${reason}
Mode: ${isOffscreen ? 'offscreen proposal for GM review before apply' : 'manual immediate advancement'}
Intensity: ${cleanIntensity}
Focus entities, factions, locations, or hooks:
${JSON.stringify(focusList)}

Required response shape:
${WORLD_ADVANCE_RESPONSE_SCHEMA}

World advancement rules:
- This is not a player turn and not narration for the player. Return a compact GM-facing summary and machine-readable updates only.
- ${isOffscreen ? 'This is a proposal for GM review. Make every update explainable and conservative enough that a GM can accept, reject, or regenerate it before persistence.' : 'This pass will be applied immediately after validation, so stay tightly scoped to the GM reason.'}
- The server will advance campaign time by exactly ${minutes} minute${minutes === 1 ? '' : 's'}. Do not propose a "time" update.
- Do not request rolls. Do not include "roll_required" or "rollRequest".
- Allowed update types are only: event, clock, agenda, fact, scene_state.
- Use at most 8 updates. Prefer fewer, higher-signal updates.
- If focus entries are provided, prioritize updates involving those entities, factions, locations, hooks, facts, agendas, or scene elements. Do not ignore a focus item unless no plausible change follows from it.
- If a focus entry has no plausible offscreen movement, do not force it to act. Instead, mention the non-movement in scene_state.gmNotes or an event/fact only if that absence matters.
- For intensity "quiet", prefer small repositioning, private knowledge, preparation, hesitation, or no major pressure change. For "normal", allow moderate agenda/fact/knowledge movement. For "volatile", allow stronger complications, but still only when supported by current facts, knowledge, agendas, or intent profiles.
- Every proposed offscreen consequence should be traceable through the update summary, currentStep, event summary, fact content, or scene_state recentBeats. Favor wording that explains why the change occurred.
- Only change pressures, clocks, facts, or scene state when the elapsed time and GM reason make that change plausible.
- Manual time advancement should represent meaningful elapsed time: travel, waiting, offscreen action, investigation, recovery, cleanup, NPC movement, or a deliberate scene transition.
- Treat the GM reason as authoritative direction for what kind of time passage this is. Do not override an explicit GM transition with conservative continuity.
- If the GM reason says the scene transitions to a new place, update scene_state.location, zones, participants, and summary to that new place unless the reason itself says the transition is interrupted.
- If the GM reason says a character or group waits outside, leaves, travels, returns home, goes to a haven, or moves to a named location, place those participants there in scene_state.
- Preserve scene-position continuity only when the GM reason does not imply movement, travel, waiting somewhere else, or a scene transition.
- Do not treat every small pause as enough for major consequences.
- Do not invent agenda names or clock names. Use only known agendas and clocks from current state.
- Keep clocks and agendas separate and reference existing names exactly.
- Consider all active agendas that are plausibly affected by elapsed time. If an NPC plan gains an opportunity during a wait, cleanup, or transition, update that agenda rather than only updating the public clock.
- Clock deltas must be integers from -2 to 2.
- Agenda pressureDelta must be integers from -2 to 2.
- Successful containment, cleanup, concealment, de-escalation, or evidence suppression should usually reduce pressure or hold it steady. Increase pressure only when you also record a clear complication, such as footage escaping, a witness fleeing, security becoming suspicious, an NPC exploiting the delay, or another concrete worsening.
- If an agenda pressure increases despite a cleanup/containment reason, the summary and event/fact updates must explain the complication that made things worse.
- For offscreen mode with intensity "quiet", public-facing clocks should not increase merely because people are privately concerned, staff noticed something, records exist internally, or rumors remain possible. Internal concern should usually become gm facts, entity knowledge, or agenda pressure instead.
- A quiet offscreen clock increase needs a concrete outward spread or institutional escalation recorded in the updates, such as a patron posting, a clip being copied outside the venue, police/press/security/vendor attention, a witness making a report, a faction receiving evidence, or a specific rumor leaving the containment circle.
- If cleanup succeeds enough to prevent outward spread, hold the public clock steady or reduce/advance only the relevant agenda pressure according to whether immediate cleanup is easier or unresolved internal liabilities remain.
- If the scene has effectively ended or transitioned, update scene_state clearly and do not keep participants in the old scene by default.
- Include "recentBeats" when elapsed time changes the immediate situation. Keep only 2-4 compact, non-duplicative beats that affect the next turn. Do not copy old recentBeats forward unless still essential.
- Keep scene_state.gmNotes complete and concise. Do not output unfinished fragments; every note must be a complete sentence.
- Scene participants may include awareness fields: "awareOf", "watching", "hiddenFrom", "canSee", and "canHear". Use these when elapsed time changes surveillance, hidden movement, who can perceive whom, or what offscreen actors know.
- Scene participants may include "aliases" for alternate descriptors. Use aliases rather than renaming an established actor.
- Use visibility "gm" for hidden/GM-only participants created or moved during elapsed time, such as unseen observers, tails, scouts, ambushers, or concealed NPCs.
- Do not reveal GM-only participants in player-facing summaries or player-visible facts unless the GM reason says they are discovered.
- Reuse the established names of recurring actors and store new descriptions separately.
- Do not drop important existing participants while the scene remains in the same location. If time moves them away, explicitly update their activity/zone or use a recentBeat.
- In offscreen mode, do not reposition or involve the player character unless the GM's stated reason calls for it.
- Scene state may include "routes" for exits, paths, travel, pursuit, or offscreen movement. When time passes through travel or transition, update routes if the path used or available exits matter.
- Use fact updates for discoveries, hidden changes, or durable offscreen truths that should remain queryable.
- Fact updates must include "subject", "predicate", and "content". "subject" should be a known entity/faction/location/person when possible, or a concrete new entity name if needed. "content" must be a full sentence describing the durable fact.
- Use concrete, named subjects for facts rather than labels such as "the incident" or "rumors".
- Attribute a suspicion to the character or group that actually holds it.
- Do not reveal GM-only facts in player-visible content unless the reason indicates they became visible.
- Use fact updates with knownBy to model rumor, evidence, witness, and secret propagation. If an existing fact spreads to new people, repeat the same subject, predicate, and content, but set knownBy to the new holders.
- Propagation should follow plausible channels: direct conversation, overheard speech, phone messages, surveillance footage, social media, institutional records, supernatural senses, faction gossip, or deliberate investigation.
- Track confidence carefully. Use "known" for confirmed evidence or firsthand observation, "suspected" for rumor/inference, "uncertain" for partial or contradictory information, and "false" for misinformation.
- Evidence can move without becoming public. A copied clip, saved access log, witness statement, rumor, or private text should usually be a gm fact/knowledge update until the player can perceive its effects.
- If evidence, a rumor, a witness report, a copied clip, or institutional attention moves outside its original containment circle, include a durable fact update recording what moved, from whom/where, and to whom/where if known. Pair that fact with knownBy/confidence when any entity knows or suspects it.
- If evidence or rumor spreads in a way that changes pressure, pair the fact update with an agenda or clock update. If it changes who can act, pair it with scene_state awareness fields or an event.
- Do not make information omniscient. Only add knownBy entities who plausibly received, observed, inferred, or were told the information during the elapsed time.
- Use NPC intent profiles as private simulation inputs when elapsed time gives an NPC or faction room to act, reposition, prepare, contact someone, hide evidence, pursue a goal, hesitate because of a fear/boundary, or exploit leverage.
- Intent-profile offscreen actions must be explainable from at least one of: the GM reason, elapsed time, scene position, current knowledge, active agendas, current plan, goals, fears, resources, leverage, loyalties, or next moves.
- Do not make every profiled NPC act every time. Prefer the one or two actors most plausibly affected by the GM reason and elapsed time.
- When an NPC acts offscreen, record a concise event update and, if durable, a fact update. Use agenda updates when the action advances or reduces an existing agenda. Use scene_state when the action changes position, surveillance, hidden presence, visible threats, open questions, or recent beats.
- If an NPC has a boundary, fear, or loyalty that would stop them from acting, respect it. A non-action can be recorded as an event or fact if it matters.
- Keep offscreen action summaries GM-facing unless the consequences are visible to the player. Hidden moves should use gm visibility in facts, scene participants, routes, or knowledge.
- Facts with status "current" are active campaign truth. Facts with status "stale" are uncertain leads or outdated context; do not advance them as certain without a plausible confirmation. Scheduled, expired, superseded, and retired facts are omitted from Current facts.
- Possible fact contradictions are unresolved. Do not choose a winner or build a certain consequence on one conflicting version unless elapsed events plausibly confirm it; otherwise preserve the ambiguity for GM review.

Current campaign time:
${world?.currentTime || 'Unknown'}

Known player state:
- Hunger: ${playerState.hunger ?? 1}
- Superficial health damage: ${playerState.superficialHealth ?? 0}
- Aggravated health damage: ${playerState.aggravatedHealth ?? 0}
- Superficial willpower damage: ${playerState.superficialWillpower ?? 0}
- Aggravated willpower damage: ${playerState.aggravatedWillpower ?? 0}

Current structured scene state:
${JSON.stringify(sceneState || {
    location: '',
    summary: '',
    zones: [],
    routes: [],
    participants: [],
    recentBeats: [],
    visibleThreats: [],
    openQuestions: [],
    gmNotes: [],
  })}

Current clocks:
${JSON.stringify(clocks)}

Current agenda state:
${JSON.stringify(agendas)}

Current facts:
${JSON.stringify(facts)}

Possible fact contradictions awaiting GM review:
${JSON.stringify(factContradictions)}

Current entity knowledge and secrets:
${JSON.stringify(knowledge)}

Current NPC intent profiles:
${JSON.stringify(intentProfiles)}`.trim();
}

export function buildDirectorRepairPrompt(originalPrompt, rawResponse, errorMessage) {
  return `${originalPrompt}

The previous Director response could not be parsed or validated.

Error: ${errorMessage}

Previous raw response:
${rawResponse}

Return a corrected response as one valid JSON object only. No markdown, code fences, commentary, or prose outside the JSON object.`;
}

function extractJsonObject(text) {
  const trimmed = String(text || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!trimmed) throw new Error('Director returned an empty response.');

  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
      throw new Error('Director response did not contain a JSON object.');
    }
    return JSON.parse(trimmed.slice(start, end + 1));
  }
}

export function parseDirectorResponse(text, { allowRollRequest = true } = {}) {
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Director response must be a JSON object.');
  }
  if (!['resolved_turn', 'roll_required', 'rouse_check_required'].includes(parsed.kind)) {
    throw new Error('Director response kind must be resolved_turn, roll_required, or rouse_check_required.');
  }
  if ((parsed.kind === 'roll_required' || parsed.kind === 'rouse_check_required') && !allowRollRequest) {
    throw new Error('Director cannot request another roll or Rouse check after a physical result has resolved.');
  }
  if (typeof parsed.narration !== 'string' || !parsed.narration.trim()) {
    throw new Error('Director response must include non-empty narration.');
  }

  if (parsed.kind === 'resolved_turn') {
    return {
      kind: parsed.kind,
      narration: parsed.narration.trim(),
      memoryDelta: typeof parsed.memoryDelta === 'string' && parsed.memoryDelta.trim()
        ? parsed.memoryDelta.trim()
        : 'No durable change recorded.',
      updates: Array.isArray(parsed.updates) ? parsed.updates : [],
    };
  }

  if (parsed.kind === 'rouse_check_required') {
    if (!parsed.rouseRequest || typeof parsed.rouseRequest !== 'object' || Array.isArray(parsed.rouseRequest)) {
      throw new Error('rouse_check_required responses must include a rouseRequest object.');
    }
    return {
      kind: parsed.kind,
      narration: parsed.narration.trim(),
      rouseRequest: parsed.rouseRequest,
    };
  }

  if (!parsed.rollRequest || typeof parsed.rollRequest !== 'object' || Array.isArray(parsed.rollRequest)) {
    throw new Error('roll_required responses must include a rollRequest object.');
  }

  return {
    kind: parsed.kind,
    narration: parsed.narration.trim(),
    rollRequest: parsed.rollRequest,
  };
}

export function parseWorldAdvanceResponse(text) {
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('World advance response must be a JSON object.');
  }
  if (parsed.kind !== 'world_advanced') {
    throw new Error('World advance response kind must be world_advanced.');
  }
  if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) {
    throw new Error('World advance response must include a non-empty summary.');
  }
  if (parsed.rollRequest || parsed.kind === 'roll_required') {
    throw new Error('World advancement cannot request rolls.');
  }
  return {
    kind: parsed.kind,
    summary: parsed.summary.trim(),
    updates: Array.isArray(parsed.updates) ? parsed.updates : [],
  };
}
