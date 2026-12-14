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
  background: boolean;
  promise: Promise<HTMLImageElement | null>;
  finish: (image: HTMLImageElement | null) => void;
};

export class AssetManager {
  private cache = new Map<string, HTMLImageElement>();
  private backgrounds = new Set<string>();
  private pending = new Map<string, Job>();
  private queue: Job[] = [];
  private active = 0;
  private bytes = 0;
  readonly stats = { hits: 0, joined: 0, loads: 0, failures: 0, evictions: 0 };

  constructor(
    private budget = (compact ? 48 : 128) * 1024 * 1024,
    private limit = compact ? 2 : 4,
    private createImage = () => new Image(),
    private backgroundLimit = compact ? 2 : 4
  ) {}

  snapshot() {
    return { ...this.stats, bytes: this.bytes, backgrounds: this.backgrounds.size, active: this.active, queued: this.queue.length };
  }

  load(url: string, priority: Priority = "visible", background = false): Promise<HTMLImageElement | null> {
    const hit = this.cache.get(url);
    if (hit) {
      this.stats.hits++;
      this.cache.delete(url);
      this.cache.set(url, hit);
      if (this.backgrounds.delete(url)) this.backgrounds.add(url);
      return Promise.resolve(hit);
    }
    const existing = this.pending.get(url);
    if (existing) {
      this.stats.joined++;
      existing.background ||= background;
      if (rank[priority] < rank[existing.priority]) existing.priority = priority;
      return existing.promise;
    }
    let finish!: Job["finish"];
    const promise = new Promise<HTMLImageElement | null>((resolve) => { finish = resolve; });
    const job = { url, priority, background, promise, finish };
    this.pending.set(url, job);
    this.queue.push(job);
    this.pump();
    return promise;
  }

  cancelSpeculation() {
    this.queue = this.queue.filter((job) => {
      if (job.priority === "visible") return true;
      this.pending.delete(job.url);
      job.finish(null);
      return false;
    });
  }

  private evict(url: string) {
    const image = this.cache.get(url)!;
    this.cache.delete(url);
    this.backgrounds.delete(url);
    this.bytes -= image.naturalWidth * image.naturalHeight * 4;
    this.stats.evictions++;
  }

  // Superseded requests may finish, but must never repopulate the cache.
  clear() {
    this.cache.clear();
    this.backgrounds.clear();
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
        if (job.background && this.backgrounds.size >= this.backgroundLimit) {
          this.evict(this.backgrounds.values().next().value!);
        }
        while (this.bytes + size > this.budget && this.cache.size) {
          this.evict(this.cache.keys().next().value!);
        }
        if (job.background) this.backgrounds.add(job.url);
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
