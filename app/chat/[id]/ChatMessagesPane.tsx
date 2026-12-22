"use client";

import { useEffect, useRef } from "react";

export default function ChatMessagesPane({ lastMessageId, children }: { lastMessageId?: string; children: React.ReactNode }) {
  const pane = useRef<HTMLDivElement>(null);
  const followsLatest = useRef(true);
  useEffect(() => {
    const element = pane.current;
    if (element && followsLatest.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [lastMessageId]);
  return <div ref={pane} onScroll={event => {
    const element = event.currentTarget;
    followsLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  }} className="mobile-chat-messages min-h-0 flex-1 overflow-y-auto overscroll-contain bg-slate-50 p-3 lg:p-5"><div className="flex min-h-full flex-col justify-end gap-2 lg:gap-3">{children}</div></div>;
}
