import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import ListingForm from "../../new/ListingForm";
import { updatePublishedListing } from "./actions";

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const path = `/listing/${encodeURIComponent(id)}`;
  const ownerId = (await getSession())?.user?.id;
  if (!ownerId) redirect(`/login?callbackUrl=${encodeURIComponent(path + "/edit")}`);
  const listing = await prisma.listing.findFirst({
    where: { id, userId: ownerId, isDraft: false, moderationBlockedAt: null },
    include: { images: { orderBy: { order: "asc" }, select: { id: true, url: true } } },
  });
  if (!listing) notFound();

  return <div className="mx-auto max-w-3xl px-4 py-10">
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-bold text-gray-900">Edytuj ogłoszenie</h1>
      <Link href={path} className="ui-btn">Wróć do ogłoszenia</Link>
    </div>
    <ListingForm action={updatePublishedListing.bind(null, id)} initial={listing} />
  </div>;
}
