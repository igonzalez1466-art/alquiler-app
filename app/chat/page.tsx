import { getServerSession } from "next-auth/next";
import { authConfig } from "@/auth.config";
import ChatShell from "./ChatShell";
import { getChatInbox } from "./inboxData";

export default async function ChatInboxPage() {
  const session = await getServerSession(authConfig);
  const userId = session?.user?.id;
  if (!userId) return <p className="p-6">Musisz się zalogować, aby zobaczyć czaty.</p>;
  return <ChatShell items={await getChatInbox(userId)} />;
}
