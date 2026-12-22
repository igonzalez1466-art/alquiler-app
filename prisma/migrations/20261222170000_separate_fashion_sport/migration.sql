-- Reclassify only explicitly sport-tagged clothing. Preserve identifiers, prices,
-- original garment attributes, offers, and all existing reservations.
CREATE FUNCTION pg_temp.sport_item_for_garment(discipline text, garment text)
RETURNS text LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE
    WHEN discipline = 'NARCIARSTWO' AND garment = 'CHAQUETA' THEN 'Kurtka narciarska'
    WHEN discipline = 'NARCIARSTWO' AND garment = 'PANTALON' THEN 'Spodnie narciarskie'
    WHEN discipline = 'NARCIARSTWO' AND garment = 'MONO' THEN 'Kombinezon narciarski'
    WHEN discipline = 'NARCIARSTWO' AND garment = 'ZAPATO' THEN 'Buty narciarskie'
    WHEN discipline = 'SNOWBOARD' AND garment = 'CHAQUETA' THEN 'Kurtka snowboardowa'
    WHEN discipline = 'SNOWBOARD' AND garment = 'PANTALON' THEN 'Spodnie snowboardowe'
    WHEN discipline = 'SNOWBOARD' AND garment = 'MONO' THEN 'Kombinezon snowboardowy'
    WHEN discipline = 'SNOWBOARD' AND garment = 'ZAPATO' THEN 'Buty snowboardowe'
    WHEN garment = 'ZAPATO' THEN 'Buty sportowe'
    WHEN garment = 'ACCESORIO' THEN 'Akcesoria sportowe'
    ELSE 'Odzież sportowa'
  END
$$;

UPDATE "Listing"
SET "category" = 'SPORT',
    "itemType" = pg_temp.sport_item_for_garment("sport", "garmentType"::text),
    "dimensions" = COALESCE("dimensions", "size")
WHERE "category" = 'FASHION' AND "sport" IS NOT NULL AND btrim("sport") <> '';

UPDATE "SzukamRequest"
SET "category" = 'SPORT',
    "itemType" = pg_temp.sport_item_for_garment("sport", "garmentType"),
    "dimensions" = COALESCE("dimensions", "size")
WHERE "category" = 'FASHION' AND "sport" IS NOT NULL AND btrim("sport") <> '';
