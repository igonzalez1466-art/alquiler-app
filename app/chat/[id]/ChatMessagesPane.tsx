"use client";

import { useEffect, useRef } from "react";

export default function ChatMessagesPane({ lastMessageId, children }: { lastMessageId?: string; children: React.ReactNode }) {
  const pane = useRef<HTMLDivElement>(null);
  const followsLatest = useRef(true);
  useEffect(() => {
    const element = pane.current;
    if (element && followsLatest.current && window.matchMedia("(max-width: 1023px)").matches) {
      element.scrollTop = element.scrollHeight;
    }
  }, [lastMessageId]);
  return <div ref={pane} onScroll={event => {
    const element = event.currentTarget;
    followsLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  }} className="mobile-chat-messages min-h-72 space-y-2 rounded-2xl lg:space-y-4 border border-gray-200 bg-gray-50/70 p-3 sm:p-5">{children}</div>;
}
