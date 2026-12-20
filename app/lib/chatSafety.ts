export const chatSafetyNotice = "Dla Twojego bezpieczeństwa rezerwuj i płać wyłącznie przez MojaSzafa. Transakcje poza platformą nie są objęte procedurą obsługi zgłoszeń.";
export const chatPrepaymentNotice = "Dane kontaktowe możesz przekazać po opłaceniu rezerwacji.";

export type ChatSafetyReason = "CONTACT" | "OFF_PLATFORM";

export function restrictChatBeforePayment(booking: { paymentStatus: string } | null) {
  return !booking || !["PAID", "REFUNDED"].includes(booking.paymentStatus);
}

const email = /[a-z0-9._%+-]+\s*(?:@|\(at\)|\[at\]|\(malpa\)|\[malpa\])\s*[a-z0-9-]+(?:\s*(?:\.|\(dot\)|\[dot\]|\(kropka\)|\[kropka\])\s*[a-z0-9-]+)+/i;
const socialLink = /\b(?:wa\.me|t\.me|m\.me|whatsapp\.com|telegram\.me|telegram\.org|facebook\.com|fb\.com|messenger\.com|instagram\.com|signal\.me|discord\.gg|discord\.com|snapchat\.com)\b/i;
const contactChannel = /\b(?:napisz|pisz|odezwij sie|kontakt|znajdz mnie|dodaj mnie|daj znac|skontaktuj sie)\b.{0,45}\b(?:whats\s*app\w*|telegram\w*|messenger\w*|instagram\w*|facebook\w*|signal\w*|discord\w*|snapchat\w*|sms\w*)\b/i;
const offPlatform = [
  /\b(?:poza|z pominieciem|bez posrednictwa)\s+(?:(?:ta|tej|nasza|naszej)\s+)?(?:mojaszafa|moja\s+szafa|aplikacj\w*|platform\w*|serwis\w*)\b/,
  /\b(?:bez|omin\w*|pomin\w*)\s+(?:prowizj\w*|rezerwacj\w*|platnosc\w*|posrednictw\w*)\b/,
  /\b(?:zaplac\w*|platnosc\w*|rozlicz\w*|plac\w*)\b.{0,35}\b(?:gotowk\w*|do reki|bezposrednio|przelewem na konto|blikiem na telefon|blik na telefon)\b/,
  /\b(?:gotowk\w* (?:przy|za) odbior\w*|przelew\w* na (?:moje|twoje) konto|blik\w* na telefon)\b/,
  /\b(?:wynajm\w*|wypozycz\w*|zarezerw\w*|dogadaj\w*|umow\w*)\b.{0,40}\b(?:prywatnie|na boku|bezposrednio)\b/,
];

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\u0142/g, "l")
    .normalize("NFD").replace(/\p{M}/gu, "").replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ");
}

export function detectChatSafetyReason(text: string): ChatSafetyReason | null {
  const normalized = normalize(text);
  // Exclude calendar dates and explicitly labelled reservation numbers from phone detection.
  const numbers = normalized.replace(/\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b|\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b/g, " ")
    .replace(/(?:rezerwacj\w*\s*)?#\s*\d+/g, " ");
  const phone = /(?<![\p{L}\p{N}])(?:\+?\d[\s().-]*){8,14}\d(?![\p{L}\p{N}])/u;
  if (email.test(normalized) || phone.test(numbers) || socialLink.test(normalized) || contactChannel.test(normalized)) return "CONTACT";
  return offPlatform.some(pattern => pattern.test(normalized)) ? "OFF_PLATFORM" : null;
}

export function chatSafetyMessage(reason: ChatSafetyReason) {
  return reason === "CONTACT"
    ? "Przed opłaceniem rezerwacji nie możesz przesyłać danych kontaktowych ani zapraszać do innych komunikatorów. Usuń te dane z wiadomości."
    : "Rezerwacja i płatność powinny odbywać się przez MojaSzafa. Zmień treść wiadomości i skorzystaj z rezerwacji w serwisie.";
}
