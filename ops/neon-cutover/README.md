# Paquete del ensayo de corte de Neon

Este directorio reproduce los bytes del ensayo sin editar las migraciones de `prisma/migrations`. El manifiesto declara la migración inicial, los lotes de 8 y 40 entradas, la ruta de cada fuente y sus SHA-256 con los bytes originales y con finales de línea LF. Los seis SQL de `overrides` son los cinco ajustes locales y la versión de abril recuperada de `f65ff33`. Los ajustes se mantienen fuera del descubrimiento normal de Prisma.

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

El script crea un clúster descartable en el directorio temporal y escucha solo en loopback. Configura conexiones propias, no lee archivos `.env` ni usa credenciales de Neon. Aplica la inicial, inserta los datos de `fixtures.sql`, ejecuta los dos lotes y contrasta datos, transiciones previstas, checksums del diario y esquema Prisma. La segunda ejecución debe devolver cero pendientes. El script detiene el clúster y deja los registros de fases en el directorio que imprime.

La auditoría contiene los criterios de parada y el resultado de la restauración de base ya ensayada en Neon. El ensayo local de este paquete comprueba la migración y el esquema. La restauración de la base ya está documentada y el tiempo de recuperación del servicio completo sigue sin medirse. [Auditoría del ensayo](../../docs/neon-prod-ensayo-y-corte.md)
