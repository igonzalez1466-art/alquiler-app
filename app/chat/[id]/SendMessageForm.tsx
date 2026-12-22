"use client";
import { userMessage } from "@/app/lib/userMessage";

import { useRef, useState, useTransition } from "react";
import { sendMessageAction } from "./actions";
import { chatPrepaymentNotice, chatSafetyMessage, chatSafetyNotice, detectChatSafetyReason } from "@/app/lib/chatSafety";

export default function SendMessageForm({ conversationId, isClosed, restrictBeforePayment }: { conversationId: string; isClosed: boolean; restrictBeforePayment: boolean }) {
  const [draft, setDraft] = useState("");
  const submitting = useRef(false);
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const reason = restrictBeforePayment ? detectChatSafetyReason(draft) : null;

  return (
    <div className="mobile-chat-composer space-y-2 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm sm:p-4">
      {!isClosed && (
        <aside className="hidden space-y-1 rounded-xl border border-indigo-100 bg-indigo-50 px-3 py-3 text-xs leading-relaxed text-indigo-950 lg:block">
          <p className="font-semibold">Bezpieczny wynajem</p>
          <p>{chatSafetyNotice}</p>
          {restrictBeforePayment && <p className="font-medium">{chatPrepaymentNotice}</p>}
        </aside>
      )}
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
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-wait disabled:opacity-50"
          disabled={isClosed || pending || !!reason}
        >
          {pending && <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
          {pending ? "Wysyłanie…" : "Wyślij"}
        </button>
      </form>
      {pending && <p role="status" aria-live="polite" className="text-sm text-gray-600">Wysyłamy wiadomość…</p>}
      {reason && <p id="chat-safety-warning" role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{chatSafetyMessage(reason)}</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}
