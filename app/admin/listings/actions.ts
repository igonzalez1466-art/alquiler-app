"use server";

import { prisma } from "@/app/lib/prisma";
import { requireAdmin } from "../_lib/requireAdmin";
import { revalidatePath } from "next/cache";
import { PRIVATE_LISTER_DECLARATION_REQUIRED } from "@/app/lib/privateListerDeclaration";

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
