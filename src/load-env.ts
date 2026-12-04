import { existsSync } from 'node:fs';

// Para correr el servicio FUERA de Docker (npm run start:dev): carga el archivo .env si existe.
// NO pisa las variables que ya estén definidas, así que dentro de Docker mandan las del Compose.
// Debe ser el PRIMER import de main.ts: los demás módulos leen process.env al cargarse.
if (existsSync('.env')) process.loadEnvFile('.env');
