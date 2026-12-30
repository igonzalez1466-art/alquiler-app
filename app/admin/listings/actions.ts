"use server";

import { withAdminWrite } from "../_lib/requireAdmin";
import { revalidatePath } from "next/cache";
import { PRIVATE_LISTER_DECLARATION_REQUIRED } from "@/app/lib/privateListerDeclaration";
import { moderationReason } from "@/app/lib/marketplaceModeration";

export async function moderateListing(formData: FormData) {
  const id = String(formData.get("listingId") ?? "");
  const operation = formData.get("operation");
  if (!id || (operation !== "block" && operation !== "unblock")) throw new Error("Nieprawidłowa operacja moderacji.");

  const block = operation === "block";
  await withAdminWrite((tx, adminId) => tx.listing.updateMany({
    where: { id, moderationBlockedAt: block ? null : { not: null } },
    data: {
      available: false,
      moderationBlockedAt: block ? new Date() : null,
      moderationBlockedById: block ? adminId : null,
      moderationBlockReason: block ? moderationReason(formData) : null,
    },
  }));
  revalidatePath("/admin/listings");
  revalidatePath("/listing");
  revalidatePath(`/listing/${encodeURIComponent(id)}`);
}

export async function adminToggleListingAvailable(formData: FormData) {
  const listingId = String(formData.get("listingId") || "");
  const next = String(formData.get("next") || ""); // "true" | "false"
  if (!listingId) return;
  if (next !== "false") throw new Error(PRIVATE_LISTER_DECLARATION_REQUIRED);

  await withAdminWrite((tx) => tx.listing.update({
    where: { id: listingId },
    data: { available: false },
  }));

  revalidatePath("/admin/listings");
  revalidatePath("/listing");
  revalidatePath(`/listing/${listingId}`);
}
