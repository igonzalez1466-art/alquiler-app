import type { Prisma } from "@prisma/client";
import { Role } from "@prisma/client";
import { redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";

async function adminSession() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login?callbackUrl=/admin");
  if (session.user.role !== Role.ADMIN) redirect("/");
  return { session, id: session.user.id };
}

export async function requireAdmin() {
  const { session, id } = await adminSession();
  const owner = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  if (owner?.role !== Role.ADMIN) redirect("/");
  return session;
}

// Hold a shared lock until the moderation write finishes. A concurrent role
// change either commits before this check or waits for the write to finish.
export async function withAdminWrite<T>(
  write: (tx: Prisma.TransactionClient, adminId: string) => Promise<T>,
) {
  const { id } = await adminSession();
  return prisma.$transaction(async tx => {
    const [owner] = await tx.$queryRaw<{ role: Role }[]>`
      SELECT role FROM "User" WHERE id = ${id} FOR SHARE
    `;
    if (owner?.role !== Role.ADMIN) redirect("/");
    return write(tx, id);
  });
}
