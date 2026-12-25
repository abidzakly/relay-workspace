/**
 * The page the model asked to open (`open_page`), held until the answer goes back to the tab that heard the user.
 * One at a time; a page from an earlier ask never carries over.
 */
export class PendingNavigation {
  private path: string | null = null;

  set(path: string): void {
    this.path = path;
  }

  /** The page to open, once. */
  take(): string | null {
    const p = this.path;
    this.path = null;
    return p;
  }

  clear(): void {
    this.path = null;
  }
}
