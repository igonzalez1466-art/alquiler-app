# Szukam — integración en STAGING

Base de la revisión: `ec76e105b63f0346a57804b05f304b23b34fd33d`. La funcionalidad se mantiene desactivada en Production. El Preview aislado conserva su configuración propia y la activación general requiere una autorización de corte posterior.

## Activación y permisos

En STAGING general, conservar el rol de ejecución `staging_app` en ambas conexiones. Habilitar `SZUKAM_STAGING_ENABLED=true` únicamente en el Preview de la rama staging, con `APP_URL=https://stagingmojaszafa.eu`, y calcular `SZUKAM_DATABASE_URL_SHA256` y `SZUKAM_DIRECT_URL_SHA256` a partir de las dos cadenas de conexión efectivas. La acción comprueba ambos hashes, el modo Preview y el dominio y rama de STAGING.

Después de ensayar y aplicar la migración `20261217120000_szukam_local_rentals` con el rol de mantenimiento, comprobar los permisos efectivos existentes de `staging_app`. La ampliación específica de Szukam requiere:

```sql
GRANT SELECT, INSERT ON TABLE public."SzukamRequest", public."SzukamOffer" TO staging_app;
```

No necesita UPDATE, DELETE, TRUNCATE ni nuevas secuencias en esas dos tablas. Las operaciones de reserva y conversación utilizan los permisos existentes de Booking y Conversation y los bloqueos de Listing y User. Los permisos del diario de migraciones y de DDL siguen reservados para mantenimiento. No ejecutar el GRANT en STAGING general hasta la autorización del corte.

## Correo

`SZUKAM_OFFER_EMAIL_ENABLED=true` habilita el correo de nueva oferta únicamente cuando la activación general de STAGING también es válida y el origen canónico de correo es `https://stagingmojaszafa.eu`. El propietario confirma la recogida presencial y el servidor calcula el importe. Cuando se guarda por primera vez una oferta, se comunica al inquilino con anuncio, fechas, importe y barrio/franja. Un reintento de la misma oferta devuelve la existente y no repite el mensaje. Un fallo SMTP conserva la oferta visible en la app; la primera versión no reintenta automáticamente el correo. Las reservas en STAGING general mantienen sus avisos habituales.

## Corte posterior

Aplicar el procedimiento de pausa y checkpoint de Neon existente. Comparar el diario y el esquema de STAGING con ec76e10, verificar la huella SHA-256 de la migración y el diff Prisma esperado, y probar el GRANT en una copia aislada. Tras el corte, verificar login, #10170, publicación, moderación, catálogos y los flujos Szukam. El correo real a buzón QA, cualquier prueba financiera y el despliegue necesitan autorización de la fase correspondiente.
