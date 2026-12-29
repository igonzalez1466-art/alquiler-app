export const verificationPilotDeniedMessage = "Weryfikacja jest obecnie dostępna tylko dla uczestników pilotażu.";

export const pilotListingMessage = "Publikowanie i aktywowanie ogłoszeń jest dostępne tylko dla uczestników pilotażu.";
export const pilotBookingMessage = "Rezerwacja i płatność wymagają udziału obu osób w pilotażu.";

export function isPilotProduction() {
  return process.env.VERCEL_ENV === "production" ||
    [process.env.APP_URL, process.env.NEXTAUTH_URL].some(url => /^https?:\/\/mojaszafa\.com(?:\/|$)/i.test(url ?? ""));
}

export function pilotAllows(...userIds: string[]) {
  if (!isPilotProduction()) return true;

  const allowedIds = new Set((process.env.PROD_VERIFICATION_PILOT_USER_IDS ?? "").split(",").map(id => id.trim()).filter(Boolean));
  return userIds.length > 0 && userIds.every(id => allowedIds.has(id));
}

export function canStartVerification(userId: string) {
  return pilotAllows(userId);
}
