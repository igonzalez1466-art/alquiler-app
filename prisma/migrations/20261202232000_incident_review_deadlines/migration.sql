ALTER TABLE "Incident" ADD COLUMN "reviewStartedAt" TIMESTAMP(3),
  ADD COLUMN "reviewDueAt" TIMESTAMP(3),
  ADD COLUMN "reviewAssignedToId" TEXT,
  ADD COLUMN "reviewExtendedAt" TIMESTAMP(3),
  ADD COLUMN "reviewExtensionReason" TEXT;

-- Preserve the first documented escalation for currently open cases.
UPDATE "Incident" i SET "reviewStartedAt" = COALESCE((SELECT MIN(e."createdAt") FROM "IncidentEvidence" e WHERE e."incidentId" = i.id AND (e.text LIKE 'Odrzucono propozycję.%' OR e.text LIKE 'Poproszono o wyjaśnienie sprawy.%')), CURRENT_TIMESTAMP)
WHERE i.status = 'ESCALATED' AND i."acceptedAt" IS NULL;
UPDATE "Incident" SET "reviewDueAt" = "reviewStartedAt" + INTERVAL '7 days' WHERE "reviewStartedAt" IS NOT NULL;
