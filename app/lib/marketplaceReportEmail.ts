import { authEmailOrigin } from "@/app/lib/authEmailLinks";
import { sendMail } from "@/app/lib/mailer";
import { reportReasonLabel, type ReportTarget } from "@/app/lib/marketplaceReports";

type ReportNotice = {
  id: string;
  targetType: ReportTarget;
  targetId: string;
  reason: string;
  description: string;
  createdAt: Date;
  reporterId: string;
  reporterName?: string | null;
  bookingNumber: number | null;
};

const dateFormat = new Intl.DateTimeFormat("pl-PL", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Warsaw" });
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export async function sendMarketplaceReportNotice(report: ReportNotice) {
  const subject = (report.targetType === "USER" ? "Zgłoszenie użytkownika — ID: " : "Zgłoszenie ogłoszenia — ID: ") + report.targetId;
  const panel = new URL("/admin/reports", authEmailOrigin());
  panel.searchParams.set("report", report.id);
  const excerpt = report.description.replace(/\s+/gu, " ").trim();
  const summary = excerpt.length > 240 ? excerpt.slice(0, 237) + "…" : excerpt;
  const fields: [string, string][] = [
    ["Numer zgłoszenia", report.id],
    ["Powód", reportReasonLabel(report.targetType, report.reason)],
    ["Opis zgłoszenia", summary],
    ["Data zgłoszenia", dateFormat.format(report.createdAt) + " (czas warszawski)"],
    ["Zgłaszający", report.reporterName ? report.reporterName + " (ID: " + report.reporterId + ")" : "ID: " + report.reporterId],
  ];
  if (report.bookingNumber !== null) fields.push(["Numer rezerwacji podany w zgłoszeniu", "#" + report.bookingNumber]);
  await sendMail({
    to: "kontakt@mojaszafa.com",
    subject,
    text: ["Nowe zgłoszenie moderacyjne", ...fields.map(([label, value]) => label + ": " + value), "Otwórz zgłoszenie w panelu: " + panel.href].join("\n\n"),
    html: "<h1>Nowe zgłoszenie moderacyjne</h1><dl>" +
      fields.map(([label, value]) => "<dt><strong>" + escapeHtml(label) + "</strong></dt><dd>" + escapeHtml(value) + "</dd>").join("") +
      '</dl><p><a href="' + escapeHtml(panel.href) + '">Otwórz zgłoszenie w panelu</a></p>',
  });
}