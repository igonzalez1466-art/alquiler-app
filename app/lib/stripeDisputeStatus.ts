export function stripeDisputeIsOpen(status: string) {
  return !["won", "lost", "warning_closed"].includes(status);
}

// A lost charge remains unavailable for new rental settlements.
export const settlementAllowedDisputeStatuses = ["won", "warning_closed"];
