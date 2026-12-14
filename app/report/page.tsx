import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { readReportTarget, reportHref } from "@/app/lib/marketplaceReports";
import { prisma } from "@/app/lib/prisma";
import ReportForm from "./ReportForm";

export default async function ReportPage({ searchParams }: { searchParams: Promise<{ type?: string; id?: string }> }) {
  const params = await searchParams;
  const target = readReportTarget(params.type, params.id);
  if (!target) notFound();
  const reporterId = (await getSession())?.user?.id;
  if (!reporterId) redirect("/login?callbackUrl=" + encodeURIComponent(reportHref(target.type, target.id)));

  const reported = target.type === "USER"
    ? await prisma.user.findUnique({ where: { id: target.id }, select: { id: true, name: true } })
    : await prisma.listing.findUnique({ where: { id: target.id, isDraft: false }, select: { id: true, userId: true, title: true } });
  if (!reported || ("userId" in reported ? reported.userId : reported.id) === reporterId) notFound();
  const back = target.type === "USER" ? "/users/" : "/listing/";

  return <main className="mx-auto max-w-xl space-y-5 px-4 py-8">
    <Link href={back + encodeURIComponent(target.id)} className="text-sm text-violet-700 underline">← Wróć</Link>
    <h1 className="text-2xl font-bold">{target.type === "USER" ? "Zgłoś użytkownika" : "Zgłoś ogłoszenie"}</h1>
    <p className="text-slate-700">{"title" in reported ? reported.title : reported.name ?? "Użytkownik"}</p>
    <ReportForm type={target.type} id={target.id} />
  </main>;
}