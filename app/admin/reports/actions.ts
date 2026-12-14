"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "../_lib/requireAdmin";
import { prisma } from "@/app/lib/prisma";
import { reviewOutcomes } from "@/app/lib/marketplaceReports";

export async function reviewMarketplaceReport(formData: FormData) {
  const reviewerId = (await requireAdmin()).user?.id;
  const id = formData.get("id");
  const outcome = formData.get("outcome");
  if (!reviewerId || typeof id !== "string" || !id || typeof outcome !== "string" || !Object.hasOwn(reviewOutcomes, outcome)) {
    throw new Error("Nieprawidłowa decyzja w sprawie zgłoszenia.");
  }
  await prisma.marketplaceReport.updateMany({
    where: { id, reviewedAt: null },
    data: { reviewerId, reviewedAt: new Date(), outcome },
  });
  revalidatePath("/admin/reports");
}