import { getBaseSpriteUrl, getFaceSpriteUrl, resolveBaseSprite, resolveFaceSprite } from "@vnplayer/shared";

export const compact = typeof matchMedia !== "undefined" && matchMedia("(max-width: 768px), (pointer: coarse)").matches;

export function measure(name: string, start: number) {
  const key = "vn:" + name;
  if (performance.getEntriesByName(key).length >= 100) performance.clearMeasures(key);
  performance.measure(key, { start });
}

type Priority = "visible" | "next" | "idle";
const rank = { visible: 0, next: 1, idle: 2 };
type Job = {
  url: string;
  priority: Priority;
  promise: Promise<HTMLImageElement | null>;
  finish: (image: HTMLImageElement | null) => void;
};

export class AssetManager {
  private cache = new Map<string, HTMLImageElement>();
  private pending = new Map<string, Job>();
  private queue: Job[] = [];
  private active = 0;
  private bytes = 0;
  readonly stats = { hits: 0, joined: 0, loads: 0, failures: 0, evictions: 0 };

  constructor(
    private budget = (compact ? 48 : 128) * 1024 * 1024,
    private limit = compact ? 2 : 4,
    private createImage = () => new Image()
  ) {}

  snapshot() {
    return { ...this.stats, bytes: this.bytes, active: this.active, queued: this.queue.length };
  }

  load(url: string, priority: Priority = "visible"): Promise<HTMLImageElement | null> {
    const hit = this.cache.get(url);
    if (hit) {
      this.stats.hits++;
      this.cache.delete(url);
      this.cache.set(url, hit);
      return Promise.resolve(hit);
    }
    const existing = this.pending.get(url);
    if (existing) {
      this.stats.joined++;
      if (rank[priority] < rank[existing.priority]) existing.priority = priority;
      return existing.promise;
    }
    let finish!: Job["finish"];
    const promise = new Promise<HTMLImageElement | null>((resolve) => { finish = resolve; });
    const job = { url, priority, promise, finish };
    this.pending.set(url, job);
    this.queue.push(job);
    this.pump();
    return promise;
  }

  // Superseded requests may finish, but must never repopulate the cache.
  clear() {
    this.cache.clear();
    this.bytes = 0;
    this.pending.clear();
    for (const job of this.queue.splice(0)) job.finish(null);
  }

  private pump() {
    this.queue.sort((a, b) => rank[a.priority] - rank[b.priority]);
    while (this.active < this.limit && this.queue.length) {
      const job = this.queue.shift()!;
      this.active++;
      void this.run(job);
    }
  }

  private async run(job: Job) {
    const start = performance.now();
    this.stats.loads++;
    try {
      const image = this.createImage();
      image.fetchPriority = job.priority === "visible" ? "high" : "low";
      image.src = job.url;
      await image.decode();
      if (this.pending.get(job.url) !== job) return job.finish(null);
      const size = image.naturalWidth * image.naturalHeight * 4;
      if (size <= this.budget) {
        while (this.bytes + size > this.budget && this.cache.size) {
          const [url, old] = this.cache.entries().next().value!;
          this.cache.delete(url);
          this.bytes -= old.naturalWidth * old.naturalHeight * 4;
          this.stats.evictions++;
        }
        this.cache.set(job.url, image);
        this.bytes += size;
      }
      measure("image-decode-ready", start);
      job.finish(image);
    } catch {
      this.stats.failures++;
      job.finish(null);
    } finally {
      if (this.pending.get(job.url) === job) this.pending.delete(job.url);
      this.active--;
      this.pump();
    }
  }
}

export const assets = new AssetManager();

export type VersionUrl = (url: string) => string;

export function spriteUrls(version: VersionUrl, character: {
  characterId: string;
  availableBases: readonly string[];
  availableFaces: readonly string[];
  base?: string | null;
  face?: string | null;
}) {
  const { characterId, availableBases, availableFaces } = character;
  const base = resolveBaseSprite(availableBases, character.base);
  const face = resolveFaceSprite(availableFaces, character.face);
  return {
    base, face,
    bodyUrl: availableBases.includes(base) ? version(getBaseSpriteUrl(characterId, base)) : "",
    faceUrl: availableFaces.includes(face) ? version(getFaceSpriteUrl(characterId, face)) : "",
  };
}

export function warmSprite(sprite: ReturnType<typeof spriteUrls>, priority: Priority) {
  return [sprite.bodyUrl, sprite.faceUrl].filter(Boolean).map((url) => assets.load(url, priority));
}
