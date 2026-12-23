"use server";

import { isSzukamEnabled } from "@/app/lib/szukamEnvironment";

import { getServerSession } from "next-auth/next";
import { redirect, notFound } from "next/navigation";
import { authConfig } from "@/auth.config";
import { assertMarketplaceAccountsActive } from "@/app/lib/marketplaceModeration";
import { assertBookingAccountsAvailable } from "@/app/lib/bookingRestrictions";
import { blockingBookingDates } from "@/app/lib/approvalExpiry";
import { shippingOverlapWhere } from "@/app/lib/bookingShippingBuffer";
import { prisma } from "@/app/lib/prisma";
import { warsawCalendarDate } from "@/app/lib/rentalCalendarDate";
import { isListingCategory } from "@/app/lib/listingCategories";
import { matchesSzukamCategory, isSzukamListing, szukamDate, szukamListingSelect, szukamRentCents, szukamReturnUrl } from "@/app/lib/szukam";
import { readPolandPlace, validDistrict } from "@/app/lib/polandLocation";
import { publicTextViolation } from "@/app/lib/chatSafety";
import { readRequestAttributes, matchesRequestAttributes } from "@/app/lib/szukamAttributes";
import { sendSzukamOfferNotice } from "@/app/lib/szukamOfferEmail";

async function participant() {
  if (!isSzukamEnabled()) notFound();
  const session = await getServerSession(authConfig);
  if (!session?.user?.id) redirect("/login?callbackUrl=%2Fszukam");
  await assertBookingAccountsAvailable(session.user.id);
  return session.user.id;
}

export async function publishSzukamRequest(form: FormData) {
  const renterId = await participant();
  const title = String(form.get("title") ?? "").trim();
  const category = form.get("category");
  const place=readPolandPlace(form.get("city"),form.get("lat"),form.get("lng"));
  const district = validDistrict(form.get("district") ?? "");
  const start = String(form.get("startDate") ?? "");
  const startDate = szukamDate(start);
  const endDate = szukamDate(String(form.get("endDate") ?? ""));
  if (!title || title.length > 120 || !isListingCategory(category) || !place || district === null || !startDate || !endDate ||
      start < warsawCalendarDate(new Date()) || endDate < startDate) {
    redirect("/szukam?error=request");
  }
  const attributes = readRequestAttributes(category, form);
  if (!attributes) redirect("/szukam?error=request");
  if (publicTextViolation({...attributes,title,description:district})) redirect("/szukam?error=contact");
  await prisma.$transaction(async tx => {
    await assertMarketplaceAccountsActive(tx, renterId);
    await tx.szukamRequest.create({data: {renterId, title, category, district, ...place, startDate, endDate, ...attributes}});
  });
  redirect("/szukam?view=mine&city="+encodeURIComponent(place.city)+"&lat="+place.lat+"&lng="+place.lng);
}

export async function submitSzukamOffer(form: FormData) {
  const ownerId = await participant();
  if (form.get("personalPickup") !== "yes") redirect("/szukam?error=pickup");
  const requestId = String(form.get("requestId") ?? "");
  const listingId = String(form.get("listingId") ?? "");
  const pickupFrom = String(form.get("pickupFrom") ?? "");
  const pickupTo = String(form.get("pickupTo") ?? "");
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(pickupFrom) || !time.test(pickupTo) || pickupTo <= pickupFrom) redirect("/szukam?error=offer");

  const notice = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Listing" WHERE id = ${listingId} FOR UPDATE`;
    const listing = await tx.listing.findUnique({where: {id: listingId}, select: {title: true, ...szukamListingSelect}});
    const request = await tx.szukamRequest.findUnique({where: {id: requestId}, include: {renter: {select: {email: true}}}});
    if (!listing || listing.userId !== ownerId || !request || !isSzukamListing(listing,request) ||
        request.renterId === ownerId || !matchesSzukamCategory(request.category, listing.category) || !matchesRequestAttributes(request, listing) ||
        request.startDate.toISOString().slice(0, 10) < warsawCalendarDate(new Date())) {
      redirect("/szukam?error=offer");
    }
    await assertMarketplaceAccountsActive(tx, ownerId, request.renterId);
    const previous = await tx.szukamOffer.findUnique({
      where: {requestId_listingId: {requestId, listingId}}, select: {id: true},
    });
    if (previous) return null;
    const rentAmountCents = szukamRentCents(listing.pricePerDay, listing.minimumRentalDays, request.startDate, request.endDate);
    if (rentAmountCents === null || await tx.booking.findFirst({
      where: {listingId, ...blockingBookingDates(), ...shippingOverlapWhere(request.startDate, request.endDate, "PERSONAL")},
      select: {id: true},
    })) redirect("/szukam?error=offer");

    const offer = await tx.szukamOffer.create({
      data: {requestId, listingId, pickupFrom, pickupTo, rentAmountCents}, select: {id: true},
    });
    return request.renter.email ? {
      to: request.renter.email, listingId, offerId: offer.id, title: listing.title, requestTitle: request.title,
      startDate: request.startDate, endDate: request.endDate, rentAmountCents,
      city: request.city, district: request.district, pickupFrom, pickupTo,
    } : null;
  });
  if (notice) {
    try { await sendSzukamOfferNotice(notice); }
    catch { console.error("[SZUKAM] Offer email failed"); }
  }
  redirect(szukamReturnUrl(requestId));
}
