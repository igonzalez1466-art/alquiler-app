# Paquete del ensayo de corte de Neon

Este directorio reproduce los bytes del ensayo sin editar las migraciones históricas de `prisma/migrations`. El manifiesto declara la migración inicial, los lotes de 8 y 49 entradas, la ruta de cada fuente y sus SHA-256 con los bytes originales y con finales de línea LF. Los seis SQL de `overrides` son los cinco ajustes locales y la versión de abril recuperada de `f65ff33`. Los ajustes se mantienen fuera del descubrimiento normal de Prisma.

El candidato de integración conserva en orden las 50 entradas ya ensayadas, incluidas declaración de particular y moderación. Al final del segundo lote añade aceptación del Regulamin, reportes de moderación, motivo público de suspensión, Szukam, acuerdo de modalidad de entrega, categorías de alquiler y categorías de Szukam (siete entradas, 57 en total). El manifiesto registra el SHA de los cambios funcionales integrados y las huellas del esquema y lockfile correspondientes.

## Verificar desde un checkout limpio

```powershell
node ops/neon-cutover/rehearse.cjs --verify
```

La comprobación valida los seis archivos dedicados byte a byte. En las migraciones históricas, comprueba el SHA-256 después de normalizar a LF, reconstruye los finales exactos del ensayo y verifica su SHA-256. Comprueba también que un checkout con LF y uno con CRLF reconstruyen los mismos bytes, incluida la migración de Stripe Connect con finales mixtos. `.gitattributes` conserva los bytes de los SQL dedicados.

## Repetir el ensayo sintético local

Con los paquetes del lockfile disponibles y PostgreSQL instalado, ejecutar desde ese checkout lo siguiente.

```powershell
node ops/neon-cutover/rehearse.cjs 'C:/Program Files/PostgreSQL/18/bin'
```

El script crea un clúster descartable en el directorio temporal y escucha solo en loopback. Configura conexiones propias, no lee archivos `.env` ni usa credenciales de Neon. Aplica la inicial, inserta los datos de `fixtures.sql`, ejecuta los dos lotes y contrasta datos, transiciones previstas, checksums del diario y esquema Prisma. Comprueba que los anuncios sintéticos activo e inactivo conservan sus datos y que los campos nuevos quedan en `NULL`. Al terminar ambos pases, los anuncios siguen sin declaración, aceptación retroactiva del Regulamin ni bloqueo; las cuentas siguen sin suspensión y las reservas anteriores sin modalidad acordada retroactivamente ni vínculo Szukam. Los anuncios anteriores conservan todos sus datos, quedan en FASHION y conservan los campos específicos nuevos en NULL. Las tablas nuevas comienzan vacías. Szukam conserva las solicitudes y ofertas históricas sin asignar una categoría retrospectiva, con los nuevos registros sujetos a validación de categoría. La segunda ejecución debe devolver cero pendientes. El script detiene el clúster y deja los registros de fases en el directorio que imprime.

La auditoría contiene los criterios de parada y el resultado de la restauración de base ya ensayada en Neon. El ensayo local de este paquete comprueba la migración y el esquema. La recuperación de datos y del servicio se ensayó previamente con c2fcd87 (56 entradas) en Neon aislado. La verificación de la migración 57 en STAGING preservó las solicitudes, ofertas y reservas existentes. La repetición del ensayo remoto de las 57 entradas y el RTO real de PROD quedan pendientes. [Auditoría del ensayo](../../docs/neon-prod-ensayo-y-corte.md)
