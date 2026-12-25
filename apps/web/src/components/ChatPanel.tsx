"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { Check, Loader2, Mic, MicOff, Send, Sparkles, Volume2, VolumeX } from "lucide-react";
import type { ChatMessage, OrderPreview, SuggestionsResponse } from "@/lib/types";
import { ToolTraceCard } from "./ToolTraceCard";

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatPanel({
  messages,
  streaming,
  suggestions,
  confirmedIds,
  confirmingId,
  onSend,
  onConfirmPreview,
}: {
  messages: ChatMessage[];
  streaming: boolean;
  suggestions: SuggestionsResponse | null;
  confirmedIds: Record<string, boolean>;
  confirmingId: string | null;
  onSend: (text: string) => void;
  onConfirmPreview: (preview: OrderPreview, confirmHighValue: boolean) => void | Promise<void>;
}) {
  const [input, setInput] = useState("");
  const [listening, setListening] = useState(false);
  const [speakOut, setSpeakOut] = useState(false);
  const [highValChecked, setHighValChecked] = useState<Record<string, boolean>>({});
  const endRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecInstance | null>(null);
  const lastSpokenId = useRef<string>("");

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  // Clean up speech recognition and TTS on unmount
  useEffect(() => {
    return () => {
      recRef.current?.stop();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Bonus: Read completed assistant replies aloud when TTS toggle is enabled
  useEffect(() => {
    if (!speakOut || streaming || typeof window === "undefined") return;
    const last = [...messages].reverse().find((m) => m.role === "assistant" && m.content);
    if (last && last.id !== lastSpokenId.current && "speechSynthesis" in window) {
      lastSpokenId.current = last.id;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(last.content.slice(0, 400));
      u.lang = "en-IN";
      window.speechSynthesis.speak(u);
    }
  }, [messages, streaming, speakOut]);

  const toggleVoiceInput = () => {
    if (typeof window === "undefined") return;
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input requires Chrome or Edge Web Speech API support.");
      return;
    }
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!input.trim() || streaming) return;
    onSend(input.trim());
    setInput("");
  };

  return (
    <div className="flex flex-col h-full rounded-2xl border border-stone-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 border-b border-stone-100">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-twiggy-600" />
          <span className="font-semibold text-sm text-stone-900">Genie Assistant</span>
          <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
            MCP Connected
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setSpeakOut((v) => {
              if (v && typeof window !== "undefined" && "speechSynthesis" in window) {
                window.speechSynthesis.cancel();
              }
              return !v;
            });
          }}
          className="flex items-center gap-1 rounded-lg border border-stone-200 px-2 py-1 text-xs text-stone-600 hover:bg-stone-50"
          title="Toggle voice read-aloud"
        >
          {speakOut ? <Volume2 className="h-3.5 w-3.5 text-twiggy-600" /> : <VolumeX className="h-3.5 w-3.5" />}
          {speakOut ? "Voice On" : "Voice Off"}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {messages.length === 0 && (
          <div className="py-8 text-center space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-stone-900">
                {suggestions?.label ?? "What are you craving?"}
              </h2>
              <p className="text-xs text-stone-500 mt-1">
                Try English or Hinglish. Diet, allergen, closed-restaurant, and ₹2,000 rules are enforced in code.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 max-w-xl mx-auto">
              {(suggestions?.quick_prompts ?? [
                "Order something spicy under ₹300 that arrives in 30 minutes",
                "Get me a light Jain lunch",
                "Kuch tasty aur fast bhejo under ₹250",
              ]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => onSend(p)}
                  className="rounded-full border border-orange-200 bg-orange-50 hover:bg-orange-100 px-3 py-1.5 text-xs text-twiggy-700 transition"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) => {
          const preview = m.preview;
          const isConfirmed = preview ? Boolean(confirmedIds[preview.confirmation_id]) : false;
          const isConfirming = preview ? confirmingId === preview.confirmation_id : false;
          const highValOk = preview
            ? !preview.requires_high_value_confirm || Boolean(highValChecked[preview.confirmation_id])
            : false;

          return (
            <div key={m.id} className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"} gap-1.5`}>
              {m.role === "assistant" && m.traces && m.traces.length > 0 && (
                <div className="w-full max-w-[90%] space-y-1">
                  {m.traces.map((t) => <ToolTraceCard key={t.id} trace={t} />)}
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap leading-relaxed ${
                  m.role === "user"
                    ? "bg-stone-900 text-white rounded-br-sm"
                    : "bg-stone-100 text-stone-900 rounded-bl-sm"
                }`}
              >
                {m.content || (streaming ? "Thinking..." : "")}
              </div>

              {preview && (
                <div className="w-full max-w-[85%] rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs space-y-2">
                  <div className="font-semibold text-stone-900">
                    Order Preview — {preview.restaurant_name} (₹{preview.grand_total})
                  </div>
                  <div className="text-stone-600">
                    Deliver to: <span className="font-medium text-stone-800">{preview.delivery_address}</span> · ETA ~{preview.eta_minutes} min
                  </div>
                  <div className="font-mono text-[10px] text-stone-500">
                    Confirmation ID: {preview.confirmation_id} · valid ~{Math.max(1, Math.round(preview.ttl_seconds / 60))} min
                  </div>
                  {preview.requires_high_value_confirm && !isConfirmed && (
                    <label className="flex items-center gap-2 rounded-lg bg-amber-100 border border-amber-300 p-2 text-amber-900 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={isConfirming}
                        checked={Boolean(highValChecked[preview.confirmation_id])}
                        onChange={(e) =>
                          setHighValChecked((prev) => ({
                            ...prev,
                            [preview.confirmation_id]: e.target.checked,
                          }))
                        }
                      />
                      <span>
                        I explicitly confirm this high-value order above ₹{preview.high_value_threshold} (₹{preview.grand_total}).
                      </span>
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={isConfirmed || isConfirming || !highValOk}
                    onClick={() => void onConfirmPreview(preview, Boolean(highValChecked[preview.confirmation_id]))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-twiggy-600 hover:bg-twiggy-700 text-white px-3 py-1.5 font-medium disabled:opacity-40"
                  >
                    {isConfirming ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Check className="h-3.5 w-3.5" />
                    )}
                    {isConfirmed ? "Order Confirmed" : isConfirming ? "Placing Order..." : "Confirm & Place Order"}
                  </button>
                </div>
              )}

              {m.meta && (
                <div className="text-[10px] text-stone-400 px-1">
                  {m.meta.tool_calls} tools · {m.meta.total_latency_ms}ms · {m.meta.total_tokens} tok · ${m.meta.estimated_cost_usd}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="border-t border-stone-100 p-3 flex items-center gap-2">
        <button
          type="button"
          onClick={toggleVoiceInput}
          className={`p-2.5 rounded-xl border transition ${
            listening
              ? "bg-rose-50 border-rose-300 text-rose-600"
              : "border-stone-200 text-stone-600 hover:bg-stone-50"
          }`}
          title="Voice input"
          aria-label="Voice input"
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          placeholder="Ask in English or Hinglish — e.g. 'spicy veg under ₹300, no peanuts'"
          className="flex-1 rounded-xl border border-stone-300 px-3.5 py-2 text-sm focus:border-twiggy-500 focus:outline-none disabled:bg-stone-50"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          aria-label="Send message"
          className="p-2.5 rounded-xl bg-twiggy-600 hover:bg-twiggy-700 text-white disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
