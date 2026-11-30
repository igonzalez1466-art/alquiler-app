CREATE TABLE "PersonalHandoverReminder" (
    "bookingId" TEXT NOT NULL,
    "stage" "IncidentStage" NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "PersonalHandoverReminder_pkey" PRIMARY KEY ("bookingId", "stage"),
    CONSTRAINT "PersonalHandoverReminder_bookingId_fkey" FOREIGN KEY ("bookingId")
        REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
