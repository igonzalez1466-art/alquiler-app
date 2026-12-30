"use server";

import { revalidatePath } from "next/cache";
import { withAdminWrite } from "../_lib/requireAdmin";
import { reviewOutcomes } from "@/app/lib/marketplaceReports";

export async function reviewMarketplaceReport(formData: FormData) {
  const id = formData.get("id");
  const outcome = formData.get("outcome");
  if (typeof id !== "string" || !id || typeof outcome !== "string" || !Object.hasOwn(reviewOutcomes, outcome)) {
    throw new Error("Nieprawidłowa decyzja w sprawie zgłoszenia.");
  }
  await withAdminWrite((tx, reviewerId) => tx.marketplaceReport.updateMany({
    where: { id, reviewedAt: null },
    data: { reviewerId, reviewedAt: new Date(), outcome },
  }));
  revalidatePath("/admin/reports");
}