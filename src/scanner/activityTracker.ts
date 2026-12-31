import * as path from 'path';
import { ChangeKind } from '../shared/types';

/** Ventana de tiempo (30s) para el "Agent Activity Pulse" */
export const RECENT_ACTIVITY_WINDOW_MS = 30_000;

/**
 * Registro en memoria de eventos recientes del FileSystemWatcher
 * para distinguir entre "Nuevo" (created) y "Editado" (modified).
 */
export class ActivityTracker {
  private readonly events = new Map<string, { timestamp: number; kind: 'created' | 'modified' }>();

  public record(filePath: string, kind: 'created' | 'modified', timestamp = Date.now()): void {
    const normalized = path.normalize(filePath);
    const existing = this.events.get(normalized);
    // Si fue creado recientemente (<30s), preservar 'created' aunque luego se guarde contenido
    if (
      existing &&
      existing.kind === 'created' &&
      timestamp - existing.timestamp <= RECENT_ACTIVITY_WINDOW_MS
    ) {
      this.events.set(normalized, { timestamp, kind: 'created' });
      return;
    }
    this.events.set(normalized, { timestamp, kind });
  }

  public remove(filePath: string): void {
    this.events.delete(path.normalize(filePath));
  }

  public resolveState(
    filePath: string,
    statMtimeMs: number,
    now = Date.now()
  ): {
    lastModified: number;
    recentlyModified: boolean;
    changeKind: ChangeKind;
  } {
    const normalized = path.normalize(filePath);
    const tracked = this.events.get(normalized);
    const effectiveTimestamp = tracked ? Math.max(tracked.timestamp, statMtimeMs) : statMtimeMs;
    const isRecent = now - effectiveTimestamp <= RECENT_ACTIVITY_WINDOW_MS;

    if (!isRecent) {
      if (tracked) {
        this.events.delete(normalized);
      }
      return {
        lastModified: effectiveTimestamp,
        recentlyModified: false,
        changeKind: 'idle',
      };
    }

    return {
      lastModified: effectiveTimestamp,
      recentlyModified: true,
      changeKind: tracked?.kind ?? 'modified',
    };
  }

  public hasActiveRecentNodes(now = Date.now()): boolean {
    for (const [key, entry] of this.events.entries()) {
      if (now - entry.timestamp <= RECENT_ACTIVITY_WINDOW_MS) {
        return true;
      }
      this.events.delete(key);
    }
    return false;
  }
}
