# Neon PROD · auditoría del manifiesto y del ensayo

Revisión documental del 8 de diciembre de 2026. SHA remoto comprobado de `origin/staging` `300145ffe70d7d69562dd109274097c7a8cdf0f7`. El ensayo del 7 de diciembre partió de `b6d4ee8` y de una rama aislada creada desde el punto `0/1DF2758`. En esta revisión solo se leyeron los artefactos del ensayo y el repositorio.

## Decisión de corte

**Ensayo PASS. Artefacto de despliegue actual NO-GO.** El SHA de staging contiene las 43 migraciones originales pendientes, pero un checkout limpio no reproduce lo ensayado. Faltan los cinco ajustes locales y el SQL versionado de `20260401210722_add_payment_due_at_to_booking` intenta añadir `depositRetentionReason` después de que ya lo añade `20260310_sync_deposit_columns`. El ensayo recuperó el SQL de `f65ff33` para esa entrada y completó las columnas de decisión mediante un ajuste separado. El árbol de migraciones, el esquema Prisma y el lockfile no cambiaron entre `b6d4ee8` y el SHA auditado.

- **43 migraciones originales versionadas.** 25 coinciden byte a byte, 17 solo difieren en LF/CRLF y una difiere en SQL. De las 17, 16 son CRLF en la copia aplicada y LF en Git. La de Stripe Connect tiene una única línea CRLF en la copia aplicada y el resto LF.
- **Cinco ajustes solo locales.** Los cinco archivos exactos se conservan en `.vercel/neon-prod-plan/rehearsal/prisma/migrations/`. `20261111120000_allow_unverified_email` también está en el árbol de trabajo local y coincide con el checksum del diario histórico de STAGING. Los otros cuatro se añadieron para el ensayo.
- **Checksums contrastados.** Se calcularon SHA-256 sobre los bytes del árbol del ensayo y los blobs de Git, sin conversiones de checkout. Las 18 huellas explícitas de `repairs` coinciden con la evidencia histórica de STAGING. Al sumar la migración local de correo que coincide con el diario salen las 19 coincidencias registradas en el manifiesto. El parte de ejecución registra además la comprobación de los 48 checksums contra el diario de la rama ensayada. Esta revisión no volvió a consultar los diarios de Neon.
- **Punto de partida.** `20260110120330_init` ya existía en el diario de referencia y queda fuera de ambos lotes. El SQL en Git y en el ensayo tiene SHA-256 `08cf00248e24022f3e196f2c12b90ab529d71e9a90ca9a06ce08602e288473ec`. El esquema canónico de Prisma es idéntico en ambas copias, con SHA-256 `af584fffc954120cb454da6576aa548179517abac774180de9ba4b435f1d3a8f`.

Los dos ajustes locales del primer lote normalizan estados de envío antiguos antes de cambiar el enum y rellenan `Booking.ownerId` desde el anuncio antes de imponer `NOT NULL`. En el segundo lote, el ajuste inmediatamente posterior a la migración de abril añade `depositDecisionAt` y `depositDecisionById`. El ajuste de septiembre permite `NULL` antes de convertir `emailVerified` de booleano a timestamp. La migración de noviembre incorpora la entrada histórica que mantiene nullable ese campo para las altas sin verificar.

## Criterios para detener el corte

1. **Antes de ejecutar.** Detener si falta un paquete inmutable revisado que reproduzca las 48 entradas y sus huellas, si se intenta ejecutar desde el checkout actual o si hay una discrepancia de historial sin explicar. Resolver el SQL de abril y los cinco ajustes mediante una revisión aparte y repetir el ensayo de ese paquete. Verificar también, en un clon de STAGING con su diario existente, que incorporar los ajustes no altera el historial aplicado. No editar `_prisma_migrations` ni usar `migrate resolve` para ocultar diferencias.
2. **Identidad y recuperación.** Confirmar proyecto, rama, endpoint, base, rol y destino efectivo de `DATABASE_URL` y `DIRECT_URL`. Cada conexión debe resolver al destino aprobado para esa fase. Detener si falta un punto UTC/LSN recuperable, si la ventana de retención no cubre el corte y el retorno, si el respaldo no se puede validar o si el diario inicial difiere. El inventario del ensayo registró seis horas de retención. Ese dato es histórico y debe confirmarse de nuevo. Mantener Stripe, SMTP, Twilio, tareas programadas y escritores externos desconectados durante el ensayo. En un corte autorizado, pausar o poner en cola escrituras y entregas antes de fijar el punto.
3. **Entre lotes.** Exigir código de salida cero, las ocho entradas esperadas completas, sin filas fallidas o a medio aplicar, y sus checksums intactos. Verificar que ya no hay estados de envío incompatibles ni reservas sin propietario, y que cada propietario rellenado coincide con el del anuncio. Antes de continuar, confirmar que los datos base siguen presentes y que el diario contiene el inicial más las ocho entradas. Cualquier error SQL, timeout, bloqueo inesperado, fila huérfana o discrepancia de recuento detiene el segundo lote.
4. **Antes de reabrir tráfico.** Exigir las 48 entradas aplicadas, huellas correctas y una segunda ejecución con cero pendientes. Comparar tablas, tipos, nulabilidad, claves e índices frente a Prisma. Verificar que `emailVerified` es un timestamp nullable, que los verificados conservan la condición de verificados y que los no verificados quedan en `NULL`. Contrastar el inventario de datos con la línea base y los cambios de datos previstos. La rama real del ensayo tenía cero reservas y el backfill de propietarios también se probó en el ensayo sintético local. Si hay escrituras nuevas o efectos externos, conservar ambos estados y conciliar antes de decidir restaurar.

## Restauración ensayada

1. Se guardó la línea base de la rama hija de ensayo `br-aged-truth-ag6jqy1x`, creada desde la rama padre `br-flat-hat-agumd6xn` en el LSN `0/1DF2758`. Se registraron diario, recuentos agregados y el tipo y nulabilidad de `User.emailVerified`.
2. El primer intento registrado de restauración desde el punto original devolvió **Neon CLI error 1**. La evidencia no detalla la causa. El resultado final se validó en una rama de restauración independiente `br-misty-dust-aglw50jt`, con compute `ep-long-heart-agtfvtyz` y el mismo LSN. El destino de restauración debe ser una rama nueva o descartable verificada, con conexiones propias. El LSN de diciembre identifica el ensayo y el corte futuro requiere su propio punto dentro de la ventana vigente. [Ramas y restauración en Neon](https://neon.com/docs/cli/branches)
3. La restauración devolvió el diario a `20260110120330_init`, recuperó `User.emailVerified` como `boolean NOT NULL` y reprodujo los recuentos de referencia. Los recuentos no nulos fueron 2 usuarios, 1 anuncio, 1 imagen, 1 conversación y 4 mensajes. El artefacto registra coincidencia de datos y diario. El ensayo no conectó Vercel PROD, no probó el binario anterior contra la rama restaurada y no mide el tiempo de recuperación del servicio completo.
4. En un corte autorizado, mantener pausadas las escrituras mientras se verifica la restauración. Si se necesita volver al esquema inicial, coordinar la revisión anterior de la aplicación con la base restaurada, repetir el smoke test y abrir tráfico solo tras conformidad. Si ya hubo nuevas escrituras o efectos en Stripe, preservar el estado posterior y conciliar antes de redirigir tráfico. La restauración de la base no revierte operaciones externas.

La revisión se apoya en `.vercel/neon-prod-plan/rehearsal/rehearsal-manifest.json`, `.vercel/neon-prod-plan/neon-rehearsal-result.json`, `.vercel/neon-prod-plan/evidence.json` y `.vercel/neon-prod-plan/local-rehearsal-result.json`.

## Orden exacto y huellas SHA-256

`Idéntico` indica igualdad de bytes. `EOL` indica contenido igual tras normalizar CRLF a LF. `SQL distinto` exige recuperar la versión ensayada en el paquete. `Solo local` identifica un ajuste ausente de este SHA de Git.


### Lote 1 ? 8 entradas

| Orden | Migraci?n | Estado | SHA-256 ensayo | SHA-256 Git |
|---:|---|---|---|---|
| 1 | `20260209215428_add_marynarka` | Idéntico | `182cc5226850cadd439965c014d4f963582531d27e38fc2c3aa0d827f5ffb5c8` | `182cc5226850cadd439965c014d4f963582531d27e38fc2c3aa0d827f5ffb5c8` |
| 2 | `20260212213025_add_deposit_pi_and_status` | Idéntico | `7f6b68fed1956fe7533d1a133564b6b070187db87cc49d515d5e7ccd42cf2ce7` | `7f6b68fed1956fe7533d1a133564b6b070187db87cc49d515d5e7ccd42cf2ce7` |
| 3 | `20260217202927_add_booking_number` | Idéntico | `e1654aa4f7298f34f105251e40eec9850643b2132ec906a2acd0268b2105398b` | `e1654aa4f7298f34f105251e40eec9850643b2132ec906a2acd0268b2105398b` |
| 4 | `20260227222337_normalize_legacy_shipping_status` | Solo local | `e0c6c8b21b352841972ea5dbbfab4603250a2622cca1379b4333357723be8b36` | — |
| 5 | `20260227222338_booking_confirmations` | Idéntico | `cd2ad0d405a60b68600129587aeb5d2f6a1f53b4c4ab82064bde2ad7be1b9975` | `cd2ad0d405a60b68600129587aeb5d2f6a1f53b4c4ab82064bde2ad7be1b9975` |
| 6 | `20260227224400_backfill_booking_owner` | Solo local | `5097d20f6179ddfa3dcf07dcb54dbe0a680d1944476895db32789d75ca56bfcf` | — |
| 7 | `20260227224401_booking_owner_not_null` | Idéntico | `5ae41663919b9acc808a4c2dfb8dccf33fb1cc74a496b9edd46907a2abc8adfe` | `5ae41663919b9acc808a4c2dfb8dccf33fb1cc74a496b9edd46907a2abc8adfe` |
| 8 | `20260310205622_add_deposit_fields` | Idéntico | `ba418403c8385c55f7258ca584ca84dc3cbc2a48bfcb06b4d95aaba97abe0aad` | `ba418403c8385c55f7258ca584ca84dc3cbc2a48bfcb06b4d95aaba97abe0aad` |

### Lote 2 ? 40 entradas

| Orden | Migraci?n | Estado | SHA-256 ensayo | SHA-256 Git |
|---:|---|---|---|---|
| 1 | `20260310_sync_deposit_columns` | EOL | `43b480769ef375b9c101ce1176f923e0347fdaea7767af1fc5a7da5a53296d4b` | `fcce2de27f2bd3ed362792a486e940bc16469b90dbd04e63cb59488ee6f0ebb2` |
| 2 | `20260401210722_add_payment_due_at_to_booking` | SQL distinto | `62c5210177be825ac3b94b4b4f48144414fbb5d340835a6a3c7cdfb282808736` | `4c53d685b8321faf6600ac13e0860e930a6a5eaa1e5b937f11c04ff5108d90ab` |
| 3 | `20260401210723_preserve_deposit_decision_columns` | Solo local | `731b095abb0a5f5d231d777132721aee6405b0a01921b0783d65db585e187f44` | — |
| 4 | `20260408_add_deposit_retention_reason_code` | EOL | `559764699f9a9e1b0e6238eda7933a63e6683c132793bf6e9a10ab6e23947cd4` | `78ab542124af953599f8a9ccf5f55a2ff65d1242ccf26f4eecda4bc071fbd2e6` |
| 5 | `20260904100949_add_booking_economic_snapshot` | Idéntico | `ac23c20d4cf3abfb7bc0a8bc5140ece425368b9b0a9ff54ce935c1c29528f043` | `ac23c20d4cf3abfb7bc0a8bc5140ece425368b9b0a9ff54ce935c1c29528f043` |
| 6 | `20260907160000_add_stripe_connect_transfers` | EOL | `573e4def73008c728340942ac0a976f3f9406ce6210bba96c318abe365ffb3e3` | `d3e6c88f20af041f04e4d39e430deb4ea332e1fd7c63af076ae1f1a3cb728206` |
| 7 | `20260908120000_add_settlement_journal` | Idéntico | `27c685144ee7eca225c2aa5a83eb2f0d84ccc2c6c78802f02d285a8f574c7f42` | `27c685144ee7eca225c2aa5a83eb2f0d84ccc2c6c78802f02d285a8f574c7f42` |
| 8 | `20260911120000_review_invitations` | EOL | `721bd4fa21768d6c3fe47bed8dab3eb8bc2ce46b411c10407a2f4af1599cc40e` | `9b344c78e8766a9a5463a4a5a48ff7bfdc9783505630ef1c06f639bb48f695f7` |
| 9 | `20260920210000_logistics_issue_details` | EOL | `3b32214f4c0090f568abd3121581c81987ff291d3eb40a96ad51d115561d67cf` | `493818d7c3f0e5f6d5adfe5e003f8332c7868f34c7432c7a134dad846606988d` |
| 10 | `20260921120000_deposit_claim` | EOL | `5180a24f5715a03a3734913aebdd560d8678529adb27010125b3865b7e83e2ef` | `383099a3827b66d3ea813271af370a6077c98e061e89fa7fe6abe0b5262cdd0a` |
| 11 | `20260922110000_listing_minimum_rental_days` | EOL | `d9bb87f4f0b1315bf51161c7df57e16e277f347238f6e3bc6b37be4d78c33dba` | `ea6840b883a0de88f618af430907781f1d2f68dc4093ddfda6ccd5d84040247a` |
| 12 | `20260922140000_phone_verification` | EOL | `bce4b839a1845374dff32b06e1c1af8f5f652411ca952cccac5af3e01ea14094` | `14853e1f968a03af8e31330243993190fa87bbe84acab18fb099ee021ac532b2` |
| 13 | `20260922180000_payment_window_12_hours` | EOL | `983e812ed8a1e80db6bcd7bff45d81941f0d7fcf569f4c9ea213ebf57048d7b1` | `d8c5b783d77b6647842e245d69234d44a341181cfdda39b9958ac31c141eb637` |
| 14 | `20260922205900_allow_unverified_email_before_timestamp` | Solo local | `17befb35bac99326cc693862ecbf81a6384a9ddfe3073792d0bebba31329ea75` | — |
| 15 | `20260922210000_google_auth_email_verified` | EOL | `6d8d975ae27d977d06535869666dee067c4abcd6fe30536cfb8e0f9c8b5fc2ca` | `dabef7b81167e1278ec1f727d0e486ee549afa70b714d2a42d589b2fc5de26ed` |
| 16 | `20260922220000_inpost_destinations` | EOL | `6f9a9fe1a415c34dfc4ed24a15fb3a25caef0abf537b2d405800cf9e1f3cde17` | `0059c8bfc2e1ca4ea1b833ebced6a64693491b9caa1c8a4ae60198e94638ac09` |
| 17 | `20260923120000_listing_sport_pregnancy` | EOL | `28261677c4d28ea8303a14884de12ff2c547b1e40ebdb85490111f07d10b81af` | `9928cc3b6d0a05fcedbd999e74ef02d92af6a3bc16ea1f5120105ea286f50a03` |
| 18 | `20260924120000_inpost_profile_points_for_paid_bookings` | EOL | `57ad4128a529e0394cf1d9c83aded7005e0a134165eec7ab5c86b488b7c40d93` | `8fd899e04e15f4f02d6062b2b2410b74da4282f05628c16564626b4153a25a6e` |
| 19 | `20260924180000_booking_evidence_photos` | EOL | `67f3612b1d3ed535a79d7986633e830da8dca308680446cad5344cb6c042be2f` | `ea1b76bc1d47383bcfb956947e2b654be5ac5f559fd141fc3eb7d9a81d8b18cb` |
| 20 | `20260925120000_immutable_booking_evidence_photos` | EOL | `e0f0c71b63dc85200e1eae502241e204c0d6202b27bec93c266a806c0dfc5c60` | `8d7a7b1bb527cc01e5c03fb082eb1aaf5a4845a47521fdd2398a97816fa22808` |
| 21 | `20261005220000_rent_incidents` | Idéntico | `eb0a7da8da6d17ed607a73601011ef18267fb331ebb18438ddf37d298f2a8bd5` | `eb0a7da8da6d17ed607a73601011ef18267fb331ebb18438ddf37d298f2a8bd5` |
| 22 | `20261006120000_renter_cancellation` | Idéntico | `429076d7d3fe90c503c8da8207500d574bfeb0671d751756cc24d8fb7cef7048` | `429076d7d3fe90c503c8da8207500d574bfeb0671d751756cc24d8fb7cef7048` |
| 23 | `20261006200000_incident_notifications` | Idéntico | `4edaaefd769a1958c3b2d515d29ea1332dea3d5b8eaedaca7dbaaca1c6771f7a` | `4edaaefd769a1958c3b2d515d29ea1332dea3d5b8eaedaca7dbaaca1c6771f7a` |
| 24 | `20261006210000_listing_accessory_type` | Idéntico | `6ef23a6aefa0899e06cf3649b6bcb3fd8c1fca96f6f487225e3222ed1fd7d00d` | `6ef23a6aefa0899e06cf3649b6bcb3fd8c1fca96f6f487225e3222ed1fd7d00d` |
| 25 | `20261007120000_minimum_rental_three_days` | Idéntico | `ef3d7340888935a1d02a9411680b6b157410063b302fc1a25f9feee49a41795b` | `ef3d7340888935a1d02a9411680b6b157410063b302fc1a25f9feee49a41795b` |
| 26 | `20261007233000_incident_delivery_date` | Idéntico | `2cd4f6a1e4ba6d1960242092d6e23ff80654fdd8a639352b9c5f74a3dc00149f` | `2cd4f6a1e4ba6d1960242092d6e23ff80654fdd8a639352b9c5f74a3dc00149f` |
| 27 | `20261008093000_listing_other_details` | Idéntico | `61ab76e2bca5c5ba83f9b359c1893cd11641ffc9b3559a3db7eb462502dc23ac` | `61ab76e2bca5c5ba83f9b359c1893cd11641ffc9b3559a3db7eb462502dc23ac` |
| 28 | `20261008213000_stripe_identity` | Idéntico | `4779b3a3a54d4c41622da755b7d35b1fc70a9720563c7e108869eddfc9471e41` | `4779b3a3a54d4c41622da755b7d35b1fc70a9720563c7e108869eddfc9471e41` |
| 29 | `20261009001000_listing_drafts` | Idéntico | `dcab5de6f77270184e1ddbd65fa4b6ba7f144cb7b064c6ea77fe28a1d48ae978` | `dcab5de6f77270184e1ddbd65fa4b6ba7f144cb7b064c6ea77fe28a1d48ae978` |
| 30 | `20261110120000_rent_retry_and_blik` | Idéntico | `1b72b4ede404055eccaa98b2283f544cc507f79b95925796c9a538c20bb78080` | `1b72b4ede404055eccaa98b2283f544cc507f79b95925796c9a538c20bb78080` |
| 31 | `20261111120000_allow_unverified_email` | Solo local | `52ee1533b6e69741aa766833b718bea08ad2d7c73c69ce152d43d6e6012536c4` | — |
| 32 | `20261112130000_booking_conversations` | Idéntico | `71e87270c9b6af300533845e17f374a68d3f753add7b2034fb48591e6d485ca8` | `71e87270c9b6af300533845e17f374a68d3f753add7b2034fb48591e6d485ca8` |
| 33 | `20261130110000_personal_handover_pin` | Idéntico | `5984b43211687aa178dd9bed1b63981669003d2c1f1a74b613d44d9d9a32318f` | `5984b43211687aa178dd9bed1b63981669003d2c1f1a74b613d44d9d9a32318f` |
| 34 | `20261130120000_personal_handover_reminders` | Idéntico | `d254d504df92248880d23afe7c20aac4ff4ffaaae0fb27852b370533aa085ca7` | `d254d504df92248880d23afe7c20aac4ff4ffaaae0fb27852b370533aa085ca7` |
| 35 | `20261201100000_track_stripe_payouts` | Idéntico | `4d5a212b621f924af8dacc3979e351945c3e5bac24b77a6432ec4f9c324bb2c2` | `4d5a212b621f924af8dacc3979e351945c3e5bac24b77a6432ec4f9c324bb2c2` |
| 36 | `20261201120000_prepare_platform_payouts` | Idéntico | `c6cad41b92f766c297659547d261d6958b7bf2700a1bcad95b1b800560938a72` | `c6cad41b92f766c297659547d261d6958b7bf2700a1bcad95b1b800560938a72` |
| 37 | `20261202232000_incident_review_deadlines` | EOL | `8d7a09df19bf6b5f52c03c32d946db95f511041c0936f2ac62c572275c40f805` | `6e2aec0c84cb7b42edaa1becd5c300b12436a11c62506ce624d77e16d44cd322` |
| 38 | `20261203090000_admin_incident_decision` | EOL | `c16223bb665f5f24a16ccf4fcc53da9221dea0d914a3c5ef59f3974540d36e6f` | `4916b623e25856345706ba5cd740e1db65a63ee274474eb9f5872297b2a6c7dd` |
| 39 | `20261203220000_incident_carrier_claim` | Idéntico | `988bce3a4a75849d5afed2d5ba1fb717aef409034c299d1401b4b2288a3ded5d` | `988bce3a4a75849d5afed2d5ba1fb717aef409034c299d1401b4b2288a3ded5d` |
| 40 | `20261203230000_stripe_disputes` | Idéntico | `a032bae76d867434de46ea69421c4d5e588eefae4d1244a958d479bf157f74b9` | `a032bae76d867434de46ea69421c4d5e588eefae4d1244a958d479bf157f74b9` |
