"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { sendMarketplaceReportNotice } from "@/app/lib/marketplaceReportEmail";
import { readReportTarget, REPORT_DAILY_LIMIT, REPORT_DESCRIPTION_MAX, REPORT_DESCRIPTION_REQUIRED, reportReasons } from "@/app/lib/marketplaceReports";

export type ReportResult = { error?: string; reference?: string; duplicate?: boolean };

export async function submitMarketplaceReport(_previous: ReportResult, formData: FormData): Promise<ReportResult> {
  const reporter = (await getSession())?.user;
  const reporterId = reporter?.id;
  if (!reporterId) return { error: "Zaloguj się, aby wysłać zgłoszenie." };

  const target = readReportTarget(formData.get("type"), formData.get("id"));
  const reason = formData.get("reason");
  const description = String(formData.get("description") ?? "").trim();
  if (!target || typeof reason !== "string" || !Object.hasOwn(reportReasons[target.type], reason)) {
    return { error: "Wybierz prawidłowy powód zgłoszenia." };
  }
  if (typeof formData.get("description") !== "string" || !description) return { error: REPORT_DESCRIPTION_REQUIRED };
  if (description.length > REPORT_DESCRIPTION_MAX) {
    return { error: "Dodaj opis zgłoszenia (maksymalnie 1500 znaków)." };
  }

  const bookingValue = target.type === "USER" ? formData.get("bookingNumber") : null;
  const bookingText = typeof bookingValue === "string" ? bookingValue.trim() : "";
  const bookingNumber = bookingText ? Number(bookingText) : null;
  if ((bookingValue !== null && typeof bookingValue !== "string") ||
      (bookingNumber !== null && (!/^\d{1,10}$/.test(bookingText) || bookingNumber < 1 || bookingNumber > 2147483647))) {
    return { error: "Podaj prawidłowy numer rezerwacji lub zostaw to pole puste." };
  }

  const result = await prisma.$transaction(async tx => {
    const reporters = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ${reporterId} FOR UPDATE`;
    if (!reporters.length) return { error: "Zaloguj się ponownie, aby wysłać zgłoszenie." };
    const reported = target.type === "USER"
      ? await tx.user.findUnique({ where: { id: target.id }, select: { id: true } })
      : await tx.listing.findUnique({ where: { id: target.id, isDraft: false }, select: { id: true, userId: true } });
    if (!reported) return { error: "Zgłaszany profil lub ogłoszenie jest niedostępne." };
    if (("userId" in reported ? reported.userId : reported.id) === reporterId) return { error: "Nie możesz zgłosić własnego profilu ani ogłoszenia." };

    const scope = { reporterId, targetType: target.type, targetId: target.id };
    const existing = await tx.marketplaceReport.findFirst({
      where: { ...scope, reviewedAt: null },
      select: { id: true },
    });
    if (existing) return { reference: existing.id, duplicate: true };

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    if (await tx.marketplaceReport.count({ where: { reporterId, createdAt: { gte: since } } }) >= REPORT_DAILY_LIMIT) {
      return { error: "Osiągnięto limit zgłoszeń. Spróbuj ponownie później." };
    }
    const report = await tx.marketplaceReport.create({
      data: { ...scope, reason, description, bookingNumber },
      select: { id: true, createdAt: true },
    });
    return { reference: report.id, createdAt: report.createdAt };
  });

  if (result.reference && result.createdAt) {
    try {
      await sendMarketplaceReportNotice({
        id: result.reference, createdAt: result.createdAt, reporterId, reporterName: reporter?.name,
        targetType: target.type, targetId: target.id, reason, description, bookingNumber,
      });
      await prisma.marketplaceReport.update({
        where: { id: result.reference }, data: { noticeSentAt: new Date() },
      });
    } catch {
      console.error("Could not confirm marketplace report email delivery");
    }
  }
  if (result.reference) revalidatePath("/admin/reports");
  return { reference: result.reference, duplicate: result.duplicate, error: result.error };
}