import type { Doc, Store } from './community.ts';

/** Keeps everything in memory. The tests use it, and the server builds on it. */
export class MemoryStore implements Store {
  protected kinds = new Map<string, Map<string, Doc>>();
  pictures = new Map<string, string>();
  private kind(k: string) { let m = this.kinds.get(k); if (!m) this.kinds.set(k, m = new Map()); return m; }
  all<T extends Doc>(kind: string) { return [...this.kind(kind).values()] as T[]; }
  get<T extends Doc>(kind: string, id: string) { return this.kind(kind).get(id) as T | undefined; }
  put(kind: string, doc: Doc) { this.kind(kind).set(doc.id, doc); }
  drop(kind: string, id: string) { this.kind(kind).delete(id); }
  keepPicture(dataUrl: string) { const a = `/pictures/${crypto.randomUUID()}`; this.pictures.set(a, dataUrl); return a; }
  dropPicture(address: string) { this.pictures.delete(address); }
}
