// English label, Thai label, observable cue. Only these descriptions enter prompts.
export const playerMoods = {
  calm: ["Calm", "สงบ", "steady, composed voice"],
  happy: ["Happy", "มีความสุข", "bright, enthusiastic delivery"],
  playful: ["Playful", "ขี้เล่น", "light, teasing tone"],
  affectionate: ["Affectionate", "อ่อนโยน", "warm, caring voice"],
  embarrassed: ["Embarrassed", "เขิน", "flustered, hesitant speech"],
  nervous: ["Nervous", "ประหม่า", "uneasy pauses"],
  sad: ["Sad", "เศร้า", "subdued, heavy voice"],
  lonely: ["Lonely", "เหงา", "quiet, wistful delivery"],
  tired: ["Tired", "เหนื่อย", "weary, low-energy speech"],
  worried: ["Worried", "กังวล", "tense, concerned voice"],
  serious: ["Serious", "จริงจัง", "firm, deliberate speech"],
  annoyed: ["Annoyed", "รำคาญ", "clipped, impatient delivery"],
  angry: ["Angry", "โกรธ", "sharp, heated voice"],
  cold: ["Cold", "เย็นชา", "distant, detached tone"],
  sarcastic: ["Sarcastic", "ประชด", "dry, ironic emphasis"],
  frightened: ["Frightened", "หวาดกลัว", "shaky, fearful voice"],
  disappointed: ["Disappointed", "ผิดหวัง", "restrained dissatisfaction"],
} as const;

export const playerExpressions = {
  neutral: ["Neutral", "ปกติ", "relaxed features"],
  soft_smile: ["Soft smile", "ยิ้มอ่อน", "a small, gentle smile"],
  bright_smile: ["Bright smile", "ยิ้มสดใส", "an open, cheerful smile"],
  forced_smile: ["Forced smile", "ฝืนยิ้ม", "a strained smile with visible tension"],
  smirk: ["Smirk", "ยิ้มมุมปาก", "one corner of the mouth raised"],
  blushing: ["Blushing", "หน้าแดง", "flushed cheeks"],
  avoiding_eye_contact: ["Avoiding eye contact", "หลบตา", "gaze repeatedly shifts away"],
  looking_down: ["Looking down", "ก้มหน้า", "lowered gaze"],
  serious: ["Serious", "เคร่งขรึม", "focused, composed features"],
  frowning: ["Frowning", "ขมวดคิ้ว", "furrowed brows"],
  pouting: ["Pouting", "ทำปากยื่น", "lips slightly pushed forward"],
  surprised: ["Surprised", "ประหลาดใจ", "widened eyes"],
  confused: ["Confused", "สับสน", "a questioning look"],
  teary_eyed: ["Teary-eyed", "น้ำตาคลอ", "eyes filling with tears"],
  crying: ["Crying", "ร้องไห้", "tears running down the cheeks"],
  exhausted: ["Exhausted", "อ่อนล้า", "heavy eyelids and tired features"],
  expressionless: ["Expressionless", "ไร้อารมณ์", "still, unreadable features"],
  glare: ["Glare", "จ้องเขม็ง", "a hard, confrontational stare"],
} as const;

export interface PlayerDelivery {
  mood?: keyof typeof playerMoods;
  expression?: keyof typeof playerExpressions;
}

// null means invalid input, undefined means ordinary dialogue.
export function parseDelivery(raw: unknown, voiceOnly = false): PlayerDelivery | undefined | null {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { mood, expression } = raw as PlayerDelivery;
  if (Object.keys(raw).some(k => k !== "mood" && k !== "expression") ||
      (mood !== undefined && (typeof mood !== "string" || !Object.hasOwn(playerMoods, mood))) ||
      (expression !== undefined && (typeof expression !== "string" || !Object.hasOwn(playerExpressions, expression)))) return null;
  const face = voiceOnly ? undefined : expression;
  if (!mood && !face) return undefined;
  return { ...(mood && { mood }), ...(face && { expression: face }) };
}
