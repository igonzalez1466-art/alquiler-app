"use client";
import { userMessage } from "@/app/lib/userMessage";

import { useRef, useState, useTransition } from "react";
import { sendMessageAction } from "./actions";
import { chatSafetyMessage, detectChatSafetyReason } from "@/app/lib/chatSafety";

export default function SendMessageForm({ conversationId, isClosed, restrictBeforePayment }: { conversationId: string; isClosed: boolean; restrictBeforePayment: boolean }) {
  const [draft, setDraft] = useState("");
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const reason = restrictBeforePayment ? detectChatSafetyReason(draft) : null;

  return (
    <div className="mobile-chat-composer space-y-2 border-t border-slate-200 bg-white p-3 lg:px-5 lg:py-4">
      <form
        action={(formData) => {
          if (isClosed || submitting.current || reason) return;
          submitting.current = true;
          setError("");
          startTransition(async () => {
            try {
              const result = await sendMessageAction(conversationId, formData);
              if (result.ok) setDraft("");
              else setError(result.message);
            } catch (error) {
              setError(userMessage(error, "Nie udało się wysłać wiadomości. Spróbuj ponownie."));
            } finally {
              submitting.current = false;
            }
          });
        }}
        className="flex gap-2"
        autoComplete="off"
      >
        <input
          type="text"
          name="text"
          value={draft}
          onChange={event => { setDraft(event.target.value); setError(""); }}
          maxLength={2000}
          aria-invalid={!!reason}
          aria-describedby={reason ? "chat-safety-warning" : undefined}
          placeholder={isClosed ? "Czat zamknięty" : "Napisz wiadomość…"}
          aria-label="Treść wiadomości"
          className="min-w-0 flex-1 rounded-xl border border-gray-300 bg-gray-50 px-4 py-3 text-sm text-gray-900 outline-none transition focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100"
          disabled={isClosed || pending}
          required={!isClosed}
        />
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-violet-700 px-4 py-3 text-sm font-semibold text-white transition hover:bg-violet-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-wait disabled:opacity-50"
          disabled={isClosed || pending || !!reason}
        >
          {pending && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          {!pending && <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="hidden h-5 w-5 lg:block"><path d="m21 3-7 18-3-8-8-3 18-7ZM11 13l10-10"/></svg>}
          {pending ? "Wysyłanie…" : "Wyślij"}
        </button>
      </form>
      {pending && <p role="status" aria-live="polite" className="text-sm text-gray-600">Wysyłamy wiadomość…</p>}
      {reason && <p id="chat-safety-warning" role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{chatSafetyMessage(reason)}</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}
