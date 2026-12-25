/**
 * The browser's Appearance settings (Settings → This browser → Appearance) that Jarvis may read and change
 * (`ui_appearance`). They live in the tab (localStorage), so the server only hands a change back to the tab that heard
 * the user. The language has its own tool (`ui_language`).
 */
export const APPEARANCE_CHOICES = {
  /** Wake = light, Dream = dark, Auto = follow the system. */
  theme: ['light', 'dark', 'system'],
  /** The landing page: the 3D Living Workspace, or the classic sidebar with Overview. */
  homeMode: ['scene', 'classic'],
  /** The 3D core's look: S = ring ship, A = ring pipeline gimbal, B = block-built sphere gimbal. */
  mode3d: ['S', 'A', 'B'],
  /** The core's progress: the current release cycle, or all time. */
  scope: ['cycle', 'all'],
  /** The ASCII art effect over the 3D scene. */
  ascii: ['off', 'full'],
  asciiTone: ['color', 'dull'],
  /** Frames per second for the 3D core; 0 = no cap. */
  fpsCap: [0, 30, 60],
  /** No animation, transition, blur or 3D anywhere. */
  lightweight: [true, false],
  /** Reward sounds. */
  soundOn: [true, false],
  /** Vibration on rewards. */
  hapticsOn: [true, false],
  /** The floating agent bubble. */
  agentBubble: [true, false],
} as const;

export type AppearanceKey = keyof typeof APPEARANCE_CHOICES;
export type Appearance = {
  -readonly [K in AppearanceKey]: (typeof APPEARANCE_CHOICES)[K][number];
};
export type AppearancePatch = Partial<Appearance>;

export const APPEARANCE_KEYS = Object.keys(APPEARANCE_CHOICES) as AppearanceKey[];

/**
 * The known keys with an allowed value, from untrusted input (a tool call, a request body). `bad` names each key
 * whose value is not allowed; unknown keys are dropped.
 */
export function parseAppearance(input: unknown): { patch: AppearancePatch; bad: AppearanceKey[] } {
  const patch: Record<string, unknown> = {};
  const bad: AppearanceKey[] = [];
  if (!input || typeof input !== 'object') return { patch, bad };
  const o = input as Record<string, unknown>;
  for (const key of APPEARANCE_KEYS) {
    if (!(key in o) || o[key] === undefined || o[key] === null) continue;
    const allowed = APPEARANCE_CHOICES[key] as readonly unknown[];
    if (allowed.includes(o[key])) patch[key] = o[key];
    else bad.push(key);
  }
  return { patch: patch as AppearancePatch, bad };
}

/** One line for the model: `theme=dark, lightweight=false, …`. */
export function describeAppearance(a: AppearancePatch): string {
  return APPEARANCE_KEYS.filter((k) => a[k] !== undefined)
    .map((k) => `${k}=${String(a[k])}`)
    .join(', ');
}
