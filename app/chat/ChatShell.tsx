import type { ReactNode } from "react";
import ChatInbox from "./ChatInbox";
import type { ChatInboxItem } from "./inboxData";

export default function ChatShell({ items, activeId, children }: { items: ChatInboxItem[]; activeId?: string; children?: ReactNode }) {
  return <div className="chat-shell">
    <h1 className="chat-shell-title text-2xl font-bold tracking-tight">Wiadomości</h1>
    <div className={`chat-workspace ${activeId ? "chat-with-thread" : "chat-with-inbox"}`}>
      <ChatInbox items={items} activeId={activeId} />
      {children ?? <div className="chat-empty-thread hidden items-center justify-center bg-slate-50 text-center text-slate-500 lg:flex">
        <div className="space-y-2 p-6"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mx-auto h-12 w-12 text-violet-400"><path d="M21 11a9 9 0 0 1-9 9l-4-1-4 2 1-5a9 9 0 1 1 16-5Z"/><path d="M8 11h.01M12 11h.01M16 11h.01"/></svg><p className="font-semibold text-slate-700">Wybierz rozmowę</p><p className="text-sm">Otwórz czat z listy po lewej stronie.</p></div>
      </div>}
    </div>
  </div>;
}
