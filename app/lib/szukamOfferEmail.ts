import { authEmailOrigin } from "@/app/lib/authEmailLinks";
import { sendMail } from "@/app/lib/mailer";
import { isSzukamStagingEnabled } from "@/app/lib/szukamEnvironment";

type OfferNotice = {
  to: string;
  listingId: string;
  offerId: string;
  title: string;
  requestTitle?: string;
  startDate: Date;
  endDate: Date;
  rentAmountCents: number;
  city: string;
  district: string;
  pickupFrom: string;
  pickupTo: string;
};

const date = new Intl.DateTimeFormat("pl-PL", {dateStyle: "long", timeZone: "UTC"});
const money = new Intl.NumberFormat("pl-PL", {style: "currency", currency: "PLN"});
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");

export async function sendSzukamOfferNotice(offer: OfferNotice) {
  if (!isSzukamStagingEnabled()) return;
  const origin = authEmailOrigin();
  if (origin !== "https://stagingmojaszafa.eu") throw new Error("Unrecognized Szukam email origin");
  const url = new URL("/listing/" + encodeURIComponent(offer.listingId), origin);
  url.searchParams.set("szukam", offer.offerId);
  const details = [
    ...(offer.requestTitle ? ["Szukasz: " + offer.requestTitle] : []),
    "Przedmiot: " + offer.title,
    date.format(offer.startDate) + " – " + date.format(offer.endDate),
    "Cena za cały okres: " + money.format(offer.rentAmountCents / 100),
    "Odbiór osobisty · " + [offer.district,offer.city].filter(Boolean).join(", ") + " · " + offer.pickupFrom + "–" + offer.pickupTo,
  ];
  await sendMail({
    to: offer.to,
    subject: "Nowa oferta w Szukam — MojaSzafa",
    text: ["Ktoś ma przedmiot, którego szukasz!", ...details, "Zobacz ofertę: " + url.href].join("\n\n"),
    html: "<h1>Ktoś ma przedmiot, którego szukasz!</h1>" +
      details.map(detail => "<p>" + escape(detail) + "</p>").join("") +
      '<p><a href="' + escape(url.href) + '">Zobacz ofertę</a></p>',
  });
}
