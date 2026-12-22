"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { markChatAsRead } from "./actions";

export default function ChatReadReceipt({ conversationId, readThrough }: { conversationId: string; readThrough: string | null }) {
  const router = useRouter();
  useEffect(() => {
    let active = true;
    // Mark only the messages rendered on this page, after navigation (never during prefetch).
    if (readThrough) void markChatAsRead(conversationId, readThrough).then(saved => {
      if (active && saved) {
        window.dispatchEvent(new Event("mojaszafa:chat-read"));
        router.refresh();
      }
    }).catch(() => { /* A failed receipt must not hide unread messages. */ });
    return () => { active = false; };
  }, [conversationId, readThrough, router]);
  return null;
}
