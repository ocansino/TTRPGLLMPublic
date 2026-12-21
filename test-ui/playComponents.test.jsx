import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import WorkspaceNav from '../src/components/WorkspaceNav';
import StoryComposer from '../src/components/StoryComposer';
import StoryStage from '../src/components/StoryStage';
import { PendingBeastTriggerEvent, PendingRollEvent, PendingTurnReviewEvent, StateChangeToast } from '../src/components/play/PlayEvents';
import ConflictPanel from '../src/components/play/ConflictPanel';
import AttentionInbox from '../src/components/director/AttentionInbox';
import FactContradictionPanel from '../src/components/director/FactContradictionPanel';
import FactHistoryPanel from '../src/components/director/FactHistoryPanel';
import LoreFreshnessPanel from '../src/components/director/LoreFreshnessPanel';
import CharacterEffectsPanel from '../src/components/character/CharacterEffectsPanel';
import CharacterRecoveryPanel from '../src/components/character/CharacterRecoveryPanel';
import CharacterDamagePanel from '../src/components/character/CharacterDamagePanel';
import CharacterBeastPanel from '../src/components/character/CharacterBeastPanel';
import { CharacterWorkspace } from '../src/components/character/CharacterWorkspace';
import { CampaignLoadError, Dialog, LoadingState } from '../src/components/ui/primitives';
import CampaignLibrary from '../src/components/settings/CampaignLibrary';

describe('Campaign library', () => {
  test('distinguishes the current, saved, and archived campaigns and routes actions', () => {
    const onOpen = vi.fn();
    const onArchive = vi.fn();
    const onExport = vi.fn();
    const campaigns = [
      { id: 'current', name: 'Current Chronicle', gameSystemLabel: 'Vampire 5th Edition', status: 'active', sessionCount: 3, updatedAt: '2026-01-02T02:00:00Z', isSelected: true },
      { id: 'saved', name: 'Saved Chronicle', gameSystemLabel: 'Generic d20', status: 'active', sessionCount: 1, updatedAt: '2026-01-01T02:00:00Z' },
      { id: 'archived', name: 'Archived Chronicle', gameSystemLabel: 'Vampire 5th Edition', status: 'archived', sessionCount: 5, updatedAt: '2025-12-31T02:00:00Z' },
    ];

    render(
      <CampaignLibrary
        campaigns={campaigns}
        selectedCampaignId="current"
        onOpen={onOpen}
        onArchive={onArchive}
        onExport={onExport}
      />,
    );

    expect(screen.getByText('Current')).toBeTruthy();
    expect(screen.getByText('Archived')).toBeTruthy();
    const savedCard = screen.getByText('Saved Chronicle').closest('article');
    fireEvent.click(within(savedCard).getByRole('button', { name: 'Open' }));
    fireEvent.click(within(savedCard).getByRole('button', { name: 'Archive' }));
    expect(onOpen).toHaveBeenCalledWith('saved');
    expect(onArchive).toHaveBeenCalledWith('saved');

    const archivedCard = screen.getByText('Archived Chronicle').closest('article');
    fireEvent.click(within(archivedCard).getByRole('button', { name: 'Resume' }));
    expect(onOpen).toHaveBeenCalledWith('archived');

    const currentCard = screen.getByText('Current Chronicle').closest('article');
    expect(within(currentCard).queryByRole('button', { name: 'Archive' })).toBeNull();
    fireEvent.click(within(currentCard).getByRole('button', { name: 'Export' }));
    expect(onExport).toHaveBeenCalledWith(campaigns[0]);
  });
});

describe('Play workspace navigation', () => {
  test('marks the current workspace and routes desktop and mobile choices', () => {
    const onNavigate = vi.fn();
    render(<WorkspaceNav activeWorkspace="play" onNavigate={onNavigate} />);

    const activePlayButtons = screen.getAllByRole('button', { name: /play/i });
    expect(activePlayButtons.some(button => button.getAttribute('aria-current') === 'page')).toBe(true);

    fireEvent.click(screen.getAllByRole('button', { name: /home/i })[0]);
    expect(onNavigate).toHaveBeenCalledWith('home');

    const moreButton = screen.getByRole('button', { name: /more/i });
    fireEvent.click(moreButton);
    const moreMenu = screen.getByLabelText('More workspaces');
    fireEvent.click(within(moreMenu).getByRole('button', { name: /chronicle/i }));
    expect(onNavigate).toHaveBeenLastCalledWith('chronicle');
    expect(moreButton.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Play update notifications', () => {
  test('summarizes world updates outside the transcript and can be dismissed', () => {
    const onDismiss = vi.fn();
    const updates = [
      { type: 'fact', summary: 'Nora learned Iris Vale\'s secret.' },
      { type: 'clock', summary: 'The chantry grows suspicious.' },
      { type: 'scene_state', summary: 'Iris Vale entered the archive.' },
      { type: 'relationship', summary: 'Nora trusts Iris Vale more.' },
    ];

    render(
      <StateChangeToast
        updates={updates}
        describeUpdate={update => update.summary}
        onDismiss={onDismiss}
      />,
    );

    const toast = screen.getByRole('status');
    expect(toast.classList.contains('play-event')).toBe(false);
    expect(screen.getByText('4 state changes recorded')).toBeTruthy();
    expect(screen.getByText("Nora learned Iris Vale's secret.")).toBeTruthy();
    expect(screen.queryByText('Nora trusts Iris Vale more.')).toBeNull();
    expect(screen.getByText('+1 more in the campaign audit')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss state changes' }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});

describe('Storyteller turn resilience controls', () => {
  test('shows progress stages and exposes safe cancellation', () => {
    const onCancel = vi.fn();
    render(
      <StoryStage
        messages={[]}
        loading
        progress={{
          status: 'in_progress',
          stage: 'directing_scene',
          stageLabel: 'Directing the scene',
        }}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('status', { name: 'Storyteller turn progress' })).toBeTruthy();
    expect(screen.getByText('Directing the scene')).toBeTruthy();
    expect(screen.getByText('Context').closest('li').classList.contains('is-complete')).toBe(true);
    expect(screen.getByText('Direction').closest('li').classList.contains('is-active')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel turn' }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  test('retries the original failed transcript event', () => {
    const onRetry = vi.fn();
    const failedMessage = {
      id: 'failed-player-turn',
      role: 'player',
      sender: 'Player',
      text: 'I inspect the archive door.',
      status: 'failed',
    };
    render(<StoryStage messages={[failedMessage]} loading={false} onRetry={onRetry} />);

    expect(screen.getByText(/campaign was left unchanged/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry turn' }));
    expect(onRetry).toHaveBeenCalledWith(failedMessage);
  });
});

describe('Player action composer', () => {
  test('sends on Enter, preserves Shift+Enter, and exposes busy and roll-blocked states', () => {
    const onSend = vi.fn();
    const onChange = vi.fn();
    const { rerender } = render(
      <StoryComposer
        value="I inspect the door."
        onChange={onChange}
        onSend={onSend}
        disabled={false}
        pendingRoll={false}
        loading={false}
      />,
    );

    const input = screen.getByLabelText('Type your message');
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledTimes(1);

    rerender(
      <StoryComposer
        value=""
        onChange={onChange}
        onSend={onSend}
        disabled
        pendingRoll
        loading
      />,
    );
    expect(screen.getByLabelText('Type your message').disabled).toBe(true);
    expect(screen.getByPlaceholderText('Resolve the pending physical request first.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Thinking' }).disabled).toBe(true);
    expect(screen.getByText('Resolve the highlighted mechanic to continue.')).toBeTruthy();

    rerender(
      <StoryComposer
        value=""
        onChange={onChange}
        onSend={onSend}
        disabled
        pendingRoll={false}
        pendingReview
        loading={false}
      />,
    );
    expect(screen.getByPlaceholderText('Approve or reject the pending turn first.')).toBeTruthy();
    expect(screen.getByText('The proposed outcome is paused for GM review.')).toBeTruthy();

    rerender(
      <StoryComposer
        value=""
        onChange={onChange}
        onSend={onSend}
        disabled
        pendingRoll={false}
        pendingReview={false}
        pendingBeast
        loading={false}
      />,
    );
    expect(screen.getByPlaceholderText('Resolve the Beast trigger first.')).toBeTruthy();
    expect(screen.getByText('The Storyteller must resolve the highlighted Beast trigger.')).toBeTruthy();
  });
});

describe('Character workspace hierarchy', () => {
  test('shows the main character section before session mechanics', () => {
    const actor = {
      id: 'actor-layout',
      name: 'Iris Vale',
      type: 'player-character',
      metadata: {},
      resources: {
        hunger: 1,
        superficialHealth: 0,
        aggravatedHealth: 0,
        superficialWillpower: 0,
        aggravatedWillpower: 0,
      },
      recovery: { options: [] },
      traits: [
        { category: 'attribute', name: 'Intelligence', value: 4 },
        { category: 'skill', name: 'Academics', value: 3 },
      ],
      sheetSummary: {
        identity: { clan: 'Tremere', humanity: 7 },
        editable: {},
        limits: { maxHealth: 6, maxWillpower: 5 },
        attributes: [{ category: 'attribute', name: 'Intelligence', value: 4 }],
        skills: [{ category: 'skill', name: 'Academics', value: 3 }],
        specialties: [],
      },
    };
    render(
      <CharacterWorkspace
        actors={[actor]}
        selectedActor={actor}
        section="overview"
        onSelectActor={vi.fn()}
        onSectionChange={vi.fn()}
        onEdit={vi.fn()}
        onImport={vi.fn()}
        onOpenPower={vi.fn()}
        damageConfig={{ superficialHalving: true, overflowConvertsToAggravated: true }}
      />,
    );
    const overview = screen.getByText('Signature traits');
    const procedures = screen.getByText('Rules procedures');
    expect(overview.compareDocumentPosition(procedures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Character conditions and temporary effects', () => {
  test('shows active mechanics and submits add and resolve actions with lifecycle details', async () => {
    const onCreate = vi.fn();
    const onResolve = vi.fn();
    const actor = { id: 'actor-1', name: 'Iris Vale' };
    const effects = [
      {
        id: 'effect-1',
        actorId: actor.id,
        definitionKey: 'impaired-health',
        kind: 'condition',
        name: 'Impaired: Health',
        description: 'The Health tracker is full.',
        source: 'Health tracker filled',
        visibility: 'player',
        status: 'active',
        durationKind: 'derived',
        durationLabel: 'while its rules trigger remains true',
        modifiers: [{ scope: 'physical', value: -2, reason: 'Health tracker is full.' }],
        metadata: {},
      },
      {
        id: 'effect-2',
        actorId: actor.id,
        definitionKey: 'restrained',
        kind: 'condition',
        name: 'Restrained',
        description: 'Movement is constrained.',
        source: 'Pinned by a security gate',
        visibility: 'player',
        status: 'active',
        durationKind: 'manual',
        durationLabel: 'until the Storyteller resolves it',
        modifiers: [],
        metadata: {},
      },
      {
        id: 'effect-3',
        actorId: actor.id,
        definitionKey: 'dazed',
        kind: 'temporary_effect',
        name: 'Dazed',
        description: 'Previously unsteady.',
        source: 'A hard fall',
        visibility: 'player',
        status: 'expired',
        durationKind: 'uses',
        durationLabel: '0 relevant rolls remaining',
        modifiers: [],
        metadata: { resolution: 'Its final relevant roll was resolved.' },
      },
    ];
    const definitions = [
      {
        key: 'dazed',
        name: 'Dazed',
        kind: 'temporary_effect',
        description: 'A short-lived table ruling.',
        defaultDurationKind: 'uses',
        defaultUses: 1,
        systemManaged: false,
      },
    ];

    render(
      <CharacterEffectsPanel
        actor={actor}
        effects={effects}
        definitions={definitions}
        onCreate={onCreate}
        onResolve={onResolve}
      />,
    );

    expect(screen.getByText('Impaired: Health')).toBeTruthy();
    expect(screen.getByText(/physical pools -2/i)).toBeTruthy();
    expect(screen.getByText(/rules-managed/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Resolution for Restrained'), {
      target: { value: 'Iris Vale slips free.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(onResolve).toHaveBeenCalledWith('effect-2', 'Iris Vale slips free.');

    fireEvent.click(screen.getByText('Add condition or effect'));
    fireEvent.change(screen.getByLabelText('Template'), { target: { value: 'dazed' } });
    fireEvent.change(screen.getByLabelText('Source'), { target: { value: 'Failed balance roll' } });
    fireEvent.change(screen.getByLabelText('Scope'), { target: { value: 'physical' } });
    fireEvent.change(screen.getByLabelText('Dice'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Still unsteady' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to character' }));

    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      actorId: actor.id,
      definitionKey: 'dazed',
      kind: 'temporary_effect',
      durationKind: 'uses',
      remainingUses: 1,
      modifiers: [{ scope: 'physical', value: -1, reason: 'Still unsteady' }],
    }));

    fireEvent.click(screen.getByRole('button', { name: /show resolved history/i }));
    expect(await screen.findByText('Previously unsteady.')).toBeTruthy();
  });
});

describe('Character recovery procedures', () => {
  test('requires Storyteller confirmation and routes rules-owned recovery actions', () => {
    const onRecoverWillpower = vi.fn();
    const onMendSuperficialHealth = vi.fn();
    const onMendAggravatedHealth = vi.fn();
    const actor = {
      id: 'actor-recovery',
      name: 'Iris Vale',
      recovery: {
        sessionId: 'session-1',
        nightKey: '2026-01-01',
        options: [
          {
            kind: 'superficial_health',
            label: 'Mend superficial Health',
            description: 'Mend based on Blood Potency.',
            amount: 2,
            limit: 'action',
            available: true,
            used: false,
            requiresReason: false,
          },
          {
            kind: 'session_willpower',
            label: 'Session Willpower',
            description: 'Recover at the start of the session.',
            amount: 3,
            limit: 'session',
            available: true,
            used: false,
            requiresReason: false,
          },
          {
            kind: 'desire_willpower',
            label: 'Fulfilled Desire',
            description: 'Confirm a fulfilled Desire.',
            amount: 1,
            limit: 'session',
            available: true,
            used: false,
            requiresReason: true,
          },
          {
            kind: 'ambition_willpower',
            label: 'Furthered Ambition',
            description: 'Already recovered this session.',
            amount: 1,
            limit: 'session',
            available: false,
            used: true,
            unavailableReason: 'Already used this session.',
            requiresReason: true,
          },
          {
            kind: 'aggravated_health',
            label: 'Mend aggravated Health',
            description: 'Resolve three Rouse checks.',
            amount: 1,
            limit: 'night',
            available: true,
            used: false,
            rouseChecks: 3,
            requiresReason: false,
          },
        ],
      },
    };

    render(
      <CharacterRecoveryPanel
        actor={actor}
        onRecoverWillpower={onRecoverWillpower}
        onMendSuperficialHealth={onMendSuperficialHealth}
        onMendAggravatedHealth={onMendAggravatedHealth}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Recover 3 superficial Willpower' }));
    expect(onRecoverWillpower).toHaveBeenCalledWith('session_willpower', '');

    fireEvent.click(screen.getByRole('button', { name: 'Begin 1 Rouse check (mend 2)' }));
    expect(onMendSuperficialHealth).toHaveBeenCalledTimes(1);

    const desireButton = screen.getByRole('button', { name: 'Confirm Desire (+1 superficial)' });
    expect(desireButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Fulfilled Desire confirmation'), {
      target: { value: 'Iris Vale recovered the stolen ritual notes.' },
    });
    fireEvent.click(desireButton);
    expect(onRecoverWillpower).toHaveBeenCalledWith(
      'desire_willpower',
      'Iris Vale recovered the stolen ritual notes.',
    );

    expect(screen.getByRole('button', { name: 'Confirm Ambition (+1 aggravated)' }).disabled).toBe(true);
    expect(screen.getByText('Already used this session.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Begin 3 Rouse checks' }));
    expect(onMendAggravatedHealth).toHaveBeenCalledTimes(1);
  });
});

describe('Character damage procedure', () => {
  test('previews V5 halving and full-track conversion before submitting an audited payload', () => {
    const onApply = vi.fn();
    const actor = {
      id: 'actor-damage',
      name: 'Iris Vale',
      resources: {
        superficialHealth: 2,
        aggravatedHealth: 2,
        superficialWillpower: 0,
        aggravatedWillpower: 0,
      },
      sheetSummary: { limits: { maxHealth: 5, maxWillpower: 4 } },
    };
    render(
      <CharacterDamagePanel
        actor={actor}
        configuration={{ superficialHalving: true, overflowConvertsToAggravated: true }}
        onApply={onApply}
      />,
    );

    fireEvent.change(screen.getByLabelText('Raw damage'), { target: { value: '5' } });
    expect(screen.getByText('5 raw → 3 marked')).toBeTruthy();
    expect(screen.getByText('1S / 4A of 5')).toBeTruthy();
    expect(screen.getByText(/2 superficial damage will convert/i)).toBeTruthy();

    const applyButton = screen.getByRole('button', { name: 'Apply damage' });
    expect(applyButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Damage source or reason'), {
      target: { value: 'A hunter shotgun blast' },
    });
    fireEvent.click(applyButton);
    expect(onApply).toHaveBeenCalledWith({
      actorId: actor.id,
      tracker: 'health',
      damageType: 'superficial',
      amount: 5,
      halveSuperficial: true,
      reason: 'A hunter shotgun blast',
      visibility: 'player',
    });
  });
});

describe('Character Beast procedures', () => {
  test('keeps Compulsions under Storyteller review and creates explicit frenzy triggers', () => {
    const onCreate = vi.fn();
    const onResolve = vi.fn();
    const actor = {
      id: 'actor-beast',
      name: 'Iris Vale',
      metadata: { humanity: 7 },
      sheetSummary: { limits: { maxWillpower: 6 }, identity: { humanity: 7 } },
    };
    const configuration = {
      triggerCategories: [
        { key: 'high_hunger', label: 'High Hunger', beastKind: 'compulsion' },
        { key: 'hunger_frenzy', label: 'Hunger frenzy', beastKind: 'frenzy' },
        { key: 'fury_frenzy', label: 'Fury frenzy', beastKind: 'frenzy' },
      ],
      compulsions: [
        { key: 'hunger', label: 'Hunger' },
        { key: 'paranoia', label: 'Paranoia' },
      ],
      frenzyTypes: [
        { key: 'hunger', label: 'Hunger frenzy' },
        { key: 'fury', label: 'Fury frenzy' },
      ],
    };
    const trigger = {
      id: 'trigger-1',
      actorEntityId: actor.id,
      beastKind: 'compulsion',
      triggerCategory: 'high_hunger',
      compulsionKey: 'hunger',
      source: 'Hunger 5 beside an injured vessel.',
      status: 'pending',
    };
    const { rerender } = render(
      <CharacterBeastPanel
        actor={actor}
        configuration={configuration}
        triggers={[trigger]}
        onCreate={onCreate}
        onResolve={onResolve}
      />,
    );

    expect(screen.getByText('Possible compulsion')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Compulsion'), { target: { value: 'paranoia' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate Compulsion' }));
    expect(onResolve).toHaveBeenCalledWith('trigger-1', { action: 'activate', compulsionKey: 'paranoia' });

    rerender(
      <CharacterBeastPanel
        actor={actor}
        configuration={configuration}
        triggers={[]}
        onCreate={onCreate}
        onResolve={onResolve}
      />,
    );

    fireEvent.click(screen.getByText('Raise Beast trigger'));
    fireEvent.change(screen.getByLabelText('Procedure'), { target: { value: 'frenzy' } });
    fireEvent.change(screen.getByLabelText('Trigger'), { target: { value: 'fury_frenzy' } });
    fireEvent.change(screen.getByLabelText('Frenzy type'), { target: { value: 'fury' } });
    fireEvent.change(screen.getByLabelText('Difficulty'), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText('Concrete source'), { target: { value: 'A hunter ignites the room.' } });
    expect(screen.getByPlaceholderText('Suggested 8')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create Storyteller review' }));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
      actorId: actor.id,
      beastKind: 'frenzy',
      triggerCategory: 'fury_frenzy',
      frenzyType: 'fury',
      difficulty: 3,
      source: 'A hunter ignites the room.',
    }));
  });
});

describe('Frenzy resistance event', () => {
  test('explains that the physical resistance roll uses no Hunger dice', () => {
    render(
      <PendingRollEvent
        pendingRoll={{
          id: 'roll-beast',
          requestKind: 'roll',
          label: 'terror frenzy resistance',
          poolDescription: 'Willpower + one-third Humanity (6 + 2)',
          totalDice: 8,
          normalDice: 8,
          hungerDice: 0,
          difficulty: 3,
          activation: { kind: 'beast_frenzy_resistance' },
        }}
        labels={{ specialCheck: 'Rouse check', specialDie: 'Rouse die', hungerDice: 'Hunger dice' }}
        values={{ normal: '', hunger: '', difficulty: '3' }}
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        loading={false}
      />,
    );
    expect(screen.getByText('Frenzy resistance')).toBeTruthy();
    expect(screen.getByText(/Hunger dice do not apply/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Hunger dice \(0\)/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Submit resistance roll' })).toBeTruthy();
  });
});

describe('Pending Beast review event', () => {
  test('blocks fiction from treating a possible trigger as already active', () => {
    const onReview = vi.fn();
    const trigger = {
      id: 'trigger-play',
      status: 'pending',
      beastKind: 'compulsion',
      source: 'The resolved roll produced a messy critical.',
    };
    render(<PendingBeastTriggerEvent trigger={trigger} onReview={onReview} />);
    expect(screen.getByText(/not active yet/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review Beast trigger' }));
    expect(onReview).toHaveBeenCalledWith(trigger);
  });
});

describe('Compact conflict procedure', () => {
  const configuration = {
    types: [
      { key: 'physical', label: 'Physical conflict', defaultTracker: 'health' },
      { key: 'social', label: 'Social conflict', defaultTracker: 'willpower' },
    ],
    initiative: { label: 'Composure + Awareness' },
    recommendedRounds: 3,
  };
  const actors = [
    { id: 'iris', name: 'Iris Vale', type: 'player-character' },
    { id: 'nora', name: 'Nora', type: 'npc' },
  ];

  test('starts with explicit stakes and keeps opposed damage under Storyteller review', () => {
    const onStart = vi.fn();
    const onResolveDamage = vi.fn();
    const { rerender } = render(
      <ConflictPanel actors={actors} configuration={configuration} onStart={onStart} disabled={false} />,
    );
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Break the bouncer line' } });
    fireEvent.change(screen.getByLabelText('Stakes'), { target: { value: 'Reach the back hall or alert Robert.' } });
    screen.getAllByRole('checkbox').forEach(input => fireEvent.click(input));
    fireEvent.click(screen.getByRole('button', { name: 'Begin conflict' }));
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Break the bouncer line',
      participants: [{ actorId: 'iris', initiative: undefined }, { actorId: 'nora', initiative: undefined }],
    }));

    const conflict = {
      id: 'conflict-1',
      title: 'Break the bouncer line',
      type: 'physical',
      stakes: 'Reach the back hall or alert Robert.',
      defaultTracker: 'health',
      round: 1,
      activeIndex: 0,
      recommendedRounds: 3,
      participants: [
        { actorEntityId: 'iris', actor: 'Iris Vale', actorType: 'player-character', initiative: 7, initiativeSource: 'Composure + Awareness' },
        { actorEntityId: 'nora', actor: 'Nora', actorType: 'npc', initiative: 5, initiativeSource: 'storyteller' },
      ],
      checks: [{
        id: 'check-1',
        status: 'resolved',
        actionLabel: 'Force the guarded door',
        actor: 'Iris Vale',
        target: 'Nora',
        results: { actor: { successes: 4 }, target: { successes: 2 } },
        result: 'actor_win',
        winner: 'Iris Vale',
        margin: 2,
        damageSuggestions: [{ id: 'damage-1', recipient: 'Nora', rawDamage: 3, damageType: 'superficial', tracker: 'health', status: 'pending' }],
      }],
    };
    rerender(
      <ConflictPanel
        actors={actors}
        configuration={configuration}
        conflict={conflict}
        onResolveDamage={onResolveDamage}
        onRequestCheck={vi.fn()}
        onAdvance={vi.fn()}
        onEnd={vi.fn()}
        disabled={false}
      />,
    );
    expect(screen.getByText('Iris Vale won by 2.')).toBeTruthy();
    expect(screen.getByText(/Storyteller decision required/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply damage' }));
    expect(onResolveDamage).toHaveBeenCalledWith('check-1', {
      suggestionId: 'damage-1',
      action: 'apply',
      amount: 3,
      reason: '',
    });
  });

  test('labels a pending side as an opposed roll without a fixed difficulty', () => {
    render(
      <PendingRollEvent
        pendingRoll={{
          id: 'conflict-roll',
          requestKind: 'roll',
          label: 'Force the door',
          poolDescription: 'Strength + Brawl (2)',
          normalDice: 1,
          hungerDice: 1,
          totalDice: 2,
          difficulty: null,
          activation: { kind: 'conflict_opposed_check', side: 'actor' },
        }}
        labels={{ specialCheck: 'Rouse check', specialDie: 'Rouse die', hungerDice: 'Hunger dice' }}
        values={{ normal: '', hunger: '', difficulty: '' }}
        onChange={vi.fn()}
        onSubmit={vi.fn()}
        loading={false}
      />,
    );
    expect(screen.getByText('Opposed conflict roll')).toBeTruthy();
    expect(screen.getByText(/there is no fixed Difficulty/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Submit opposed roll' })).toBeTruthy();
  });
});

describe('High-risk turn review', () => {
  test('shows the proposed outcome and routes GM approval decisions', () => {
    const onApprove = vi.fn();
    const onReject = vi.fn();
    render(
      <PendingTurnReviewEvent
        review={{
          storytellerReply: 'The vessel goes still in Iris Vale’s arms.',
          risks: [{
            type: 'lethal_feeding',
            title: 'Lethal feeding',
            reason: 'The proposed feeding outcome drains a vessel and may kill them.',
          }],
          acceptedUpdates: [{ type: 'feeding', actor: 'Iris Vale', drainsVessel: true }],
        }}
        describeUpdate={update => `${update.actor} feeding: ${update.drainsVessel ? 'drained' : 'stopped'}`}
        onApprove={onApprove}
        onReject={onReject}
        loading={false}
      />,
    );

    expect(screen.getByLabelText('High-risk turn awaiting GM review')).toBeTruthy();
    expect(screen.getByText('The vessel goes still in Iris Vale’s arms.')).toBeTruthy();
    expect(screen.getByText('Iris Vale feeding: drained')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve and commit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reject turn' }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(onReject).toHaveBeenCalledTimes(1);
  });
});

describe('Fact history', () => {
  test('labels historical and temporal truth without hiding its lineage', () => {
    render(
      <FactHistoryPanel facts={[
        {
          id: 'new-fact-1234',
          subject: 'Nora',
          predicate: 'current_location',
          content: 'Nora is now inside the chantry library.',
          visibility: 'player',
          status: 'current',
          supersedesFactId: 'old-fact-5678',
          effectiveFrom: '2026-01-01T20:00:00-08:00',
        },
        {
          id: 'old-fact-5678',
          subject: 'Nora',
          predicate: 'current_location',
          content: 'Nora was last seen at the entrance.',
          visibility: 'player',
          status: 'superseded',
          staleReason: 'Replaced by a confirmed sighting.',
        },
      ]} />,
    );

    expect(screen.getByText('Fact history (2)')).toBeTruthy();
    expect(screen.getByText('current')).toBeTruthy();
    expect(screen.getByText('superseded')).toBeTruthy();
    expect(screen.getByText('Replaces fact old-fact')).toBeTruthy();
    expect(screen.getByText('Replaced by a confirmed sighting.')).toBeTruthy();
  });
});

describe('Fact contradiction review', () => {
  test('explains an unresolved conflict and lets the GM retire either record', () => {
    const onRetire = vi.fn();
    render(
      <FactContradictionPanel
        contradictions={[{
          id: 'fact-a::fact-b',
          subject: 'Nora',
          predicate: 'current_location',
          severity: 'likely',
          reason: 'Different values overlap for a predicate that usually has one current value.',
          overlapFrom: null,
          overlapUntil: null,
          facts: [{
            id: 'fact-a',
            content: 'Nora is at the chantry entrance.',
            status: 'current',
          }, {
            id: 'fact-b',
            content: 'Nora is in the chantry library.',
            status: 'current',
          }],
        }]}
        onRetire={onRetire}
      />,
    );

    expect(screen.getByLabelText('Fact contradiction review')).toBeTruthy();
    expect(screen.getByText('Fact conflicts need review')).toBeTruthy();
    expect(screen.getByText('Nora · current_location')).toBeTruthy();
    expect(screen.getByText(/will not choose between them automatically/i)).toBeTruthy();
    const retireButtons = screen.getAllByRole('button', { name: 'Retire this record' });
    fireEvent.click(retireButtons[1]);
    expect(onRetire).toHaveBeenCalledWith('fact-b');
  });

  test('shows a calm empty state when current facts are compatible', () => {
    render(<FactContradictionPanel />);
    expect(screen.getByText('No fact conflicts detected')).toBeTruthy();
  });
});

describe('GM attention inbox', () => {
  test('prioritizes review notices and routes or dismisses them explicitly', () => {
    const onReview = vi.fn();
    const onAcknowledge = vi.fn();
    const items = [{
      id: 'rejected-updates:action-1',
      type: 'rejected_updates',
      category: 'validation',
      priority: 'high',
      title: '1 generated update rejected',
      summary: 'I inspect the archive.',
      explanation: 'Unknown clock.',
      createdAt: '2026-01-01T20:30:00-08:00',
      group: 'audit',
      targetId: 'director-audit',
      acknowledgeable: true,
    }];
    render(
      <AttentionInbox
        items={items}
        summary={{ total: 1, byPriority: { high: 1 } }}
        onReview={onReview}
        onAcknowledge={onAcknowledge}
      />,
    );

    expect(screen.getByLabelText('GM attention inbox')).toBeTruthy();
    expect(screen.getByText('Review inbox')).toBeTruthy();
    expect(screen.getByText('1 generated update rejected')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review in Audit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }));
    expect(onReview).toHaveBeenCalledWith(items[0]);
    expect(onAcknowledge).toHaveBeenCalledWith(items[0]);
  });

  test('shows a clear state when no campaign-quality issues are open', () => {
    render(<AttentionInbox summary={{ total: 0 }} />);
    expect(screen.getByText('Inbox clear')).toBeTruthy();
  });
});

describe('Lore freshness review', () => {
  test('shows changed files and applies only the reviewed preview', () => {
    const onPreview = vi.fn();
    const onApply = vi.fn();
    const onCancel = vi.fn();
    const source = {
      id: 'source-1',
      logicalPath: 'setting',
      title: 'Setting',
      kind: 'campaign',
      chunkCount: 1,
      tags: ['campaign'],
      freshness: {
        status: 'changed',
        sourceFilePath: 'public/lore/setting.txt',
        explanation: 'The linked project file has changed since this campaign copied and chunked it.',
      },
    };
    const preview = {
      source: { id: source.id, title: source.title },
      freshness: { currentHash: 'reviewed-hash' },
      previousChunkCount: 1,
      nextChunkCount: 2,
      changedSectionCount: 1,
      changes: [{
        key: 'elysium',
        title: 'Elysium',
        status: 'changed',
        before: 'Weapons were permitted.',
        after: 'Weapons are checked at the door.',
      }],
    };
    const { rerender } = render(
      <LoreFreshnessPanel sources={[source]} onPreview={onPreview} />,
    );

    expect(screen.getByLabelText('Lore freshness')).toBeTruthy();
    expect(screen.getByText('changed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Review file changes' }));
    expect(onPreview).toHaveBeenCalledWith(source);

    rerender(
      <LoreFreshnessPanel
        sources={[source]}
        preview={preview}
        onPreview={onPreview}
        onApply={onApply}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByLabelText('Lore refresh preview')).toBeTruthy();
    expect(screen.getByText('Weapons were permitted.')).toBeTruthy();
    expect(screen.getByText('Weapons are checked at the door.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply reviewed refresh' }));
    expect(onApply).toHaveBeenCalledWith(preview);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('labels campaign-only lore as unverifiable without treating it as missing', () => {
    render(<LoreFreshnessPanel sources={[{
      id: 'manual-source',
      logicalPath: 'manual/notes',
      title: 'Manual Notes',
      kind: 'campaign',
      chunkCount: 1,
      freshness: {
        status: 'unverifiable',
        explanation: 'This source was imported as campaign text and is not linked to a project lore file.',
      },
    }]} />);
    expect(screen.getByText('unverifiable')).toBeTruthy();
    expect(screen.getByText('1 campaign-only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review file changes' })).toBeNull();
  });
});

describe('Pending physical mechanics', () => {
  const labels = {
    specialCheck: 'Rouse check',
    specialDie: 'Rouse die',
    hungerDice: 'Hunger dice',
  };

  test('renders and submits regular and Rouse roll cards', () => {
    const onChange = vi.fn();
    const onSubmit = vi.fn();
    const { rerender } = render(
      <PendingRollEvent
        pendingRoll={{
          requestKind: 'roll',
          poolDescription: 'Wits + Awareness',
          difficulty: 2,
          totalDice: 5,
          normalDice: 3,
          hungerDice: 2,
        }}
        labels={labels}
        values={{ normal: '', hunger: '', difficulty: '2' }}
        onChange={onChange}
        onSubmit={onSubmit}
        loading={false}
      />,
    );

    expect(screen.getByLabelText('Pending roll')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Regular dice (3)'), { target: { value: '7, 8, 9' } });
    expect(onChange).toHaveBeenCalledWith('normal', '7, 8, 9');
    fireEvent.click(screen.getByRole('button', { name: 'Submit physical roll' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);

    rerender(
      <PendingRollEvent
        pendingRoll={{
          requestKind: 'rouse_check',
          label: 'Wake for the night',
          poolDescription: 'Wake for the night',
        }}
        labels={labels}
        values={{ normal: '', hunger: '', difficulty: '' }}
        onChange={onChange}
        onSubmit={onSubmit}
        loading={false}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Rouse check' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Rouse die'), { target: { value: '6' } });
    expect(onChange).toHaveBeenLastCalledWith('normal', '6');
    fireEvent.click(screen.getByRole('button', { name: 'Submit Rouse check' }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});

describe('Dialog and campaign load states', () => {
  test('traps dialog focus, closes on Escape, and restores prior focus', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">Open sheet</button>
        <Dialog label="Sheet details" open={false} onClose={onClose}>
          <button type="button">Close</button>
          <button type="button">Import</button>
        </Dialog>
      </>,
    );
    const opener = screen.getByRole('button', { name: 'Open sheet' });
    opener.focus();

    rerender(
      <>
        <button type="button">Open sheet</button>
        <Dialog label="Sheet details" open onClose={onClose}>
          <button type="button">Close</button>
          <button type="button">Import</button>
        </Dialog>
      </>,
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' })));
    expect(document.body.style.overflow).toBe('hidden');

    const lastButton = screen.getByRole('button', { name: 'Import' });
    lastButton.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <>
        <button type="button">Open sheet</button>
        <Dialog label="Sheet details" open={false} onClose={onClose}>
          <button type="button">Close</button>
        </Dialog>
      </>,
    );
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open sheet' }));
  });

  test('shows accessible loading and retryable campaign failure states', () => {
    const onRetry = vi.fn();
    const { rerender } = render(<LoadingState />);
    expect(screen.getByText('Loading campaign…')).toBeTruthy();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();

    rerender(<CampaignLoadError message="Campaign database is unavailable." onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Campaign database is unavailable.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
