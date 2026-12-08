"use server";

import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "../_lib/requireAdmin";
import { revalidatePath } from "next/cache";
import { PRIVATE_LISTER_DECLARATION_REQUIRED } from "@/app/lib/privateListerDeclaration";
import { moderationReason } from "@/app/lib/marketplaceModeration";

export async function moderateListing(formData: FormData) {
  const adminId = (await requireAdmin()).user?.id;
  const id = String(formData.get("listingId") ?? "");
  const operation = formData.get("operation");
  if (!adminId || !id || (operation !== "block" && operation !== "unblock")) throw new Error("Nieprawidłowa operacja moderacji.");

  const block = operation === "block";
  await prisma.listing.updateMany({
    where: { id, moderationBlockedAt: block ? null : { not: null } },
    data: {
      available: false,
      moderationBlockedAt: block ? new Date() : null,
      moderationBlockedById: block ? adminId : null,
      moderationBlockReason: block ? moderationReason(formData) : null,
    },
  });
  revalidatePath("/admin/listings");
  revalidatePath("/listing");
  revalidatePath(`/listing/${encodeURIComponent(id)}`);
}

export async function adminToggleListingAvailable(formData: FormData) {
  await requireAdmin();

  const listingId = String(formData.get("listingId") || "");
  const next = String(formData.get("next") || ""); // "true" | "false"
  if (!listingId) return;
  if (next !== "false") throw new Error(PRIVATE_LISTER_DECLARATION_REQUIRED);

  await prisma.listing.update({
    where: { id: listingId },
    data: { available: false },
  });

  revalidatePath("/admin/listings");
  revalidatePath("/listing");
  revalidatePath(`/listing/${listingId}`);
}
