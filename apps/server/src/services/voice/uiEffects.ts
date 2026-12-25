import type { AppearancePatch } from '@relay/shared';

/**
 * Things the model asked the browser tab that heard the user to do (`ui_language`, `ui_appearance`, `chat_action`, `note_save`), held until the
 * answer goes back to that tab. One at a time per kind; an effect from an earlier ask never carries over.
 */
export class PendingUiEffect {
  private lang: 'id' | 'en' | null = null;
  private appearance: AppearancePatch | null = null;
  private url: string | null = null;
  private run: { sessionId: string; command: string } | null = null;
  private note: string | null = null;

  setLang(lang: 'id' | 'en'): void {
    this.lang = lang;
  }
  /** Settings from several calls in one answer add up; a later value for the same key wins. */
  setAppearance(patch: AppearancePatch): void {
    this.appearance = { ...this.appearance, ...patch };
  }
  setUrl(url: string): void {
    this.url = url;
  }
  setRun(run: { sessionId: string; command: string }): void {
    this.run = run;
  }
  /** A note Jarvis just saved (`note_save`), for the tab's notice. */
  setNoteSaved(text: string): void {
    this.note = text;
  }

  /** The language to switch to, once. */
  takeLang(): 'id' | 'en' | null {
    const l = this.lang;
    this.lang = null;
    return l;
  }
  /** The Appearance settings to apply, once. */
  takeAppearance(): AppearancePatch | null {
    const a = this.appearance;
    this.appearance = null;
    return a;
  }
  /** The https link to open in a new tab, once. */
  takeUrl(): string | null {
    const u = this.url;
    this.url = null;
    return u;
  }
  /** The command to run in a chat's terminal, once. */
  takeRun(): { sessionId: string; command: string } | null {
    const r = this.run;
    this.run = null;
    return r;
  }

  /** The note to show in a notice, once. */
  takeNoteSaved(): string | null {
    const n = this.note;
    this.note = null;
    return n;
  }

  clear(): void {
    this.lang = null;
    this.appearance = null;
    this.url = null;
    this.run = null;
    this.note = null;
  }
}
