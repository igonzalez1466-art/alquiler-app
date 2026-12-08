export const verificationPilotDeniedMessage = "Weryfikacja jest obecnie dostępna tylko dla uczestników pilotażu.";

export function canStartVerification(userId: string) {
  const production = process.env.VERCEL_ENV === "production" ||
    [process.env.APP_URL, process.env.NEXTAUTH_URL].some(url => /^https?:\/\/mojaszafa\.com(?:\/|$)/i.test(url ?? ""));
  if (!production) return true;

  const allowedIds = (process.env.PROD_VERIFICATION_PILOT_USER_IDS ?? "").split(",");
  return allowedIds.some(id => id.trim() !== "" && id.trim() === userId);
}
