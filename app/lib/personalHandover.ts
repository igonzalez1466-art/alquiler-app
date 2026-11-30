import { canReceive } from "@/app/lib/logistics";
import type { ReceiptStage } from "@/app/lib/receiptConfirmation";

export const MAX_HANDOVER_PIN_ATTEMPTS = 5;
export const HANDOVER_PIN_LENGTH = 8;

type HandoverBooking = Parameters<typeof canReceive>[0] & {
  ownerId: string;
  renterId: string;
  cancelledAt: Date | null;
  carrier: string | null;
  returnCarrier: string | null;
  deliveryPinAttempts: number;
  returnPinAttempts: number;
};

export function personalHandover(booking: HandoverBooking, stage: ReceiptStage, userId: string) {
  const delivery = stage === "DELIVERY";
  const receiverId = delivery ? booking.renterId : booking.ownerId;
  const senderId = delivery ? booking.ownerId : booking.renterId;
  const carrier = delivery ? booking.carrier : booking.returnCarrier;
  const confirmation = delivery ? booking.deliveryConfirmationStatus : booking.returnConfirmationStatus;
  if (booking.cancelledAt || carrier !== "Odbiór osobisty" ||
      !["NOT_REQUESTED", "AWAITING_CONFIRMATION"].includes(confirmation) ||
      booking.incidents?.some(incident => incident.status !== "RESOLVED") ||
      !canReceive(booking, stage)) return null;
  const locked = (delivery ? booking.deliveryPinAttempts : booking.returnPinAttempts) >= MAX_HANDOVER_PIN_ATTEMPTS;
  if (userId === receiverId) return { role: "receiver" as const, locked };
  if (userId === senderId) return { role: "sender" as const, locked };
  return null;
}
