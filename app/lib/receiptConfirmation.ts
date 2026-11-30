import type { Prisma, ReceiptMethod } from "@prisma/client";

export type ReceiptStage = "DELIVERY" | "RETURN";

export function receiptConfirmationData(stage: ReceiptStage, actorId: string, method: ReceiptMethod, now: Date): Prisma.BookingUpdateManyMutationInput {
  // ConfirmedBy remains the receiving role. The actor records who actually submitted the confirmation.
  return stage === "DELIVERY" ? {
    shippingStatus: "DELIVERED",
    deliveredAt: now,
    deliveryConfirmationStatus: "CONFIRMED",
    deliveryConfirmedAt: now,
    deliveryConfirmedBy: "RENTER",
    deliveryConfirmBy: null,
    deliveryReceiptActorId: actorId,
    deliveryReceiptMethod: method,
  } : {
    returnStatus: "DELIVERED",
    returnDeliveredAt: now,
    returnConfirmationStatus: "CONFIRMED",
    returnConfirmedAt: now,
    returnConfirmedBy: "OWNER",
    returnConfirmBy: null,
    returnReceiptActorId: actorId,
    returnReceiptMethod: method,
  };
}
