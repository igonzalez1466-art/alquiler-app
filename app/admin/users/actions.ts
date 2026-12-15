"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/app/lib/prisma";
import { moderationReason } from "@/app/lib/marketplaceModeration";
import { sendMarketplaceSuspensionNotice } from "@/app/lib/marketplaceSuspensionEmail";
import { requireAdmin } from "../_lib/requireAdmin";

export async function moderateMarketplaceAccount(formData: FormData) {
  const adminId = (await requireAdmin()).user?.id;
  const id = String(formData.get("userId") ?? "");
  const operation = formData.get("operation");
  if (!adminId || !id || (operation !== "suspend" && operation !== "restore")) throw new Error("Nieprawidłowa operacja moderacji.");

  const suspend = operation === "suspend";
  const submittedReason = formData.get("userReason");
  const userReason = typeof submittedReason === "string" ? submittedReason.trim() : "";
  if (suspend && (!userReason || userReason.length > 1000)) {
    throw new Error("Podaj powód przekazywany użytkownikowi (maksymalnie 1000 znaków).");
  }
  const changed = await prisma.user.updateManyAndReturn({
    where: { id, role: "USER", marketplaceSuspendedAt: suspend ? null : { not: null } },
    data: {
      marketplaceSuspendedAt: suspend ? new Date() : null,
      marketplaceSuspendedById: suspend ? adminId : null,
      marketplaceSuspensionReason: suspend ? moderationReason(formData) : null,
      marketplaceSuspensionUserReason: suspend ? userReason : null,
    },
    select: { email: true },
  });
  const recipient = changed[0]?.email;
  if (suspend && recipient) {
    try {
      await sendMarketplaceSuspensionNotice(recipient, userReason);
    } catch {
      console.error("Could not send marketplace suspension notice");
    }
  }
  revalidatePath("/admin/users");
  revalidatePath("/account");
  revalidatePath("/listing");
}