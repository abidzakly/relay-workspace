/** Settings > AI engines: the card's own text, the feature tiers (Light, Medium, Heavy) and per-feature overrides. */
export const aiTiers = {
  card: {
    title: 'AI engines',
    checkConnection: 'Check connection',
  },
  engines: {
    claude_cli: 'Claude CLI',
    anthropic_api: 'Anthropic API',
    cursor_cli: 'Cursor CLI',
    antigravity_cli: 'Antigravity CLI',
    codex_cli: 'Codex CLI',
    hermes_cli: 'Hermes Agent',
    zai_api: 'GLM (Z.ai)',
    deepseek_api: 'DeepSeek',
    compat_api: 'Custom API',
  },
  block: {
    title: 'Feature tiers',
    hint: 'Set a model and effort once per tier for each agent. Whichever engine answers, also a fallback after a usage limit, uses your choice for the tier. Unset uses the built-in default.',
  },
  tier: {
    light: 'Light',
    medium: 'Medium',
    heavy: 'Heavy',
  },
  tierHint: {
    light: 'Quick text: summaries, MR text, explanations. Built-in: Haiku, low effort.',
    medium: 'Deeper answers and prompts for agents. Built-in: Opus, medium effort.',
    heavy:
      'The hardest work, worth a bigger model or more effort. Built-in: same as Medium until you choose.',
  },
  layout: {
    label: 'Layout',
    cards: 'Cards',
    matrix: 'Matrix',
    tabs: 'Tabs',
    stored: 'The layout is stored in this browser only.',
  },
  agent: 'Agent',
  features: 'Features',
  noFeatures: 'No features in this tier.',
  noEngines: 'No engine is on and available yet. Set one up under Quick answers above.',
  moveTo: 'Tier of {{name}}',
  modelOf: '{{tier}} model for {{agent}}',
  effortOf: '{{tier}} effort for {{agent}}',
  effortAuto: 'Effort: auto',
  builtInDefault: 'Built-in default',
  agentDefault: "The CLI's default",
  apiModel: 'Model from Model APIs',
  cursorEffort: 'Effort is part of the Cursor model.',
  sameAsClaude: 'Uses the Claude CLI choice when unset.',
  suggest: {
    title: 'Suggested for Heavy',
    hint: 'These features drive an agent’s edits or weigh many changes at once, so a stronger model pays off most here.',
    applyAll: 'Move all to Heavy',
    move: 'Move to Heavy',
    dismiss: 'Hide suggestion',
    why: {
      'propose-change':
        'Writes the prompt a coding agent follows to change your code. A weak prompt means wrong edits.',
      'request-change-batch':
        'Turns every review note into one agent prompt. Many notes at once need more reasoning.',
      'stack-suggest':
        'Reads several cards and branches to find which builds on which. A wrong order breaks a stack.',
    },
  },
  advanced: {
    title: 'Per-feature overrides',
    hintNone:
      'Every feature follows its tier. Open a feature to give it its own agent, model or effort.',
    hint_one: '1 feature goes its own way. Open a row to change it.',
    hint_other: '{{count}} features go their own way. Open a row to change it.',
    legacyLabel: 'Old default',
    legacyHint:
      'From before tiers: applies to features without their own choice, where the tier has none.',
    usesTier: 'follows its tier',
    reset: 'Reset',
    agentOf: '{{name}} agent',
    modelOfFeature: '{{name}} model',
    effortOfFeature: '{{name}} effort',
    automatic: 'Automatic',
    effortSummary: '{{effort}} effort',
  },
  groups: {
    reviewDeck: 'Review Deck',
    createMr: 'Create MR',
    cockpit: 'Cockpit',
    bulkStart: 'Bulk start',
    mrInbox: 'MR Inbox',
    mrThreads: 'MR threads',
    builds: 'Builds',
    testBench: 'Test Bench',
    meetings: 'Meetings',
    codeReview: 'Code Review',
  },
  feature: {
    triage: { label: 'Triage', hint: 'Sorts the hunks into trivial, normal and critical.' },
    'quiz-cards': {
      label: 'Quiz cards',
      hint: 'The questions that check you understood a change.',
    },
    'explain-hunk': { label: 'Explain a hunk', hint: '"Explain" on a hunk.' },
    'grade-teachback': { label: 'Grade my answer', hint: 'Grades your own explanation.' },
    'request-change': {
      label: 'Request a change',
      hint: 'The prompt sent to a coding agent for one note.',
    },
    'request-change-batch': {
      label: 'Request changes (batch)',
      hint: 'One prompt for all notes at once.',
    },
    'mr-summary': { label: 'MR summary', hint: 'The summary on the confirm screen.' },
    'mr-chat': { label: 'MR chat', hint: 'Answers your questions about the MR.' },
    'turn-summary': {
      label: 'Agent turn summary',
      hint: 'The phone notification after an agent turn.',
    },
    'chat-title': {
      label: 'Chat name',
      hint: 'Names a new Cockpit chat from its first message.',
    },
    'mode-suggest': {
      label: 'Mode suggestion',
      hint: 'Suggests Chat, Allow everything, Plan first or Grill me when the rules cannot tell.',
    },
    'chat-keypoints': {
      label: 'Chat key points',
      hint: 'Lists the topics, decisions, open items and findings of a Cockpit chat.',
    },
    'session-digest': {
      label: 'Session digest',
      hint: 'Sums up a session another message @mentions.',
    },
    'chat-topic-summary': {
      label: 'Key point summary',
      hint: 'Summarizes the part of a chat behind one key point.',
    },
    'base-suggest': {
      label: 'Base branch suggestion',
      hint: 'Picks the base for a new card branch.',
    },
    'stack-suggest': {
      label: 'Card order suggestion',
      hint: '"Analyze order with AI" links cards that build on each other.',
    },
    'mr-order': {
      label: 'MR merge order',
      hint: '"Merge order" in the MR Inbox suggests the order to merge a repo\'s open MRs.',
    },
    'explain-thread': {
      label: 'Explain a review comment',
      hint: '"Ask AI" on a reviewer comment (the first explanation).',
    },
    'explain-thread-chat': {
      label: 'Ask AI about a review comment (chat)',
      hint: 'Follow-up questions after "Ask AI" explains a comment.',
    },
    'build-diagnose': {
      label: 'Analyze a failed build',
      hint: '"Analyze with AI" on a failed build: the cause, where, and what to do next.',
    },
    'build-diagnose-chat': {
      label: 'Ask AI about a failed build (chat)',
      hint: 'Follow-up questions after "Analyze with AI".',
    },
    'build-resolve-conflict': {
      label: 'Resolve a QA preview conflict',
      hint: '"Fix with AI & retry": resolves a merge conflict inside the preview only.',
    },
    'build-fix-edits': {
      label: 'Fix a failed build (patch)',
      hint: 'Writes a small code fix for a failed build, shown before anything changes.',
    },
    'test-log-finding': {
      label: 'Finding from app log errors',
      hint: 'Drafts a finding from the errors a running app logged.',
    },
    'meeting-import': {
      label: 'Import meetings',
      hint: '"Import" reads a screenshot or pasted text into meetings.',
    },
    'meeting-quick': {
      label: 'Describe a meeting',
      hint: '"Describe it" in New turns one sentence into a filled-in Schedule form.',
    },
    'meeting-agenda': {
      label: 'Meeting agenda',
      hint: '"Draft agenda" writes the notes guests see.',
    },
    'meeting-message': {
      label: 'Meeting message',
      hint: '"Write a message": running late, can\'t make it, or move it.',
    },
    'meeting-brief': {
      label: 'Meeting brief',
      hint: '"Brief" gathers related MRs, cards and earlier notes into a few points.',
    },
    'meeting-followup': {
      label: 'Meeting follow-up',
      hint: '"Follow up" turns notes into a summary, decisions, actions and an e-mail.',
    },
    'meeting-day': {
      label: 'Day look-ahead',
      hint: "The morning push about the day's meetings.",
    },
    'commit-message': {
      label: 'Commit message',
      hint: 'Writes the message when you commit uncommitted changes.',
    },
    'explain-change-chat': {
      label: 'Explain a file change (chat)',
      hint: '"Explain" on a file, with follow-up questions.',
    },
    'propose-change': {
      label: 'Propose changes',
      hint: 'The agent prompt for changes to a file or the whole branch.',
    },
  },
};
