import { useEffect, useRef, useState } from "react";
import { CHOICE_INTERACTIONS, type ChoiceInteraction } from "@vnplayer/shared";

const labels: Record<ChoiceInteraction, [string, string]> = {
  reply: ["Reply", "ตอบ"],
  gesture: ["Gesture", "แสดงท่าทาง"],
  observe: ["Observe", "สังเกต"],
  comfort: ["Comfort", "ปลอบใจ"],
  tease: ["Tease", "หยอกล้อ"],
  invite: ["Invite", "ชวน"],
  activity: ["Activity", "ทำกิจกรรม"],
  assist: ["Assist", "ช่วยเหลือ"],
  discuss: ["Discuss", "แลกเปลี่ยนความเห็น"],
  intimate: ["Intimate", "ใกล้ชิด"],
};

interface Props {
  disabled: boolean;
  language?: "en" | "th";
  characterId: string;
  participantIds?: string[];
  targetSpeakerId?: string;
  targetName?: string;
  isRemoteCall?: boolean;
  onSend: (text: string) => void;
}

const action = "cursor-pointer border border-neutral-400/50 bg-neutral-800/85 px-3 py-2 text-xs uppercase tracking-wide text-neutral-100 hover:border-neutral-200 hover:bg-neutral-700/90 focus-visible:outline-neutral-300";
const row = "ak-choice-bar cursor-pointer px-3 py-3 text-sm sm:text-base text-neutral-100 hover:text-white focus-visible:outline-neutral-300";

function renderChoiceLine(line: string) {
  const parts: Array<{ text: string; action: boolean }> = [];
  const re = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    if (match.index > last) {
      parts.push({ text: line.slice(last, match.index), action: false });
    }
    parts.push({ text: (match[1] ?? match[2] ?? "").trim(), action: true });
    last = re.lastIndex;
  }
  if (last < line.length) {
    parts.push({ text: line.slice(last), action: false });
  }
  if (parts.length === 0) return line;
  return parts.map((part, idx) =>
    part.action ? (
      <span key={idx} className="italic text-neutral-400 text-xs sm:text-sm">
        {part.text}
      </span>
    ) : (
      <span key={idx}>{part.text}</span>
    )
  );
}

// VNStage remounts this control when the conversation context changes.
export function InteractionChoices({ disabled, language, characterId, participantIds, targetSpeakerId,
  targetName, isRemoteCall, onSend }: Props) {
  const thai = language === "th";
  const label = (id: ChoiceInteraction) => labels[id][thai ? 1 : 0];
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [selected, select] = useState<ChoiceInteraction>();
  const [results, setResults] = useState<Partial<Record<ChoiceInteraction, string[] | "error">>>({});
  const requests = useRef(new Map<ChoiceInteraction, AbortController>());
  const options = selected && results[selected];

  useEffect(() => {
    const pending = requests.current;
    return () => {
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
  }, []);

  useEffect(() => {
    if (dialog.current?.open) heading.current?.focus();
  }, [selected]);

  async function choose(interaction: ChoiceInteraction, refresh = false) {
    select(interaction);
    if ((!refresh && results[interaction]) || requests.current.has(interaction)) return;
    const controller = new AbortController();
    requests.current.set(interaction, controller);
    setResults((prev) => ({ ...prev, [interaction]: undefined }));
    try {
      const response = await fetch("/api/chat/choices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ interaction, characterId, participantIds, targetSpeakerId, isRemoteCall }),
      });
      if (!response.ok) throw new Error();
      const { choices } = await response.json() as { choices?: string[] };
      if (!choices?.length) throw new Error();
      if (!controller.signal.aborted) setResults((prev) => ({ ...prev, [interaction]: choices }));
    } catch {
      if (!controller.signal.aborted) setResults((prev) => ({ ...prev, [interaction]: "error" }));
    } finally {
      requests.current.delete(interaction);
    }
  }

  function close() {
    dialog.current?.close();
    select(undefined);
    trigger.current?.focus();
  }

  function submit(line: string) {
    close();
    onSend(line);
  }

  return <>
    <button type="button" ref={trigger} disabled={disabled} aria-haspopup="dialog"
      aria-label={thai ? "ตัวเลือกบทสนทนา" : "Dialogue Choices"} title={thai ? "ตัวเลือก" : "Choices"}
      className="shrink-0 cursor-pointer border border-white/20 bg-white/[0.06] px-3 py-2 text-neutral-200 hover:border-cyan-400/80 hover:text-cyan-200 disabled:opacity-35"
      onClick={() => dialog.current?.showModal()}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-4 w-4">
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
    </button>
    <dialog ref={dialog} aria-labelledby="interaction-title" onCancel={(event) => {
      event.preventDefault();
      close();
    }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
      className="m-auto max-h-[90dvh] w-[min(95vw,42rem)] overflow-y-auto bg-transparent text-white backdrop:bg-black/50 backdrop:backdrop-blur-[2px]">
      <div className="flex flex-col gap-3 p-3">
        <h3 tabIndex={-1} ref={heading} id="interaction-title"
          className="self-center border border-neutral-400/40 bg-neutral-900/90 px-5 py-2 text-sm uppercase tracking-widest text-neutral-100 outline-none">
          {selected ? label(selected) : thai ? "เลือกวิธีโต้ตอบ" : "Interaction"}
          {participantIds && " · " + (targetName ?? (thai ? "ทุกคน" : "Everyone"))}
        </h3>
        {!selected ? (
          <div className={isRemoteCall ? "grid grid-cols-2 gap-2 sm:grid-cols-3" : "grid grid-cols-2 gap-2 sm:grid-cols-5"}>
            {CHOICE_INTERACTIONS.filter((id) => !isRemoteCall || id !== "gesture").map((id) =>
              <button key={id} type="button" className={row} onClick={() => choose(id)}>{label(id)}</button>
            )}
          </div>
        ) : options === "error" ? (
          <p className="ak-choice-bar p-4 text-center" role="alert">{thai ? "สร้างตัวเลือกไม่สำเร็จ" : "Couldn’t generate options."}</p>
        ) : !options ? (
          <p className="ak-choice-bar p-4 text-center text-neutral-200" role="status">{thai ? "กำลังเตรียมตัวเลือก…" : "Preparing options…"}</p>
        ) : options.map((line) => (
          <button key={line} type="button" className={row} onClick={() => submit(line)}>
            {renderChoiceLine(line)}
          </button>
        ))}
        <div className="flex flex-wrap justify-center gap-2">
          {selected && <button className={action} type="button" onClick={() => select(undefined)}>
            {thai ? "เปลี่ยนวิธีโต้ตอบ" : "Change interaction"}
          </button>}
          {selected && options && <button className={action} type="button" onClick={() => choose(selected, true)}>
            {options === "error" ? (thai ? "ลองอีกครั้ง" : "Retry") : (thai ? "ตัวเลือกใหม่" : "New Options")}
          </button>}
          <button className={action} type="button" onClick={close}>{thai ? "ยกเลิก" : "Cancel"}</button>
        </div>
      </div>
    </dialog>
  </>;
}
