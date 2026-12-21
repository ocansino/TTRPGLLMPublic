# Game System Package Contract

Game system packages isolate rules-specific behavior from the campaign engine. The core app owns campaigns, sessions, messages, lore retrieval, facts, knowledge, agendas, clocks, scene state, persistence, provider calls, and GM tools. A game package owns the rules vocabulary and mechanics for one tabletop system.

The current reference implementation is `vampireTheMasquerade5e.js`.

## Required top-level fields

Each package exports one object with this shape:

```js
export const someGameSystem = {
  id: 'stable-package-id',
  label: 'Human-readable game name',
  aliases: ['short-name', 'alternate-id'],
  defaultPlayerCharacter: 'Name used when a campaign has no sheet yet',
  ui: {},
  dice: {},
  resources: {},
  sheet: {},
  director: {},
  semantic: {},
};
```

`id` must match a seeded row in `game_packages` before campaigns can select it. `aliases` are optional lookup shortcuts, but every alias must resolve to the same package object.

## UI metadata

`ui` contains table-facing labels and short phrases. It should not contain mechanics.

Expected fields:

- `chronicleTitle`
- `resourceNoticeHeading`
- `dice.normalDiceLabel`
- `dice.hungerDiceLabel` or equivalent special-die label when the system uses one
- `dice.hungerConversionLabel` or equivalent conversion phrase
- `checks.rouse` or equivalent special-check metadata when the system has such a check
- `resources` display labels for tracked resources

For a non-Vampire package, these names can still exist as compatibility fields, but their labels should describe that system’s concepts.

## Dice contract

`dice` must provide:

- `resolveRoll(input)`: resolves a physical/manual roll payload into a normalized result object.
- `deriveHungerDice(totalDice, hunger)`: splits a total pool into regular dice and special dice. Systems without Hunger dice may return all dice as normal and `hungerDice: 0`.

The current UI and database still use the names `normalDice` and `hungerDice` for compatibility. Future work may generalize those property names, but packages should support them for now.

## Rouse/special-check contract

`rouse` must provide:

- `resolveCheck(input)`: resolves a one-die special check into a normalized result.

Systems without Rouse checks can provide a no-op equivalent only after the UI supports disabling the manual special-check panel. For now, the V5 package is the complete reference.

## Condition and temporary-effect contract

`conditions` owns rules-specific ongoing-state definitions and pool applicability.

Required fields and helpers:

- `definitions`: table-facing condition/effect templates. System-managed definitions may be derived automatically; other definitions can be selected by the GM.
- `derive(resources, limits)`: returns system-managed conditions that should currently be active for an actor.
- `applyPoolModifiers({ poolDescription, effects })`: returns the pool domain, the total modifier, and an auditable list of applied modifiers.

The campaign engine owns persistence, duration, expiry, visibility, provenance, and event history. A package decides which states are derived and which modifiers apply to a particular rules pool.

## Resource contract

`resources` owns tracked resource math and model-proposed update validation.

Required helpers:

- `stateFromRow(row, entityType)`
- `limitsFromMetadata(metadata)`
- `clampCharacterResources(resources, limits)`
- `normalizeCharacterStateUpdate(proposal, context)`
- `normalizeMoralConsequenceUpdate(proposal, context)`
- `normalizeFeedingUpdate(proposal, context)`
- `sanitizeAcceptedUpdatesForFeeding(accepted, rejected)`
- `applyCharacterStateDelta(before, update, limits)`
- `applyRouseResult(before, result, limits)`
- `applyFeeding(before, update, limits)`
- `applyMoralConsequence(beforeMetadata, update)`
- `formatFeedingSummary(update, before, after)`
- `formatRouseSummary(actorName, result)`

The core database layer handles entity resolution, transactions, row insertion, and event creation. The package decides whether a proposed resource update is legal and how resource values change.

## Recovery contract

`recovery` owns system-specific recovery procedures while the campaign engine owns eligibility history and audit events.

Required helpers:

- `options({ resources, limits, traits, metadata })`: returns the recovery procedures supported for an actor, including resource, amount, cadence, and any Rouse cost.
- `apply(before, recovery, limits)`: applies one validated recovery procedure and returns the clamped resource state.

An unsupported package returns an empty options list and rejects direct recovery application. Session/night usage is derived from durable campaign events so it survives export, import, and timeline forks.

## Damage contract

`damage` owns system-specific damage preparation, tracker overflow, and terminal-state signals.

Required fields and helpers:

- `configuration`: UI-facing flags such as standard superficial halving and overflow conversion.
- `prepare(input)`: validates a raw damage instruction and calculates how many tracker marks it represents.
- `apply(before, prepared, limits)`: applies those marks, handles full-tracker behavior, and returns the before/after state plus conversions, overflow, impairment, and full-aggravated indicators.

The database resolves the actor, persists the returned state, and writes the audit event. Direct sheet editing remains a GM override; ordinary play should use the damage and recovery procedures.

### Optional compact conflict contract

`conflict` owns system-specific conflict defaults and opposed-result math while the database owns participants, turn order, physical-roll custody, persistence, and audit history.

- `configuration`: serializable conflict types, initiative traits/label, participant limit, and recommended round count exposed to the UI.
- `prepare(input)`: validates the title, conflict type, and stakes and returns system defaults such as the affected tracker.
- `resolveOpposed(input)`: compares the two committed roll results and returns the winner, margin, and zero or more raw-damage suggestions. It must not mutate character resources.

Damage suggestions remain proposals until the Storyteller explicitly applies them through the structured damage procedure. Player-character dice remain physical and player-owned; NPC dice may be server-owned.

## Beast-state contract

`beast` is an optional package boundary for systems with Compulsion, frenzy, corruption, panic, or similar loss-of-control procedures.

- `configuration` exposes trigger categories and selectable outcomes to the Storyteller UI.
- `prepareTrigger(input, actorState)` validates a concrete trigger and calculates any system-specific resistance pool and difficulty.

The campaign engine owns pending review, physical player-owned resolution, durable condition creation, and audit history. A Director may surface a possible trigger in narration, but cannot activate a loss-of-control state without this validated workflow.

## Sheet contract

`sheet` owns character-sheet conventions and activation lookup.

Required helpers:

- `powerCollections`: array of imported sheet collection names that contain activatable powers.
- `normalizeActivationName(value)`
- `findActivationInMetadata(actor, name, kind)`
- `findActivationInSummary(actor, name, kind)`
- `activationRouseNarration(activation)`
- `activationRollNarration(activation, rouseResult)`
- `activationResolutionContext(activation, rouseResult)`
- `maxDisciplineLevels(sheet)`

The core importer still reads a V5-shaped JSON sheet today. A future package can extend this contract with package-specific sheet import normalization once we add a second real system.

## Director contract

`director` owns rules-specific prompt text and resolved-mechanic interpretation.

Required helpers:

- `buildResolvedMechanicInstruction(rollResult)`
- `responseKindGuidance({ rouseSchema })`
- `rules()`

The core Director prompt still owns game-agnostic constraints: JSON shape, scene continuity, lore visibility, pacing, agendas, clocks, facts, knowledge, and scene-state rules.

## Semantic contract

`semantic` owns package-specific guardrails and fallback repair behavior.

Required helpers:

- `validateDirectorForPlayerIntent(director, context)`
- `validateDirectorForPostRollIntent(director, context)`
- `fallbackRollForSemanticIntent(intent)`
- `fallbackRollForPlayerIntent(playerMessage, world)`
- `sanitizeDirectorForSemanticError(director, semanticError)`
- `forceFailedDrainingOutcome(director, semanticContext)`

The server calls these after model output to catch rules-specific mistakes such as skipped rolls, softened lethal outcomes, repeated mechanics, or invalid resource consequences.

## Adding a new package

1. Create `server/gameSystems/<systemName>.js`.
2. Implement the package object using V5 as the reference.
3. Add the package to `server/gameSystems/index.js`.
4. Seed a matching `game_packages` row in `server/database.js`.
5. Add tests for dice, resources, Director guidance, and package selection.
6. Only then expose the package in the UI selector.

The goal is not to make every game system identical. The goal is to make the app ask the package for rules-specific answers instead of scattering those assumptions through the server and UI.
