export const chatSafetyNotice = "Dla Twojego bezpieczeństwa rezerwuj i płać wyłącznie przez MojaSzafa. Transakcje poza platformą nie są objęte procedurą obsługi zgłoszeń.";
export const chatPrepaymentNotice = "Dane kontaktowe możesz przekazać po opłaceniu rezerwacji.";

export type ChatSafetyReason = "CONTACT" | "OFF_PLATFORM";

export function restrictChatBeforePayment(booking: { paymentStatus: string } | null) {
  return !booking || !["PAID", "REFUNDED"].includes(booking.paymentStatus);
}

const email = /[a-z0-9._%+-]+\s*@\s*[a-z0-9-]+(?:\s*\.\s*[a-z0-9-]+)+/i;
const emailWords = /\s*(?:\(\s*(?:at|malpa)\s*\)|\[\s*(?:at|malpa)\s*\]|\s+(?:at|malpa)\s+)\s*/gi;
const dotWords = /\s*(?:\(\s*(?:dot|kropka)\s*\)|\[\s*(?:dot|kropka)\s*\]|\s+(?:dot|kropka)\s+)\s*/gi;
// Require an explicit @ and a domain-shaped suffix while tolerating spaces inside an address.
const spacedEmail = /[a-z0-9._%+-](?:\s*[a-z0-9._%+-]){0,63}\s*@\s*(?:[a-z0-9-]\s*){1,63}\.\s*(?:[a-z]\s*){2,24}\b/i;
const reversedEmail = /(?:[a-z0-9._%+-]\s*){2,64}\.\s*(?:[a-z]\s*){2,12}@/i;
// A nine-digit phone broken into three groups with short filler words between them.
const disguisedPhone = /(?<![\p{L}\p{N}])\d{3}\s+(?:[a-z]{1,16}\s+){0,2}\d{3}\s+(?:[a-z]{1,16}\s+){0,2}\d{3}(?![\p{L}\p{N}])/u;
const socialLink = /\b(?:wa\.me|t\.me|m\.me|whatsapp\.com|telegram\.me|telegram\.org|facebook\.com|fb\.com|messenger\.com|instagram\.com|signal\.me|discord\.gg|discord\.com|snapchat\.com)\b/i;
const contactChannel = /\b(?:napisz|pisz|odezwij sie|kontakt|znajdz mnie|dodaj mnie|daj znac|skontaktuj sie)\b.{0,45}\b(?:whats\s*app\w*|telegram\w*|messenger\w*|instagram\w*|facebook\w*|signal\w*|discord\w*|snapchat\w*|sms\w*|viber\w*|wechat\w*|email\w*|e-mail\w*|mail\w*)\b/i;
const contactHandle = /\b(?:whats\s*app|telegram|instagram|messenger|signal|snapchat|discord)\s*(?:[:@]|nick\s*:|login\s*:)\s*[\w.]{2,}|\b(?:napisz|pisz|odezwij sie|kontakt)\b.{0,30}\b(?:na priv|na dm|przez sms|przez mail)\b/i;
const offPlatform = [
  /\b(?:poza|z pominieciem|bez posrednictwa)\s+(?:(?:ta|tej|nasza|naszej)\s+)?(?:mojaszafa|moja\s+szafa|aplikacj\w*|platform\w*|serwis\w*)\b/,
  /\b(?:bez|omin\w*|pomin\w*)\s+(?:prowizj\w*|rezerwacj\w*|platnosc\w*|posrednictw\w*)\b/,
  /\b(?:zaplac\w*|platnosc\w*|rozlicz\w*|plac\w*)\b.{0,35}\b(?:gotowk\w*|do reki|bezposrednio|przelewem na konto|blikiem na telefon|blik na telefon)\b/,
  /\b(?:gotowk\w* (?:przy|za) odbior\w*|przelew\w* na (?:moje|twoje) konto|blik\w* na telefon)\b/,
  /\b(?:zaplac\w*|plac\w*|rozlicz\w*|platnosc\w*)\b.{0,30}\b(?:mi|mnie|tobie|ci|nam)\b.{0,30}\b(?:przy odbior\w*|na miejscu|osobiscie)\b/,
  /\b(?:gotowk\w*|przelew\w*|blik\w*)\b.{0,25}\b(?:bez aplikacji|bez platformy|na miejscu|przy odbior\w*)\b/,
  /\b(?:dogadaj\w*|dogadam\w*|umow\w*|zalatw\w*)\b.{0,35}\b(?:na priv|poza serwisem|bez aplikacji)\b/,
  /\b(?:pay (?:me|you) (?:in cash|on pickup|directly)|rent (?:it )?privately|outside (?:the )?(?:app|platform)|paga(?:me)? en efectivo|fuera de (?:la )?(?:app|plataforma))\b/,
  /\b(?:wynajm\w*|wypozycz\w*|zarezerw\w*|dogadaj\w*|umow\w*)\b.{0,40}\b(?:prywatnie|na boku|bezposrednio)\b/,
];

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\u0142/g, "l")
    .normalize("NFD").replace(/\p{M}/gu, "").replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ");
}

export function detectChatSafetyReason(text: string): ChatSafetyReason | null {
  const normalized = normalize(text);
  // Exclude calendar dates and explicitly labelled reservation numbers from phone detection.
  const numbers = normalized.replace(/\b\d{4}[-./]\d{1,2}[-./]\d{1,2}\b|\b\d{1,2}[-./]\d{1,2}[-./]\d{4}\b/g, " ")
    .replace(/(?:rezerwacj\w*\s*)?#\s*\d{1,7}\b/g, " ");
  const phone = /(?<![\p{L}\p{N}])(?:\+?\d[\s().,;:/_–—-]*){8,14}\d(?![\p{L}\p{N}])/u;
  const canonicalEmail = normalized.replace(emailWords, "@").replace(dotWords, ".");
  if (email.test(canonicalEmail) || spacedEmail.test(canonicalEmail) || reversedEmail.test(canonicalEmail) || phone.test(numbers) || disguisedPhone.test(numbers) || socialLink.test(normalized) || contactChannel.test(normalized) || contactHandle.test(normalized)) return "CONTACT";
  return offPlatform.some(pattern => pattern.test(normalized)) ? "OFF_PLATFORM" : null;
}

export function detectSplitChatSafetyReason(recentTexts: string[], text: string): ChatSafetyReason | null {
  // Only test short, individually permitted fragments from the same sender.
  const fragments = recentTexts.filter(part => !detectChatSafetyReason(part));
  for (let count = 1; count <= fragments.length; count++) {
    const combined = [...fragments.slice(-count), text].join(" ");
    const reason = detectChatSafetyReason(combined);
    if (reason) return reason;
  }
  return null;
}

export function chatSafetyMessage(reason: ChatSafetyReason) {
  return reason === "CONTACT"
    ? "Przed opłaceniem rezerwacji nie możesz przesyłać danych kontaktowych ani zapraszać do innych komunikatorów. Usuń te dane z wiadomości."
    : "Rezerwacja i płatność powinny odbywać się przez MojaSzafa. Zmień treść wiadomości i skorzystaj z rezerwacji w serwisie.";
}

export const PUBLIC_TEXT_CONTACT_REQUIRED = "Usuń dane kontaktowe lub propozycje wynajmu i płatności poza MojaSzafa.";

export const publicTextFields = {
  title: true, description: true, marca: true, model: true, specifications: true,
  dimensions: true, city: true, size: true, otherGarmentType: true, otherAccessoryType: true, otherSport: true,
} as const;

export function publicTextViolation(data: Partial<Record<keyof typeof publicTextFields, unknown>>) {
  for (const field of Object.keys(publicTextFields) as (keyof typeof publicTextFields)[]) {
    const value = data[field];
    if (typeof value !== "string") continue;
    if (detectChatSafetyReason(value)) return {
      field,
      error: PUBLIC_TEXT_CONTACT_REQUIRED,
    };
  }
  return null;
}
