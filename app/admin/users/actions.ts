"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/app/lib/prisma";
import { moderationReason } from "@/app/lib/marketplaceModeration";
import { requireAdmin } from "../_lib/requireAdmin";

export async function moderateMarketplaceAccount(formData: FormData) {
  const adminId = (await requireAdmin()).user?.id;
  const id = String(formData.get("userId") ?? "");
  const operation = formData.get("operation");
  if (!adminId || !id || (operation !== "suspend" && operation !== "restore")) throw new Error("Nieprawidłowa operacja moderacji.");

  const suspend = operation === "suspend";
  await prisma.user.updateMany({
    where: { id, role: "USER", marketplaceSuspendedAt: suspend ? null : { not: null } },
    data: {
      marketplaceSuspendedAt: suspend ? new Date() : null,
      marketplaceSuspendedById: suspend ? adminId : null,
      marketplaceSuspensionReason: suspend ? moderationReason(formData) : null,
    },
  });
  revalidatePath("/admin/users");
  revalidatePath("/listing");
}
