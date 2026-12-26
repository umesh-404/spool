import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** A small JSON file, replaced in one step so a crash or power cut can't leave it half-written. */
export class JsonFile<T> {
  private timer: NodeJS.Timeout | null = null;
  private due = 0;
  private pending: T | null = null;

  constructor(private readonly file: string) {
    mkdirSync(path.dirname(file), { recursive: true });
  }

  read(): unknown {
    if (!existsSync(this.file)) return null;
    try {
      return JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      // Keep the unreadable file for inspection instead of overwriting it.
      try {
        renameSync(this.file, `${this.file}.damaged-${Date.now()}`);
      } catch {}
      return null;
    }
  }

  save(value: T, within = 400): void {
    this.pending = value;
    const due = Date.now() + within;
    if (this.timer && this.due <= due) return;
    if (this.timer) clearTimeout(this.timer);
    this.due = due;
    this.timer = setTimeout(() => this.flush(), within);
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending === null) return;
    const value = this.pending;
    this.pending = null;
    const tmp = `${this.file}.tmp`;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        writeFileSync(tmp, JSON.stringify(value));
        renameSync(tmp, this.file);
        return;
      } catch (e) {
        if (attempt === 2) console.error('Could not save', this.file, e);
      }
    }
  }
}
