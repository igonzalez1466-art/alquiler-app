export type DeliveryMethod = "PERSONAL" | "INPOST";
export type ListingDeliveryPolicy = "RECOGIDA_LOCAL" | "ENVIO_CORREOS" | "MENSAJERIA" | "OTRO" | "BOTH";
export const deliveryMethodLabel = (method: DeliveryMethod) => method === "PERSONAL" ? "Odbiór osobisty" : "InPost";
export function allowedDeliveryMethods(policy: ListingDeliveryPolicy): DeliveryMethod[] {
  if (policy === "RECOGIDA_LOCAL") return ["PERSONAL"];
  if (policy === "ENVIO_CORREOS" || policy === "MENSAJERIA") return ["INPOST"];
  return ["PERSONAL", "INPOST"];
}
export function bookingDeliverySelection(policy: ListingDeliveryPolicy, method: unknown, exception: boolean, szukam: boolean): { agreedDeliveryMethod: DeliveryMethod; deliveryExceptionRequested: boolean } {
  if (szukam) {
    if (exception || (method != null && method !== "PERSONAL")) throw new Error("Szukam wymaga odbioru osobistego.");
    return { agreedDeliveryMethod: "PERSONAL" as const, deliveryExceptionRequested: false };
  }
  const allowed = allowedDeliveryMethods(policy);
  if (method == null && allowed.length === 1 && !exception) method = allowed[0];
  if (method !== "PERSONAL" && method !== "INPOST") throw new Error("Wybierz sposób przekazania.");
  const outside = !allowed.includes(method);
  if (outside !== exception) throw new Error("Wymagana jest wyraźna prośba o wyjątek.");
  return { agreedDeliveryMethod: method, deliveryExceptionRequested: outside };
}
export function assertAgreedCarrier(method: DeliveryMethod | null | undefined, szukam: boolean, carrier: string) {
  const fixed = szukam ? "PERSONAL" : method;
  if (fixed && carrier !== deliveryMethodLabel(fixed)) throw new Error("Sposób przekazania musi być zgodny z rezerwacją.");
}

export function assertExceptionApproval(booking: { deliveryExceptionRequested: boolean; agreedDeliveryMethod: DeliveryMethod | null }, acceptedMethod: unknown) {
  if (booking.deliveryExceptionRequested && (!booking.agreedDeliveryMethod || acceptedMethod !== booking.agreedDeliveryMethod)) {
    throw new Error("Potwierdź proponowaną metodę przekazania.");
  }
}