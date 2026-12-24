// Tuple: [English label, Thai label, observable EN prompt cue, Thai UI preview cue].
// Only the EN label and EN observable cue enter LLM prompts.
export const playerMoods = {
  // Natural
  calm: ["Calm", "สงบ", "steady, composed voice", "น้ำเสียงสงบนิ่ง"],
  serious: ["Serious", "จริงจัง", "firm, deliberate speech", "พูดหนักแน่น ชัดถ้อยชัดคำ"],
  whispering: ["Whispering", "กระซิบ", "hushed, quiet whisper", "เสียงกระซิบแผ่วเบา"],
  thoughtful: ["Thoughtful", "ครุ่นคิด", "measured, reflective tone", "น้ำเสียงครุ่นคิดอย่างไตร่ตรอง"],
  curious: ["Curious", "สงสัยใคร่รู้", "inquisitive, interested tone", "น้ำเสียงสนใจ ใคร่รู้"],

  // Positive
  happy: ["Happy", "มีความสุข", "bright, enthusiastic delivery", "น้ำเสียงสดใส กระตือรือร้น"],
  playful: ["Playful", "ขี้เล่น", "light, teasing tone", "พูดหยอกล้อเบา ๆ"],
  teasing: ["Teasing", "แกล้งหยอก", "mischievous, teasing lilt", "น้ำเสียงแกล้งแหย่ กวนเบา ๆ"],
  affectionate: ["Affectionate", "อ่อนโยน", "warm, caring voice", "น้ำเสียงอบอุ่น ห่วงใย"],
  proud: ["Proud", "ภูมิใจ", "confident, warmly approving tone", "น้ำเสียงภูมิใจและชื่นชม"],
  relieved: ["Relieved", "โล่งใจ", "exhaling, noticeably relieved tone", "น้ำเสียงผ่อนคลายอย่างโล่งอก"],
  grateful: ["Grateful", "ซาบซึ้งใจ", "sincere, appreciative tone", "น้ำเสียงจริงใจและขอบคุณ"],

  // Vulnerable
  embarrassed: ["Embarrassed", "เขิน", "flustered, hesitant speech", "พูดติดขัดด้วยความเขิน"],
  shy: ["Shy", "ขี้อาย", "soft, bashful, timid voice", "เสียงแผ่วเบาอย่างขี้อาย"],
  nervous: ["Nervous", "ประหม่า", "uneasy pauses", "พูดเว้นช่วงอย่างไม่สบายใจ"],
  worried: ["Worried", "กังวล", "tense, concerned voice", "น้ำเสียงตึงเครียดและกังวล"],
  apologetic: ["Apologetic", "รู้สึกผิด", "hesitant, sorry, contrite voice", "น้ำเสียงสำนึกผิดและขอโทษ"],
  frightened: ["Frightened", "หวาดกลัว", "shaky, fearful voice", "เสียงสั่นด้วยความกลัว"],

  // Low energy
  sad: ["Sad", "เศร้า", "subdued, heavy voice", "เสียงเบาและหม่นเศร้า"],
  lonely: ["Lonely", "เหงา", "quiet, wistful delivery", "น้ำเสียงแผ่วเบา โหยหา"],
  tired: ["Tired", "เหนื่อย", "weary, low-energy speech", "น้ำเสียงอ่อนล้า ไร้เรี่ยวแรง"],
  disappointed: ["Disappointed", "ผิดหวัง", "restrained dissatisfaction", "น้ำเสียงข่มความผิดหวัง"],

  // Tense
  annoyed: ["Annoyed", "รำคาญ", "clipped, impatient delivery", "พูดห้วนอย่างไม่สบอารมณ์"],
  angry: ["Angry", "โกรธ", "sharp, heated voice", "น้ำเสียงแข็งกร้าว ร้อนแรง"],
  cold: ["Cold", "เย็นชา", "distant, detached tone", "น้ำเสียงเย็นชา ห่างเหิน"],
  sarcastic: ["Sarcastic", "ประชด", "dry, ironic emphasis", "เน้นคำอย่างเหน็บแนม"],
  suspicious: ["Suspicious", "ระแวง", "guarded, skeptical tone", "น้ำเสียงระแวงและไม่ไว้วางใจ"],
  defensive: ["Defensive", "ร้อนตัว", "guarded, quick to justify", "น้ำเสียงปกป้องตัวเองและร้อนตัว"],
  stern: ["Stern", "เข้มงวด", "strict, no-nonsense, authoritative tone", "น้ำเสียงเข้มงวด จริงจังและเด็ดขาด"],

  // Intimate
  flirtatious: ["Flirtatious", "ยั่วยวน", "sultry, teasing tone", "น้ำเสียงยั่วยวน หยอกเย้า"],
  seductive: ["Seductive", "เย้ายวน", "low, lingering, inviting voice", "เสียงทุ้มต่ำ เย้ายวนชวนหลงใหล"],
  aroused: ["Aroused", "มีอารมณ์", "heated, breathy voice thick with desire", "เสียงแหบพร่า เจืออารมณ์ปรารถนา"],
  breathless: ["Breathless", "หอบกระเส่า", "panting, ragged breaths between words", "พูดปนเสียงหอบกระเส่าขาดช่วง"],
  pleading: ["Pleading", "อ้อนวอน", "desperate, needy, begging tone", "น้ำเสียงอ้อนวอน โหยหาอย่างทนไม่ไหว"],
  moaning: ["Moaning", "ครางเสียว", "broken speech laced with soft moans", "เสียงสั่นเครือปนเสียงครางเสียว"],
  overwhelmed: ["Overwhelmed", "เสียวจนสติหลุด", "trembling, dazed, barely coherent speech", "เสียงสั่นพร่า พูดแทบไม่เป็นคำจากความเสียว"],
  afterglow: ["Afterglow", "อ่อนระทวย", "soft, languid, spent voice", "น้ำเสียงแผ่วเบา อ่อนระทวยและผ่อนคลาย"],

  // Power & Dynamic
  commanding: ["Commanding", "สั่งการ", "dominant, authoritative, unyielding tone", "น้ำเสียงทรงอำนาจ สั่งการอย่างเด็ดขาด"],
  possessive: ["Possessive", "หวงแหน", "low, intense, claiming tone", "น้ำเสียงเข้มข้น แสดงความเป็นเจ้าของ"],
  mocking_tease: ["Mocking / Degrading", "เย้ยหยันยั่วเย้า", "condescending, playfully humiliating tone", "น้ำเสียงเย้ยหยัน แกล้งยั่วให้เขินอาย"],
  submissive: ["Submissive", "ยอมจำนน", "soft, compliant, yielding voice", "น้ำเสียงอ่อนน้อม ยอมจำนนและเชื่อฟัง"],
} as const;

export const playerExpressions = {
  // Natural
  neutral: ["Neutral", "ปกติ", "relaxed features", "สีหน้าผ่อนคลาย"],
  expressionless: ["Expressionless", "ไร้อารมณ์", "still, unreadable features", "สีหน้านิ่ง อ่านไม่ออก"],

  // Smiling
  soft_smile: ["Soft smile", "ยิ้มอ่อน", "a small, gentle smile", "ยิ้มบาง ๆ อย่างอ่อนโยน"],
  bright_smile: ["Bright smile", "ยิ้มสดใส", "an open, cheerful smile", "ยิ้มกว้างอย่างสดใส"],
  forced_smile: ["Forced smile", "ฝืนยิ้ม", "a strained smile with visible tension", "ยิ้มเกร็งอย่างเห็นได้ชัด"],
  smirk: ["Smirk", "ยิ้มมุมปาก", "one corner of the mouth raised", "ยกมุมปากข้างหนึ่ง"],
  grinning: ["Grinning", "ยิ้มกริ่ม", "a wide, mischievous grin", "ยิ้มกว้างอย่างเจ้าเล่ห์"],
  wink: ["Winking", "ขยิบตา", "one eye closed in a playful wink", "ขยิบตาอย่างขี้เล่น"],

  // Shy
  blushing: ["Blushing", "หน้าแดง", "flushed cheeks", "แก้มแดง"],
  avoiding_eye_contact: ["Avoiding eye contact", "หลบตา", "gaze repeatedly shifts away", "คอยเบนสายตาหนี"],
  looking_down: ["Looking down", "ก้มหน้า", "lowered gaze", "หลุบตาลง"],

  // Distressed & Low energy
  teary_eyed: ["Teary-eyed", "น้ำตาคลอ", "eyes filling with tears", "น้ำตาเอ่อคลอ"],
  crying: ["Crying", "ร้องไห้", "tears running down the cheeks", "น้ำตาไหลอาบแก้ม"],
  exhausted: ["Exhausted", "อ่อนล้า", "heavy eyelids and tired features", "หนังตาหนัก สีหน้าอ่อนล้า"],
  sleepy: ["Sleepy", "ง่วงนอน", "drooping eyes and a drowsy look", "ตาปรือง่วงนอนแทบหลับ"],

  // Tense
  serious: ["Serious", "เคร่งขรึม", "focused, composed features", "สีหน้านิ่งและจดจ่อ"],
  frowning: ["Frowning", "ขมวดคิ้ว", "furrowed brows", "ขมวดคิ้วเข้าหากัน"],
  pouting: ["Pouting", "ทำปากยื่น", "lips slightly pushed forward", "ยื่นริมฝีปากเล็กน้อย"],
  skeptical: ["Skeptical", "หรี่ตามอง", "narrowed, doubtful eyes", "หรี่ตามองอย่างจับผิดและสงสัย"],
  glare: ["Glare", "จ้องเขม็ง", "a hard, confrontational stare", "จ้องเขม็งอย่างท้าทาย"],

  // Reactive
  surprised: ["Surprised", "ประหลาดใจ", "widened eyes", "เบิกตากว้าง"],
  shocked: ["Shocked", "ตกใจสุดขีด", "wide eyes and slack jaw in disbelief", "เบิกตากว้าง อ้าปากค้างด้วยความตกใจ"],
  confused: ["Confused", "สับสน", "a questioning look", "มองอย่างสงสัย"],

  // Intimate
  bedroom_eyes: ["Bedroom eyes", "ตาฉ่ำเยิ้ม", "half-lidded, heavy, inviting gaze", "ตาปรือฉ่ำเยิ้ม มองอย่างเชิญชวน"],
  lustful: ["Lustful", "สายตาหื่นกระหาย", "darkened, hungry, unapologetic stare", "จ้องมองอย่างหื่นกระหายและปรารถนา"],
  biting_lip: ["Biting lip", "กัดปาก", "teeth catching the lower lip in restraint or desire", "กัดริมฝีปากล่างอย่างอดกลั้นหรือยั่วยวน"],
  flushed: ["Heavily flushed", "หน้าแดงก่ำ", "deeply flushed cheeks, ears, and neck", "หน้าและคอแดงก่ำด้วยความร้อนรุ่ม"],
  sweating: ["Sweating / Damp", "เหงื่อซึม", "beads of sweat across flushed skin", "เหงื่อซึมทั่วใบหน้าที่แดงร้อน"],
  panting: ["Panting", "หอบปากเผยอ", "parted lips, shallow rapid breaths", "ริมฝีปากเผยอหอบหายใจถี่"],
  pleading_eyes: ["Pleading eyes", "ตาอ้อนวอน", "upward, wet, needy gaze", "ช้อนตามองอย่างอ้อนวอนและโหยหา"],

  // Climax & Intense
  ecstasy: ["Ecstasy", "สีหน้าสุขสม", "eyes squeezed shut, brows knit, mouth open in pure pleasure", "หลับตาแน่น คิ้วขมวด อ้าปากรับความเสียวสุดขีด"],
  ahegao: ["Ahegao / Mind-melted", "ตาเหลือกลิ้นห้อย", "eyes rolling back, deeply flushed, parted drooling lips with tongue slipping out", "ตาเหลือกค้าง หน้าแดงก่ำ ปากอ้าน้ำลายยืด ลิ้นห้อยอย่างสติหลุด"],
  dazed: ["Dazed / Afterglow", "ตาพร่ามึนงง", "unfocused, hazy eyes and slack, spent features", "แววตาพร่าเบลอ เหม่อลอยอย่างหมดแรง"],
  drooling: ["Drooling", "น้ำลายไหล", "parted lips with a thin trail of saliva", "ริมฝีปากเผยอมีน้ำลายไหลซึมมุมปาก"],
  tears_of_pleasure: ["Tears of pleasure", "น้ำตาคลอจากความเสียว", "flushed face with tears spilling from overwhelming sensation", "หน้าแดงจัด น้ำตาไหลอาบแก้มจากความเสียวเกินรับไหว"],
  dominant_smirk: ["Dominant smirk", "ยิ้มเหนือกว่า", "confident, possessive half-smile looking down", "ยิ้มมุมปากอย่างมั่นใจและถือไพ่เหนือกว่า"],
  humiliated_flush: ["Humiliated flush", "อับอายหน้าแดงจัด", "burning red face, trembling lips, struggling to hide shame", "หน้าแดงจัดด้วยความอับอาย ปากสั่นระริก"],
} as const;

export interface PlayerDelivery {
  mood?: keyof typeof playerMoods;
  expression?: keyof typeof playerExpressions;
}

export type PlayerDeliveryGroups = {
  [F in keyof PlayerDelivery]: ReadonlyArray<
    readonly [string, string, ReadonlyArray<NonNullable<PlayerDelivery[F]>>]
  >;
};

export const playerDeliveryGroups: PlayerDeliveryGroups = {
  mood: [
    ["Natural", "ทั่วไป", ["calm", "serious", "whispering", "thoughtful", "curious"]],
    ["Positive", "เชิงบวก", ["happy", "playful", "teasing", "affectionate", "proud", "relieved", "grateful"]],
    ["Vulnerable", "เปราะบาง", ["embarrassed", "shy", "nervous", "worried", "apologetic", "frightened"]],
    ["Low energy", "อ่อนล้าและเศร้า", ["sad", "lonely", "tired", "disappointed"]],
    ["Tense", "ตึงเครียด", ["annoyed", "angry", "cold", "sarcastic", "suspicious", "defensive", "stern"]],
    ["Intimate", "วาบหวาม", ["flirtatious", "seductive", "aroused", "breathless", "pleading", "moaning", "overwhelmed", "afterglow"]],
    ["Power & Dynamic", "ข่มและยอมจำนน", ["commanding", "possessive", "mocking_tease", "submissive"]],
  ],
  expression: [
    ["Natural", "ทั่วไป", ["neutral", "expressionless"]],
    ["Smiling", "รอยยิ้ม", ["soft_smile", "bright_smile", "forced_smile", "smirk", "grinning", "wink"]],
    ["Shy", "เขินอาย", ["blushing", "avoiding_eye_contact", "looking_down"]],
    ["Distressed & Tired", "อ่อนล้าและทุกข์ใจ", ["teary_eyed", "crying", "exhausted", "sleepy"]],
    ["Tense", "ตึงเครียด", ["serious", "frowning", "pouting", "skeptical", "glare"]],
    ["Reactive", "ปฏิกิริยา", ["surprised", "shocked", "confused"]],
    ["Intimate", "วาบหวาม", ["bedroom_eyes", "lustful", "biting_lip", "flushed", "sweating", "panting", "pleading_eyes"]],
    ["Climax & Intense", "ถึงจุดสุดยอดและรุนแรง", ["ecstasy", "ahegao", "dazed", "drooling", "tears_of_pleasure", "dominant_smirk", "humiliated_flush"]],
  ],
};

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
