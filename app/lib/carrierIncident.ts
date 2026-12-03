export function carrierIncidentAvailable(booking: {
  carrier: string | null;
  trackingNumber: string | null;
  deliveryReceiptMethod: string | null;
  returnCarrier: string | null;
  returnTrackingNumber: string | null;
  returnReceiptMethod: string | null;
}, stage: "DELIVERY" | "RETURN") {
  const carrier = stage === "DELIVERY" ? booking.carrier : booking.returnCarrier;
  const tracking = stage === "DELIVERY" ? booking.trackingNumber : booking.returnTrackingNumber;
  const method = stage === "DELIVERY" ? booking.deliveryReceiptMethod : booking.returnReceiptMethod;
  return method !== "PIN" && carrier !== "Odbiór osobisty" && !!(carrier?.trim() || tracking?.trim());
}

export function readCarrierClaimNumber(data: FormData) {
  const value = data.get("carrierClaimNumber");
  if (value === null) return null;
  if (typeof value !== "string" || /[\u0000-\u001f\u007f]/.test(value.trim()) || value.trim().length > 120) {
    throw new Error("Podaj numer reklamacji składający się z maksymalnie 120 znaków.");
  }
  return value.trim() || null;
}
