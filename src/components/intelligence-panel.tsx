"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Sparkles, Plus, X, ShieldCheck, MessageCircle, BookOpen, Target } from "lucide-react";

type Message = { id: string; role: "user" | "assistant"; content: string };
type StreamEvent = { type: "delta"; text: string } | { type: "done"; truncated?: boolean } | { type: "error"; message: string };

const starters = [
  { icon: BookOpen, text: "Help me plan my research work." },
  { icon: Target, text: "Help me prioritize my goals this week." },
  { icon: MessageCircle, text: "Help me organize everything on my mind." },
];

function makeContext(messages: Message[]) {
  const selected: { role: Message["role"]; content: string }[] = [];
  let remaining = 16_000;
  for (const message of messages.slice(-11).reverse()) {
    const content = message.content.trim().slice(0, message.role === "user" ? 2000 : 6000);
    if (!content) continue;
    if (content.length > remaining) break;
    selected.unshift({ role: message.role, content });
    remaining -= content.length;
  }
  return selected;
}

export default function IntelligencePanel({ active }: { active: boolean }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const abortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (active && transcriptRef.current) {
      const node = transcriptRef.current;
      node.scrollTop = node.scrollHeight;
    }
  }, [messages, active]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(text: string) {
    const content = text.trim();
    if (!content || content.length > 2000 || abortRef.current) return;
    const abort = new AbortController();
    abortRef.current = abort;
    const user: Message = { id: crypto.randomUUID(), role: "user", content };
    const assistant: Message = { id: crypto.randomUUID(), role: "assistant", content: "" };
    const next = [...messages, user];
    setMessages([...next, assistant]);
    setDraft("");
    setNotice("");
    setBusy(true);
    let received = "";
    let completed = false;
    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: makeContext(next) }),
        signal: abort.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        const json = await response.json().catch(() => null);
        throw new Error(typeof json?.error === "string" ? json.error : "Intelligence is unavailable.");
      }
      if (!response.body) throw new Error("No response received.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      try {
        function handle(line: string) {
          if (!line.trim()) return;
          const event = JSON.parse(line) as StreamEvent;
          if (event.type === "delta" && typeof event.text === "string") {
            received += event.text;
            const current = received;
            setMessages(previous => previous.map(message => message.id === assistant.id ? { ...message, content: current } : message));
          } else if (event.type === "done") {
            completed = true;
            if (event.truncated) setNotice("Response limit reached. Ask me to continue if needed.");
          } else if (event.type === "error") {
            throw new Error(event.message);
          }
        }
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) handle(line);
        }
        buffer += decoder.decode();
        if (buffer.trim()) handle(buffer);
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      if (!completed || !received.trim()) throw new Error("The response was incomplete. Please try again.");
    } catch (error) {
      if (abort.signal.aborted) setNotice("Response stopped.");
      else setNotice(error instanceof Error ? error.message : "Something went wrong. Please try again.");
      if (!received.trim()) {
        setMessages(previous => previous.filter(message => message.id !== assistant.id && message.id !== user.id));
        setDraft(previous => previous || content);
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  function clearConversation() {
    if (abortRef.current) return;
    setMessages([]);
    setNotice("");
    setDraft("");
  }

  return (
    <section aria-label="DashTracker Intelligence" className="dt-enter mx-auto w-full max-w-4xl min-w-0 space-y-4">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[18px] border border-white/10 bg-[var(--accent-glow)] text-[var(--accent)]">
            <Sparkles size={23} />
          </span>
          <div className="min-w-0">
            <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Intelligence</h2>
            <p className="text-xs text-neutral-400">Your personal AI assistant</p>
          </div>
        </div>
        <button type="button" disabled={busy || !messages.length} onClick={clearConversation}
          className="dt-touch flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/10 bg-[var(--dt-surface)] px-3 text-xs font-medium text-neutral-200 disabled:opacity-40">
          <Plus size={16}/><span>New chat</span>
        </button>
      </header>

      <div className="overflow-hidden rounded-[26px] border border-white/10 bg-[var(--dt-surface)] shadow-xl shadow-black/15">
        <div ref={transcriptRef} tabIndex={0} aria-label="Conversation" className="min-h-[240px] max-h-[48vh] overflow-y-auto overscroll-contain px-4 py-5 dashtracker-scrollbar sm:min-h-[350px] sm:max-h-[55vh] sm:px-6">
          {messages.length === 0 ? (
            <div className="mx-auto max-w-xl py-4 sm:py-12">
              <h3 className="text-2xl font-semibold tracking-tight sm:text-3xl">What&apos;s on your mind?</h3>
              <p className="mt-3 text-sm leading-6 text-neutral-400">Ask a question, share an idea, or tell me what you need to get done.</p>
              <div className="mt-6 grid gap-2">
                {starters.map(({ icon: Icon, text }) => (
                  <button type="button" key={text} onClick={() => { setDraft(text); composerRef.current?.focus(); }}
                    className="flex min-h-12 items-center gap-3 rounded-2xl border border-white/10 bg-[var(--dt-field)] px-4 py-3 text-left text-sm text-neutral-200 transition hover:border-[var(--accent)]/50">
                    <Icon size={18} className="shrink-0 text-[var(--accent)]" /><span className="flex-1">{text}</span><ArrowRight size={16} className="shrink-0 text-neutral-400"/>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map(message => (
                <div key={message.id} className={message.role === "user" ? "flex justify-end" : "flex items-start gap-3"}>
                  {message.role === "assistant" && <span className="mt-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-glow)] text-[var(--accent)]"><Sparkles size={17}/></span>}
                  <div className={message.role === "user"
                    ? "max-w-[88%] whitespace-pre-wrap break-words rounded-[20px] rounded-br-md bg-[var(--dt-raised)] px-4 py-3 text-sm leading-6 text-neutral-100 [overflow-wrap:anywhere]"
                    : "min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-7 text-neutral-100 [overflow-wrap:anywhere]"}>
                    {message.role === "assistant" && <p className="mb-1 text-[11px] font-medium text-[var(--accent)]">Intelligence</p>}
                    {message.content || (busy ? <span className="text-neutral-400" role="status">Thinking…</span> : "")}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={submit} className="border-t border-white/10 p-3 sm:p-4">
          {notice && <p role="status" className="mb-3 rounded-xl border border-white/10 bg-[var(--dt-field)] px-3 py-2 text-xs leading-5 text-neutral-300">{notice}</p>}
          <div className="flex items-end gap-2 rounded-[20px] border border-white/15 bg-[var(--dt-field)] p-2 focus-within:border-[var(--accent)]/60">
            <textarea ref={composerRef} aria-label="Message Intelligence" rows={2} maxLength={2000}
              value={draft} onChange={event => setDraft(event.target.value)}
              placeholder="Tell me anything…" className="max-h-40 min-h-12 min-w-0 flex-1 resize-y bg-transparent px-2 py-2 text-base leading-6 text-white outline-none placeholder:text-neutral-500"
              onKeyDown={event => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send(draft);
                }
              }}/>
            {busy ? <button type="button" onClick={() => abortRef.current?.abort()} aria-label="Stop response" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-white"><X size={20}/></button>
              : <button type="submit" disabled={!draft.trim()} aria-label="Send message" className="dt-touch flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--accent)] text-[var(--dt-on-accent)] disabled:opacity-30"><ArrowRight size={20}/></button>}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-1 px-1 text-[11px] text-neutral-400">
            <span>{busy ? "Generating response…" : "20 AI attempts per UTC day"}</span><span>{draft.length}/2000</span>
          </div>
        </form>
      </div>

      <div className="flex items-start gap-2 px-1 text-xs leading-5 text-neutral-400">
        <ShieldCheck size={16} className="mt-0.5 shrink-0"/>
        <p>Messages are sent to Groq to generate replies. Do not share passwords or sensitive data. This chat stays in this open app session; web search, persistent memory, actions and connected apps are not enabled yet.</p>
      </div>
    </section>
  );
}
