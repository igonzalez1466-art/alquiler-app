import Link from "next/link";
import { requireAdmin } from "../_lib/requireAdmin";
import { prisma } from "@/app/lib/prisma";
import { reportReasonLabel, reviewOutcomes } from "@/app/lib/marketplaceReports";
import { reviewMarketplaceReport } from "./actions";

const PAGE_SIZE = 25;
const formatDate = new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Warsaw" });

export default async function MarketplaceReportsPage({ searchParams }: { searchParams: Promise<{ scope?: string; page?: string; report?: string }> }) {
  await requireAdmin();
  const params = await searchParams;
  const completed = params.scope === "closed";
  const pageNumber = Number(params.page);
  const page = Number.isSafeInteger(pageNumber) && pageNumber > 0 && pageNumber <= 10000 ? pageNumber : 1;
  const reportId = typeof params.report === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(params.report) ? params.report : null;
  const where = reportId ? { id: reportId } : { reviewedAt: completed ? { not: null } : null };
  const reports = await prisma.marketplaceReport.findMany({
    where,
    orderBy: [{ createdAt: completed ? "desc" : "asc" }, { id: "asc" }],
    skip: reportId ? 0 : (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE + 1,
  });
  const href = (nextPage: number) => "/admin/reports?" + new URLSearchParams({ scope: completed ? "closed" : "open", page: String(nextPage) });

  return <section className="space-y-5">
    <h1 className="text-2xl font-bold">Zgłoszenia moderacyjne</h1>
    <nav aria-label="Status zgłoszeń" className="flex gap-3">
      <Link aria-current={!completed ? "page" : undefined} className="ui-btn" href="/admin/reports">Do rozpatrzenia</Link>
      <Link aria-current={completed ? "page" : undefined} className="ui-btn" href="/admin/reports?scope=closed">Rozpatrzone</Link>
    </nav>
    {reports.length === 0 && <p>Brak zgłoszeń na tej stronie.</p>}
    {reports.slice(0, PAGE_SIZE).map(report => {
      const prefix = report.targetType === "USER" ? "/users/" : "/listing/";
      const outcomeLabel = (reviewOutcomes as Record<string, string>)[report.outcome ?? ""];
      return <article key={report.id} className="space-y-2 rounded-lg border bg-white p-4">
        <h2 className="font-semibold">{reportReasonLabel(report.targetType, report.reason)}</h2>
        <p className="break-all text-sm">Zgłoszenie {report.id} · {formatDate.format(report.createdAt)}</p>
        <p className="break-all text-sm">Zgłaszający: <Link className="underline" href={"/users/" + encodeURIComponent(report.reporterId)}>{report.reporterId}</Link></p>
        <p className="break-all text-sm">{report.targetType === "USER" ? "Zgłoszony użytkownik: " : "Zgłoszone ogłoszenie: "}
          <Link className="underline" href={prefix + encodeURIComponent(report.targetId)}>{report.targetId}</Link>
        </p>
        {report.bookingNumber !== null && <p className="text-sm">Numer rezerwacji podany w zgłoszeniu: #{report.bookingNumber}</p>}
        <p className="whitespace-pre-wrap break-words">{report.description}</p>
        <p className="text-sm">{report.noticeSentAt ? "E-mail przekazany do wysyłki." : "Brak potwierdzenia wysłania e-maila."}</p>
        {report.reviewedAt ? (
          <p className="break-all text-sm">Rozpatrzono {formatDate.format(report.reviewedAt)} · {outcomeLabel} · {report.reviewerId}</p>
        ) : (
          <form action={reviewMarketplaceReport} className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={report.id} />
            <label className="text-sm">Wynik weryfikacji
              <select name="outcome" required defaultValue="" className="mt-1 block rounded border p-2">
                <option value="" disabled>Wybierz wynik</option>
                {Object.entries(reviewOutcomes).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select>
            </label>
            <button type="submit" className="ui-btn">Zapisz wynik</button>
          </form>
        )}
      </article>;
    })}
    {(page > 1 || reports.length > PAGE_SIZE) && <nav aria-label="Strony zgłoszeń" className="flex gap-3">
      {page > 1 && <Link className="ui-btn" href={href(page - 1)}>Poprzednia</Link>}
      {reports.length > PAGE_SIZE && page < 10000 && <Link className="ui-btn" href={href(page + 1)}>Następna</Link>}
    </nav>}
  </section>;
}