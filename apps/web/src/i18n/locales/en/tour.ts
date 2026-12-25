/** The tour engine's own words (buttons, counters). Chapter copy lands with the chapters. */
export const tour = {
  next: 'Next',
  back: 'Back',
  skip: 'Skip chapter',
  close: 'Close tour',
  finish: 'Done',
  showMe: 'Show me',
  tryIt: 'Try it',
  missionDone: 'Done, nice.',
  step: 'Step {{n}} of {{total}}',
  region: 'Feature tour',
  chapters: {
    around: 'Get around',
    code: 'Code & review',
    cockpit: 'Cockpit',
    ship: 'Build & ship',
    plan: 'Planning',
    assistant: 'Assistant',
    finish: 'Set up',
  },
  steps: {
    palette: {
      title: 'Everything, one shortcut away',
      body: 'The command palette finds any page, card, MR or setting, and runs actions. It is the fastest way around Relay.',
      task: 'Press Cmd/Ctrl+K, or click the search box.',
    },
    overview: {
      title: 'Start from the front page',
      body: 'Overview shows what needs you today, engineering health and where the release stands.',
    },
    notifications: {
      title: 'One list for what changed',
      body: 'Merge requests, pipelines, SLAs, builds and agents land here, with what still needs action.',
      task: 'Open Notifications.',
    },
    more: {
      title: 'Always there',
      body: 'Branches (run, review, open an MR), Changelog, Audit (every change Relay made, with an Undo) and the Appearance Lab are always on, whichever features you switch on.',
    },
    mrInbox: {
      title: 'Your merge requests, by what needs you',
      body: 'MR Inbox sorts the merge requests of your repos so the ones waiting on you come first.',
      task: 'Open MR Inbox.',
    },
    codeReview: {
      title: 'Read a diff calmly',
      body: 'Pick a merge request or two branches and read the changes, with the AI at your side if you want it.',
    },
    reviews: {
      title: 'Where you are a reviewer',
      body: 'Merge requests in any project where you review or were mentioned. Needs a personal GitLab token.',
    },
    cockpit: {
      title: 'Chats and coding agents',
      body: 'Cockpit runs Claude, Codex, Cursor and others on your cards, each in its own worktree. You choose how the agent works: Chat, Plan first, Grill me or Allow everything.',
      task: 'Open Cockpit.',
    },
    composerTask: {
      title: 'It suggests the right mode',
      body: 'Describe a big change and Relay offers Plan first; ask open questions and it offers Grill me. Nothing is sent.',
      task: 'Start a chat, then type a long task in the box: a few sentences.',
    },
    composerMr: {
      title: "Bring a review's threads in",
      body: 'Paste a merge request link and Relay offers to bring that MR’s unresolved review threads into the chat. Nothing is sent.',
      task: 'In a chat, paste a merge request link in the box.',
    },
    helpers: {
      title: 'Little helpers that save a step',
      body: 'Long pastes become a file, a full chat offers a fresh start with a summary, replies the agent suggests become buttons, and you can quote or edit any message. They only offer; you decide.',
    },
    testBench: {
      title: 'Check an app against its design',
      body: 'Compare a running app with its Figma frames.',
    },
    release: {
      title: 'Release without the ceremony',
      body: 'Version merge requests, tags and the release train in one place.',
    },
    pipelines: {
      title: 'The CI you already have',
      body: 'Run each project’s GitLab pipelines and manual deploy jobs, and read their logs.',
    },
    promote: {
      title: 'Main to pre-prod',
      body: 'Cherry-pick merged work in one MR and see each environment’s version.',
    },
    builds: {
      title: 'Flutter builds and uploads',
      body: 'Build, upload and watch the build queue.',
      task: 'Open Builds.',
    },
    board: {
      title: 'Your Notion cards, with their MRs',
      body: 'Cards by status, each with its merge requests alongside.',
      task: 'Open the Board.',
    },
    sprints: {
      title: 'What fits in a sprint',
      body: 'Sprint capacity and what fits in it.',
    },
    calendar: {
      title: 'Your calendars in one place',
      body: 'Google, Outlook and calendar feeds, with a floating alert during a meeting, a brief before and a follow-up after.',
    },
    kpi: {
      title: 'Points, effort and SLAs',
      body: 'Presets for teams that track them.',
    },
    syncHealth: {
      title: 'When cards and MRs disagree',
      body: 'Sync Health lists the mismatches with one-click fixes.',
    },
    reader: {
      title: 'A calm column to read in',
      body: 'Markdown and text documents, on any device.',
    },
    mute: {
      title: 'Mute with one key',
      body: 'Say your wake phrase to talk to Relay. To keep it quiet, mute the microphone from the pill at the top, or with the mute shortcut.',
      task: 'Press Alt+M, or click the pill.',
    },
    voiceSetup: {
      title: 'Talk to Relay',
      body: 'Say your own wake phrase and ask “did Budi comment on my MR?”. It looks things up and asks for your spoken yes before it changes anything. Off by default; your voice stays on this machine.',
    },
    setup: {
      title: 'Finish the setup',
      body: 'Some features wait for a connection or a token. The setup checklist at the top of Settings lists what is missing and what it unlocks.',
    },
  },
  setupLeft_one: '{{count}} thing is still to set up.',
  setupLeft_other: '{{count}} things are still to set up.',
  replay: 'Replay a chapter',
  state: {
    done: 'Done',
    skipped: 'Skipped',
    started: 'In progress',
    todo: 'Not seen',
  },
  overture: {
    one: 'Relay.',
    two: 'Your work, in one calm place.',
    three: 'Let us look around.',
    skip: 'Skip intro',
    start: 'Begin the tour',
  },
};
