import { authEmailOrigin } from "@/app/lib/authEmailLinks";
import { sendMail } from "@/app/lib/mailer";

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export async function sendMarketplaceSuspensionNotice(to: string, reason: string) {
  const subject = "MojaSzafa — ograniczenie dostępu do konta";
  const origin = authEmailOrigin();
  const accountUrl = new URL("/account", origin).href;
  const contactUrl = new URL("/contact", origin).href;
  const scope = "Ograniczenie obejmuje publikowanie i ponowne aktywowanie ogłoszeń oraz zawieranie nowych rezerwacji. Nadal masz dostęp do swoich trwających rezerwacji.";
  const review = "Aby poprosić o ponowne rozpatrzenie decyzji, skontaktuj się z obsługą MojaSzafa.";
  await sendMail({
    to,
    subject,
    text: [subject, "Powód decyzji: " + reason, scope, review + " " + contactUrl, "Moje konto: " + accountUrl].join("\n\n"),
    html: "<h1>" + subject + "</h1><p><strong>Powód decyzji:</strong> " + escapeHtml(reason).replace(/\r?\n/g, "<br>") +
      "</p><p>" + scope + "</p><p>" + review + ' <a href="' + escapeHtml(contactUrl) +
      '">Kontakt z obsługą</a></p><p><a href="' + escapeHtml(accountUrl) + '">Moje konto</a></p>',
  });
}