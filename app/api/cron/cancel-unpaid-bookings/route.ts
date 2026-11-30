import { expireUnpaidBooking } from "@/app/lib/paymentExpiry";
import { NextResponse } from "next/server";
import { prisma } from "@/app/lib/prisma";
import { sendMail } from "@/app/lib/mailer";
import { checkPreviewCancellation } from "@/app/lib/stagingCancellationCron";

export const runtime = "nodejs";

function fmt(d: Date | string) {
  const dt = new Date(d);

  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(dt.getDate()).padStart(2, "0")}`;
}

function emailSignature() {
  return `
    <hr style="border:none;border-top:1px solid #eee;margin:18px 0;" />

    <p style="margin:0;font-size:13px;color:#555;">
      Pozdrawiamy,<br/>
      <strong>Zespół MojaSzafa</strong>
    </p>

    <p style="margin-top:6px;font-size:11px;color:#888;">
      Ta wiadomość została wysłana automatycznie —
      prosimy na nią nie odpowiadać.
    </p>
  `;
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => entities[character]);
}

function bookingAutoCancelledHtml(p: {
  recipientName: string;
  role: "renter" | "owner";
  listingTitle: string;
  bookingNumber: number;
  startDate: Date;
  endDate: Date;
  total: number;
  baseUrl: string;
  listingId: string;
}) {
  const start = fmt(p.startDate);
  const end = fmt(p.endDate);

  const moneyPLN = (value: number) =>
    `${new Intl.NumberFormat("pl-PL").format(value)} zł`;

  const explanation = p.role === "owner"
    ? "Rezerwacja Twojego przedmiotu została <strong>automatycznie anulowana</strong>, ponieważ najemca nie opłacił jej w ciągu 12 godzin od zatwierdzenia."
    : "Twoja rezerwacja została <strong>automatycznie anulowana</strong>, ponieważ płatność nie została ukończona w ciągu 12 godzin od zatwierdzenia.";
  const nextStep = p.role === "owner"
    ? "Ta rezerwacja nie blokuje już terminów w kalendarzu ogłoszenia."
    : "Jeśli nadal chcesz wynająć ten przedmiot, możesz złożyć nową rezerwację.";

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;line-height:1.5;">
      <p>Cześć ${escapeHtml(p.recipientName)},</p>

      <p>${explanation}</p>

      <div style="margin:16px 0;padding:16px;border:1px solid #e5e7eb;border-radius:8px;background:#fafafa;">
        <p style="margin:0 0 8px;font-size:16px;font-weight:600;">
          ${escapeHtml(p.listingTitle)}
        </p>

        <p style="margin:4px 0;">
          <strong>Numer rezerwacji:</strong>
          #${p.bookingNumber}
        </p>

        <p style="margin:4px 0;">
          <strong>Daty:</strong> ${start} → ${end}
        </p>

        <p style="margin:4px 0;">
          <strong>Kwota:</strong> ${moneyPLN(p.total)}
        </p>
      </div>

      <p>${nextStep}</p>

      <p>
        <a
          href="${escapeHtml(`${p.baseUrl}/listing/${encodeURIComponent(p.listingId)}`)}"
          style="display:inline-block;margin-top:12px;padding:12px 18px;background:#111827;color:white;text-decoration:none;border-radius:6px;font-weight:600;"
        >
          Zobacz ogłoszenie
        </a>
      </p>

      ${emailSignature()}
    </div>
  `;
}

export async function GET(req: Request) {
  const authHeader = req.headers.get("authorization");

  if (
    !process.env.CRON_SECRET ||
    authHeader !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return new NextResponse("Unauthorized", { status: 401 });
  }

  const target = new URL(req.url).searchParams.get("bookingNumber");

  if (
    target !== null &&
    (
      !/^\d+$/.test(target) ||
      !Number.isSafeInteger(Number(target)) ||
      Number(target) < 1
    )
  ) {
    return NextResponse.json(
      { error: "Invalid bookingNumber" },
      { status: 400 }
    );
  }

  const previewError = checkPreviewCancellation(target);
  if (previewError) return previewError;

  const now = new Date();

  console.log(
    "CRON START cancel-unpaid-bookings",
    now.toISOString()
  );

  const bookings = await prisma.booking.findMany({
    where: {
      ...(target !== null
        ? { bookingNumber: Number(target) }
        : {}),
      status: "AWAITING_PAYMENT",
      paymentStatus: "PENDING",
      paymentDueAt: {
        lte: now,
      },
      paidAt: null,
    },
    take: 50,
    orderBy: {
      paymentDueAt: "asc",
    },
    include: {
      renter: { select: { email: true, name: true } },
      owner: { select: { email: true, name: true } },
      listing: true,
    },
  });

  if (bookings.length === 0) {
    return NextResponse.json({
      ok: true,
      cancelled: 0,
      ranAt: now.toISOString(),
    });
  }

  const cancelledBookings = new Map<string, (typeof bookings)[number]>();

  for (const booking of bookings) {
    try {
      const cancelled = await expireUnpaidBooking(booking.id);

      if (cancelled) {
        cancelledBookings.set(booking.id, booking);
      }
    } catch {
      // Si Stripe falla, conserva la reserva para reintentar.
      console.error(
        "Expiry deferred; payment state must be verified",
        { bookingId: booking.id }
      );
    }
  }

  const baseUrl =
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    "http://localhost:3000";

  for (const booking of cancelledBookings.values()) {
    const start = new Date(booking.startDate);
    start.setHours(0, 0, 0, 0);

    const end = new Date(booking.endDate);
    end.setHours(0, 0, 0, 0);

    const days =
      Math.floor(
        (end.getTime() - start.getTime()) / 86400000
      ) + 1;

    const pricePerDayCents = booking.pricePerDayCents ?? (booking.listing.pricePerDay ?? 0) * 100;
    const deposit = booking.listing.fianza ?? 0;

    const rentCents =
      booking.rentAmountCents ??
      booking.amountCents ??
      pricePerDayCents * days;

    const depositCents =
      booking.depositCents ?? deposit * 100;

    const total = (rentCents + depositCents) / 100;

    const listingTitle = booking.listing.title ?? "Ogłoszenie";
    const recipients = [
      { role: "renter", user: booking.renter },
      { role: "owner", user: booking.owner },
    ] as const;
    const attemptedEmails = new Set<string>();

    for (const { role, user } of recipients) {
      const email = user?.email?.trim();
      const normalizedEmail = email?.toLowerCase();
      if (!email || !normalizedEmail || attemptedEmails.has(normalizedEmail)) continue;
      attemptedEmails.add(normalizedEmail);

      try {
        await sendMail({
          to: email,
          subject: `Rezerwacja anulowana #${booking.bookingNumber}: ${listingTitle}`,
          html: bookingAutoCancelledHtml({
            recipientName: user.name ?? "Użytkowniku",
            role,
            listingTitle,
            bookingNumber: booking.bookingNumber,
            startDate: booking.startDate,
            endDate: booking.endDate,
            total,
            baseUrl,
            listingId: booking.listing.id,
          }),
        });
      } catch (error) {
        console.error("Auto-cancel email error:", { bookingId: booking.id, role, error });
      }
    }
  }

  return NextResponse.json({
    ok: true,
    cancelled: cancelledBookings.size,
    ranAt: now.toISOString(),
  });
}
