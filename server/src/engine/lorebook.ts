import type {
  ChatHistoryEntry,
  LorebookConfig,
  LorebookEntry,
  LorebookMatchSource,
  LorebookPosition,
  SelectiveLogic,
  TriggeredLoreDebug,
  TriggeredLoreEntry,
} from "@vnplayer/shared";

function toStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val
      .map((v) => String(v ?? "").trim())
      .filter(Boolean);
  }
  if (typeof val === "string") {
    return val
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizePosition(pos: unknown): LorebookPosition {
  if (pos === 0 || pos === "before_char") return 0;
  if (pos === 4 || pos === "at_depth") return 4;
  return 1;
}

function normalizeSelectiveLogic(val: unknown): SelectiveLogic {
  if (val === 1 || val === 2 || val === 3) return val;
  return 0;
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || `lorebook_${Date.now()}`
  );
}

/**
 * Imports a SillyTavern World Info JSON ({ entries: { "0": {...} } })
 * OR a Character Card V2 character_book ({ entries: [...] }) into VNPlayer's LorebookConfig.
 */
export function importSillyTavernLorebook(
  raw: unknown,
  fallbackName = "Imported Lorebook"
): LorebookConfig {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid lorebook JSON: expected an object");
  }
  const obj = raw as Record<string, unknown>;
  const name =
    typeof obj.name === "string" && obj.name.trim()
      ? obj.name.trim()
      : fallbackName;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? sanitizeSlug(obj.id)
      : sanitizeSlug(name);

  let rawEntries: unknown[] = [];
  if (Array.isArray(obj.entries)) {
    rawEntries = obj.entries;
  } else if (obj.entries && typeof obj.entries === "object") {
    rawEntries = Object.values(obj.entries as Record<string, unknown>);
  } else {
    throw new Error('Invalid lorebook JSON: missing "entries" object or array');
  }

  const entries: LorebookEntry[] = rawEntries
    .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === "object"))
    .map((e, idx) => {
      const uid =
        typeof e.uid === "number"
          ? e.uid
          : typeof e.id === "number"
            ? e.id
            : idx;
      const key = toStringArray(e.key ?? e.keys);
      const keysecondary = toStringArray(e.keysecondary ?? e.secondary_keys);
      const comment =
        typeof e.comment === "string"
          ? e.comment
          : typeof e.name === "string"
            ? e.name
            : `Entry ${idx + 1}`;
      const content = typeof e.content === "string" ? e.content : "";
      const disable =
        typeof e.disable === "boolean"
          ? e.disable
          : typeof e.enabled === "boolean"
            ? !e.enabled
            : false;
      const order =
        typeof e.order === "number"
          ? e.order
          : typeof e.insertion_order === "number"
            ? e.insertion_order
            : 100;
      const probability =
        typeof e.probability === "number"
          ? Math.max(0, Math.min(100, e.probability))
          : 100;

      return {
        uid,
        key,
        keysecondary,
        comment,
        content,
        constant: Boolean(e.constant),
        selective:
          typeof e.selective === "boolean"
            ? e.selective
            : keysecondary.length > 0,
        selectiveLogic: normalizeSelectiveLogic(e.selectiveLogic),
        order,
        position: normalizePosition(e.position),
        ...(typeof e.depth === "number" ? { depth: e.depth } : {}),
        disable,
        probability,
        ...(typeof e.caseSensitive === "boolean"
          ? { caseSensitive: e.caseSensitive }
          : {}),
        ...(typeof e.matchWholeWords === "boolean"
          ? { matchWholeWords: e.matchWholeWords }
          : {}),
        ...(typeof e.scanDepth === "number" ? { scanDepth: e.scanDepth } : {}),
        ...(typeof e.sticky === "number" && e.sticky > 0
          ? { sticky: Math.floor(e.sticky) }
          : {}),
        ...(typeof e.cooldown === "number" && e.cooldown > 0
          ? { cooldown: Math.floor(e.cooldown) }
          : {}),
      };
    });

  return {
    id,
    name,
    description: typeof obj.description === "string" ? obj.description : "",
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : true,
    scanDepth:
      typeof obj.scanDepth === "number"
        ? Math.max(1, Math.floor(obj.scanDepth))
        : typeof obj.scan_depth === "number"
          ? Math.max(1, Math.floor(obj.scan_depth))
          : 4,
    tokenBudget:
      typeof obj.tokenBudget === "number"
        ? Math.max(64, Math.floor(obj.tokenBudget))
        : typeof obj.token_budget === "number"
          ? Math.max(64, Math.floor(obj.token_budget))
          : 1024,
    recursiveScanning: Boolean(obj.recursiveScanning ?? obj.recursive_scanning),
    entries,
  };
}

/**
 * Exports a VNPlayer LorebookConfig in exact SillyTavern World Info JSON format
 * ({ name, description, entries: { "0": {...}, "1": {...} } }).
 */
export function exportSillyTavernLorebook(lorebook: LorebookConfig) {
  const entriesMap: Record<string, Record<string, unknown>> = {};
  lorebook.entries.forEach((entry, idx) => {
    const uid = typeof entry.uid === "number" ? entry.uid : idx;
    entriesMap[String(uid)] = {
      uid,
      key: entry.key,
      keysecondary: entry.keysecondary,
      comment: entry.comment,
      content: entry.content,
      constant: entry.constant,
      selective: entry.selective,
      selectiveLogic: entry.selectiveLogic,
      addMemo: true,
      order: entry.order,
      position: entry.position,
      depth: entry.depth ?? 4,
      disable: entry.disable,
      probability: entry.probability ?? 100,
      useProbability: true,
      caseSensitive: entry.caseSensitive ?? null,
      matchWholeWords: entry.matchWholeWords ?? null,
      scanDepth: entry.scanDepth ?? null,
      sticky: entry.sticky ?? 0,
      cooldown: entry.cooldown ?? 0,
    };
  });

  return {
    name: lorebook.name,
    description: lorebook.description ?? "",
    scanDepth: lorebook.scanDepth,
    tokenBudget: lorebook.tokenBudget,
    recursiveScanning: lorebook.recursiveScanning,
    entries: entriesMap,
  };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Strips invisible zero-width characters and collapses 3+ repeated characters
 * (e.g. "เสียวววว" -> "เสียว", "นมไหลลล" -> "นมไหล", "sooo" -> "so") while
 * leaving normal 2-character doubles ("cock", "pussy", "สวัสดี") untouched.
 */
export function normalizeLoreSearchText(text: string): string {
  if (!text) return "";
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/(.)\1{2,}/gu, "$1");
}

function matchKeywordDetailed(
  rawHaystack: string,
  normalizedHaystack: string,
  keyword: string,
  caseSensitive = false,
  matchWholeWords = false
): { matched: boolean; isRegex: boolean } {
  const trimmed = keyword.trim();
  if (!trimmed) return { matched: false, isRegex: false };

  // Support SillyTavern /regex/flags syntax
  const regexMatch = /^\/(.+)\/([a-z]*)$/.exec(trimmed);
  if (regexMatch) {
    try {
      const re = new RegExp(
        regexMatch[1]!,
        regexMatch[2] || (caseSensitive ? "" : "i")
      );
      return {
        matched: re.test(rawHaystack) || re.test(normalizedHaystack),
        isRegex: true,
      };
    } catch {
      return { matched: false, isRegex: true };
    }
  }

  if (matchWholeWords && /^[a-z0-9_\s-]+$/i.test(trimmed)) {
    const flags = caseSensitive ? "" : "i";
    const re = new RegExp(
      `(?<![a-z0-9_])${escapeRegex(trimmed)}(?![a-z0-9_])`,
      flags
    );
    return {
      matched: re.test(rawHaystack) || re.test(normalizedHaystack),
      isRegex: false,
    };
  }

  if (caseSensitive) {
    return {
      matched:
        rawHaystack.includes(trimmed) || normalizedHaystack.includes(trimmed),
      isRegex: false,
    };
  }
  const needle = trimmed.toLowerCase();
  return {
    matched:
      rawHaystack.toLowerCase().includes(needle) ||
      normalizedHaystack.toLowerCase().includes(needle),
    isRegex: false,
  };
}

interface EntryMatchDetail {
  hit: boolean;
  matchedKeyword?: string;
  matchCount: number;
  isRegex: boolean;
}

function evaluateEntryAgainstText(
  entry: LorebookEntry,
  rawHaystack: string,
  normalizedHaystack: string
): EntryMatchDetail {
  if (entry.disable || !entry.content.trim()) {
    return { hit: false, matchCount: 0, isRegex: false };
  }
  if (entry.key.length === 0) {
    return { hit: false, matchCount: 0, isRegex: false };
  }

  let matchCount = 0;
  let firstMatchedKeyword: string | undefined;
  let matchedViaRegex = false;

  for (const k of entry.key) {
    const res = matchKeywordDetailed(
      rawHaystack,
      normalizedHaystack,
      k,
      entry.caseSensitive,
      entry.matchWholeWords
    );
    if (res.matched) {
      matchCount += 1;
      if (firstMatchedKeyword === undefined) {
        firstMatchedKeyword = k.trim();
        matchedViaRegex = res.isRegex;
      }
    }
  }

  if (matchCount === 0) {
    return { hit: false, matchCount: 0, isRegex: false };
  }

  if (!entry.selective || entry.keysecondary.length === 0) {
    return {
      hit: true,
      matchedKeyword: firstMatchedKeyword,
      matchCount,
      isRegex: matchedViaRegex,
    };
  }

  const secondaryHits = entry.keysecondary.map(
    (k) =>
      matchKeywordDetailed(
        rawHaystack,
        normalizedHaystack,
        k,
        entry.caseSensitive,
        entry.matchWholeWords
      ).matched
  );

  let secondaryPass = true;
  switch (entry.selectiveLogic) {
    case 0: // AND ANY
      secondaryPass = secondaryHits.some(Boolean);
      break;
    case 1: // NOT ALL
      secondaryPass = !secondaryHits.every(Boolean);
      break;
    case 2: // NOT ANY
      secondaryPass = !secondaryHits.some(Boolean);
      break;
    case 3: // AND ALL
      secondaryPass = secondaryHits.every(Boolean);
      break;
    default:
      secondaryPass = true;
  }

  return secondaryPass
    ? {
        hit: true,
        matchedKeyword: firstMatchedKeyword,
        matchCount,
        isRegex: matchedViaRegex,
      }
    : { hit: false, matchCount: 0, isRegex: false };
}

export function estimateLoreEntryTokens(entry: LorebookEntry): number {
  return Math.ceil(entry.content.length / 4) + 4;
}

export function formatTriggeredLoreDebug(
  triggered: readonly TriggeredLoreEntry[]
): TriggeredLoreDebug[] {
  return triggered.map((item) => ({
    lorebookId: item.lorebookId,
    lorebookName: item.lorebookName,
    uid: item.entry.uid,
    comment: item.entry.comment,
    position: item.entry.position,
    ...(typeof item.entry.depth === "number" ? { depth: item.entry.depth } : {}),
    matchedBy: item.matchedBy ?? (item.entry.constant ? "constant" : "keyword"),
    ...(item.matchedKeyword ? { matchedKeyword: item.matchedKeyword } : {}),
    ...(typeof item.inCurrentMessage === "boolean"
      ? { inCurrentMessage: item.inCurrentMessage }
      : {}),
    estimatedTokens: estimateLoreEntryTokens(item.entry),
  }));
}

export interface EvaluateLorebooksInput {
  lorebooks: readonly LorebookConfig[];
  playerMessage: string;
  history: readonly ChatHistoryEntry[];
  locationName: string;
  locationDescription: string;
  characterNames: readonly string[];
  rng?: () => number;
}

interface CandidateLoreMatch {
  entry: LorebookEntry;
  matchedBy: LorebookMatchSource;
  matchedKeyword?: string;
  inCurrentMessage: boolean;
  score: number;
}

/**
 * Evaluates all enabled lorebooks against the current turn context,
 * supporting constant entries, regex/keyword/selective triggers, Thai elongation
 * normalization, per-entry scanDepth, stateless sticky turn persistence,
 * recursive scanning, relevance-weighted token budgeting, and order sorting.
 */
export function evaluateLorebooks(
  input: EvaluateLorebooksInput
): TriggeredLoreEntry[] {
  const {
    lorebooks,
    playerMessage,
    history,
    locationName,
    locationDescription,
    characterNames,
    rng = Math.random,
  } = input;

  const activeBooks = lorebooks.filter((b) => b.enabled && b.entries.length > 0);
  if (activeBooks.length === 0) return [];

  const rawPlayerMsg = playerMessage ?? "";
  const normPlayerMsg = normalizeLoreSearchText(rawPlayerMsg);
  const sceneMeta = [
    locationName,
    locationDescription,
    characterNames.join(" "),
  ]
    .filter(Boolean)
    .join("\n");
  const normSceneMeta = normalizeLoreSearchText(sceneMeta);

  // Pre-normalize history entries once across all books
  const historyTexts = history.map((h) => ({
    raw: h.rawText ?? "",
    norm: normalizeLoreSearchText(h.rawText ?? ""),
  }));

  const allTriggered: TriggeredLoreEntry[] = [];

  for (const book of activeBooks) {
    const bookDefaultDepth = Math.max(1, book.scanDepth || 4);
    const triggeredUids = new Set<number>();
    const candidates: CandidateLoreMatch[] = [];
    const newlyTriggeredText: string[] = [];

    // Pass 0: Constant, current player message, per-entry scanDepth, and sticky lookback
    for (const entry of book.entries) {
      if (entry.disable || !entry.content.trim()) continue;

      let match: CandidateLoreMatch | null = null;

      if (entry.constant) {
        match = {
          entry,
          matchedBy: "constant",
          inCurrentMessage: false,
          score: 10000,
        };
      } else {
        // 1) Direct match on current playerMessage (highest relevance)
        const curHit = evaluateEntryAgainstText(entry, rawPlayerMsg, normPlayerMsg);
        if (curHit.hit) {
          match = {
            entry,
            matchedBy: curHit.isRegex ? "regex" : "keyword",
            matchedKeyword: curHit.matchedKeyword,
            inCurrentMessage: true,
            score: 500 + Math.min(curHit.matchCount, 5) * 40,
          };
        } else {
          // 2) Per-entry scanDepth window + scene metadata
          const entryDepth =
            typeof entry.scanDepth === "number" && entry.scanDepth > 0
              ? Math.floor(entry.scanDepth)
              : bookDefaultDepth;
          const recentSlice = historyTexts.slice(-entryDepth);
          const rawWindow = [
            rawPlayerMsg,
            ...recentSlice.map((h) => h.raw),
            sceneMeta,
          ]
            .filter(Boolean)
            .join("\n");
          const normWindow = [
            normPlayerMsg,
            ...recentSlice.map((h) => h.norm),
            normSceneMeta,
          ]
            .filter(Boolean)
            .join("\n");

          const windowHit = evaluateEntryAgainstText(entry, rawWindow, normWindow);
          if (windowHit.hit) {
            // Find recency bonus (most recent matching history message gets higher score)
            let recencyBonus = 10;
            for (let i = recentSlice.length - 1; i >= 0; i--) {
              const singleHit = evaluateEntryAgainstText(
                entry,
                recentSlice[i]!.raw,
                recentSlice[i]!.norm
              );
              if (singleHit.hit) {
                recencyBonus = Math.max(10, 80 - (recentSlice.length - 1 - i) * 10);
                break;
              }
            }
            match = {
              entry,
              matchedBy: windowHit.isRegex ? "regex" : "keyword",
              matchedKeyword: windowHit.matchedKeyword,
              inCurrentMessage: false,
              score: 200 + recencyBonus + Math.min(windowHit.matchCount, 3) * 10,
            };
          } else if (typeof entry.sticky === "number" && entry.sticky > 0) {
            // 3) Stateless sticky lookback (1 turn ≈ 2 messages: user + assistant)
            const stickyMsgWindow = Math.max(entryDepth, Math.floor(entry.sticky) * 2);
            const stickySlice = historyTexts.slice(-stickyMsgWindow);
            if (stickySlice.length > 0) {
              const rawSticky = stickySlice.map((h) => h.raw).join("\n");
              const normSticky = stickySlice.map((h) => h.norm).join("\n");
              const stickyHit = evaluateEntryAgainstText(
                entry,
                rawSticky,
                normSticky
              );
              if (stickyHit.hit) {
                let recencyBonus = 5;
                for (let i = stickySlice.length - 1; i >= 0; i--) {
                  const singleHit = evaluateEntryAgainstText(
                    entry,
                    stickySlice[i]!.raw,
                    stickySlice[i]!.norm
                  );
                  if (singleHit.hit) {
                    recencyBonus = Math.max(
                      5,
                      60 - (stickySlice.length - 1 - i) * 4
                    );
                    break;
                  }
                }
                match = {
                  entry,
                  matchedBy: "sticky",
                  matchedKeyword: stickyHit.matchedKeyword,
                  inCurrentMessage: false,
                  score: 100 + recencyBonus,
                };
              }
            }
          }
        }
      }

      if (!match) continue;
      const prob = entry.probability ?? 100;
      if (prob < 100 && rng() * 100 > prob) continue;

      triggeredUids.add(entry.uid);
      candidates.push(match);
      newlyTriggeredText.push(entry.content);
    }

    // Pass 1: Recursive scanning (entries triggered by content of Pass 0 entries)
    if (book.recursiveScanning && newlyTriggeredText.length > 0) {
      const rawRecursive = newlyTriggeredText.join("\n");
      const normRecursive = normalizeLoreSearchText(rawRecursive);
      for (const entry of book.entries) {
        if (triggeredUids.has(entry.uid)) continue;
        if (entry.disable || !entry.content.trim()) continue;
        const recHit = evaluateEntryAgainstText(
          entry,
          rawRecursive,
          normRecursive
        );
        if (!recHit.hit) continue;
        const prob = entry.probability ?? 100;
        if (prob < 100 && rng() * 100 > prob) continue;

        triggeredUids.add(entry.uid);
        candidates.push({
          entry,
          matchedBy: "recursive",
          matchedKeyword: recHit.matchedKeyword,
          inCurrentMessage: false,
          score: 150,
        });
      }
    }

    // Rank by relevance score DESC first so current-turn hits win tokenBudget over stale matches
    candidates.sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.entry.order !== b.entry.order) return a.entry.order - b.entry.order;
      return a.entry.uid - b.entry.uid;
    });

    // Enforce book's token budget (~4 chars/token)
    let usedTokens = 0;
    const budget = Math.max(64, book.tokenBudget || 1024);
    const selected: CandidateLoreMatch[] = [];
    for (const item of candidates) {
      const est = estimateLoreEntryTokens(item.entry);
      if (usedTokens + est > budget && selected.length > 0) {
        continue;
      }
      usedTokens += est;
      selected.push(item);
    }

    // Sort final selected entries by ST order ascending for stable prompt injection
    selected.sort((a, b) => {
      if (a.entry.order !== b.entry.order) return a.entry.order - b.entry.order;
      if (a.entry.constant !== b.entry.constant) return a.entry.constant ? -1 : 1;
      return a.entry.uid - b.entry.uid;
    });

    for (const item of selected) {
      allTriggered.push({
        lorebookId: book.id,
        lorebookName: book.name,
        entry: item.entry,
        matchedBy: item.matchedBy,
        ...(item.matchedKeyword ? { matchedKeyword: item.matchedKeyword } : {}),
        inCurrentMessage: item.inCurrentMessage,
        score: item.score,
      });
    }
  }

  return allTriggered;
}
