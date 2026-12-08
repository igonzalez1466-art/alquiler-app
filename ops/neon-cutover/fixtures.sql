INSERT INTO "User" (id, name, email, "emailVerified") VALUES
  ('owner', 'Evidence Owner', 'owner@example.test', true),
  ('renter', 'Evidence Renter', 'renter@example.test', false);

INSERT INTO "Listing" (id, title, description, "pricePerDay", "userId", available, city) VALUES
  ('listing', 'Evidence Listing', 'Synthetic active listing', 120, 'owner', true, 'Warszawa'),
  ('listing-disabled', 'Disabled Evidence Listing', 'Synthetic inactive listing', 65, 'owner', false, 'Kraków');

INSERT INTO "Image" (id, url, "listingId") VALUES
  ('image', 'https://example.test/fixture.png', 'listing');

INSERT INTO "Conversation" (id, "listingId", "buyerId", "sellerId") VALUES
  ('chat', 'listing', 'renter', 'owner');

INSERT INTO "Message" (id, "conversationId", "senderId", text) VALUES
  ('message', 'chat', 'renter', 'Preserve this synthetic message.');

INSERT INTO "Booking" (id, "listingId", "renterId", "startDate", "endDate",
  "amountCents", "shippingStatus", "returnStatus") VALUES
  ('booking-a', 'listing', 'renter', '2026-01-03', '2026-01-05', 36000, 'RETURNED', 'RETURN_PENDING'),
  ('booking-b', 'listing', 'renter', '2026-02-01', '2026-02-03', 36000, 'RETURN_PENDING', 'RETURNED');

INSERT INTO "Review" (id, "bookingId", "reviewerId", "revieweeId", role, rating, comment) VALUES
  ('review', 'booking-a', 'renter', 'owner', 'RENTER', 5, 'Preserve this synthetic review.');
