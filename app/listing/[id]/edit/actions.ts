"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { DELIVERY_OPTIONS, readListingFields, readListingPhotos } from "../../new/listingValidation";
import { uploadListingPhotos } from "../../new/uploadListingPhotos";

export async function updatePublishedListing(listingId: string, formData: FormData) {
  const ownerId = (await getSession())?.user?.id;
  const path = `/listing/${encodeURIComponent(listingId)}`;
  if (!ownerId) redirect(`/login?callbackUrl=${encodeURIComponent(path + "/edit")}`);
  const where = { id: listingId, userId: ownerId, isDraft: false, moderationBlockedAt: null };
  const listing = await prisma.listing.findFirst({
    where,
    select: { title: true, category:true, metodoEnvio: true, fianza: true, images: { select: { id: true, order: true } } },
  });
  if (!listing) notFound();

  const requestedPolicy = formData.get("newDeliveryPolicy");
  const policy = requestedPolicy === null ? listing.metodoEnvio : DELIVERY_OPTIONS.find(option => option.value === requestedPolicy)?.value;
  if (!policy) return { error: "Wybierz dozwolony sposób przekazania.", field: "metodoEnvio" };
  if ((formData.get("category") ?? "FASHION") !== (listing.category ?? "FASHION")) return {error:"Nie można zmienić kategorii opublikowanego ogłoszenia.",field:"category"};
  const fields = readListingFields(formData, {...listing, metodoEnvio: policy});
  if (fields.error !== undefined) return fields;

  const conflict = { error: "Zdjęcia zostały zmienione. Odśwież ogłoszenie i spróbuj ponownie.", field: "photos" };
  const baseline = new Set(formData.getAll("existingPhoto").map(String));
  const kept = new Set(formData.getAll("keepPhoto").map(String));
  if (baseline.size !== listing.images.length || listing.images.some(photo => !baseline.has(photo.id)) ||
    [...kept].some(id => !baseline.has(id))) return conflict;
  const photos = readListingPhotos(formData, kept.size);
  if (photos.error !== undefined) return photos;

  const uploaded = await uploadListingPhotos(photos.files);
  const saved = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId} FOR UPDATE`;
    const current = await tx.listing.findFirst({
      where,
      select: { pricePerDay: true, images: { select: { id: true, order: true } } },
    });
    if (!current) notFound();
    if (current.images.length !== baseline.size || current.images.some(photo => !baseline.has(photo.id))) return false;

    const { category, itemType, model, specifications, dimensions, description, pricePerDay, minimumRentalDays, marca, city, postalCode, country, lat, lng,
      gender, sport, pregnancy, size, color, garmentType, accessoryType, otherGarmentType,
      otherAccessoryType, otherSport, materials, estado } = fields.values;
    if (pricePerDay !== current.pricePerDay) {
      // Legacy reservations still read the old listing price when their daily rate is missing.
      await tx.booking.updateMany({
        where: { listingId, pricePerDayCents: null },
        data: { pricePerDayCents: current.pricePerDay * 100 },
      });
    }
    const lastOrder = Math.max(-1, ...current.images.filter(photo => kept.has(photo.id)).map(photo => photo.order));
    await tx.listing.update({
      where,
      data: { category, itemType, model, specifications, dimensions, metodoEnvio: fields.values.metodoEnvio, description, pricePerDay, minimumRentalDays, marca, city, postalCode, country, lat, lng,
        gender, sport, pregnancy, size, color, garmentType, accessoryType, otherGarmentType,
        otherAccessoryType, otherSport, materials, estado,
        images: {
          deleteMany: { id: { in: current.images.filter(photo => !kept.has(photo.id)).map(photo => photo.id) } },
          create: uploaded.map((photo, index) => ({ url: photo.url, order: lastOrder + index + 1 })),
        },
      },
    });
    return true;
  });
  if (!saved) return conflict;

  revalidatePath("/listing");
  revalidatePath(path);
  revalidatePath(path + "/edit");
  redirect(path + "?edited=1");
}
