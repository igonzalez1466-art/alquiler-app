"use server";
import { userMessage } from "@/app/lib/userMessage";

import { getSession } from "@/app/lib/auth";
import { prisma } from "@/app/lib/prisma";
import { checkPhoneCode, isCanonicalPhone, maskPhone, normalizePhone, sendPhoneCode, verifiedPhone } from "@/app/lib/phoneVerification";
import { revalidatePath } from "next/cache";
import { canStartVerification, verificationPilotDeniedMessage } from "@/app/lib/verificationPilot";

const RESEND_WAIT_MS = 30_000;
const PHONE_IN_USE = "Ten numer telefonu jest już przypisany do innego konta.";
const CODE_EXPIRED = "Kod wygasł. Wyślij nowy kod.";

export async function startPhoneVerification(rawPhone: string) {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false as const, message: "Zaloguj się ponownie." };
  if (!canStartVerification(session.user.id)) return { ok: false as const, message: verificationPilotDeniedMessage };
  let phone: string;
  try { phone = normalizePhone(rawPhone); }
  catch (error) { return { ok: false as const, message: userMessage(error, "Nieprawidłowy numer.") }; }
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { phone: true, phoneVerifiedAt: true, phoneVerificationSentAt: true } });
  if (!user) return { ok: false as const, message: "Nie znaleziono konta." };
  if (verifiedPhone(user) === phone) return { ok: true as const, alreadyVerified: true as const, maskedPhone: maskPhone(phone) };
  if (user.phoneVerificationSentAt && Date.now() - user.phoneVerificationSentAt.getTime() < RESEND_WAIT_MS) {
    return { ok: false as const, message: "Poczekaj 30 sekund przed wysłaniem kolejnego kodu." };
  }
  const assigned = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (assigned && assigned.id !== session.user.id) return { ok: false as const, message: PHONE_IN_USE };
  try { await sendPhoneCode(phone); }
  catch (error) { return { ok: false as const, message: userMessage(error, "Nie udało się wysłać kodu.") }; }
  await prisma.user.update({ where: { id: session.user.id }, data: { phoneVerificationTarget: phone, phoneVerificationSentAt: new Date() } });
  return { ok: true as const, alreadyVerified: false as const, maskedPhone: maskPhone(phone) };
}

export async function confirmPhoneVerification(code: string) {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false as const, message: "Zaloguj się ponownie." };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { phoneVerificationTarget: true, phoneVerificationSentAt: true } });
  if (!user?.phoneVerificationTarget || !user.phoneVerificationSentAt || Date.now() - user.phoneVerificationSentAt.getTime() > 10 * 60_000) {
    return { ok: false as const, message: CODE_EXPIRED };
  }
  const { phoneVerificationTarget: phone, phoneVerificationSentAt: sentAt } = user;
  if (!isCanonicalPhone(phone)) return { ok: false as const, message: CODE_EXPIRED };
  let approved = false;
  try { approved = await checkPhoneCode(phone, code.trim()); }
  catch (error) { return { ok: false as const, message: userMessage(error, "Nie udało się sprawdzić kodu.") }; }
  if (!approved) return { ok: false as const, message: "Kod jest nieprawidłowy lub wygasł." };
  try {
    const updated = await prisma.user.updateMany({ where: {
      id: session.user.id, phoneVerificationTarget: phone, phoneVerificationSentAt: sentAt,
    }, data: {
      phone, phoneVerifiedAt: new Date(), phoneVerificationTarget: null, phoneVerificationSentAt: null,
    } });
    if (!updated.count) return { ok: false as const, message: CODE_EXPIRED };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
      return { ok: false as const, message: PHONE_IN_USE };
    }
    return { ok: false as const, message: "Nie udało się zapisać zweryfikowanego numeru. Spróbuj ponownie." };
  }
  revalidatePath("/account");
  revalidatePath("/bookings/[id]", "page");
  revalidatePath("/listing/[id]", "page");
  return { ok: true as const };
}
