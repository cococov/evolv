# Evolv

Panel central y componentes integrables para gestionar solicitudes de producto en varios proyectos. Las fases 0 y 1 incluyen envío, moderación y votación con PostgreSQL, una API REST, un SDK TypeScript y dos aplicaciones consumidoras ficticias.

## Docker y Dokploy

Para desplegar el panel y la API con PostgreSQL persistente, usa el [procedimiento de Dokploy](docs/dokploy.md). El Compose de producción sirve ambos en un dominio e inicializa una base sin demos. También puedes probar la misma imagen con Docker en localhost.

## Desarrollo local con demos

Requisitos: Node.js 24 (probado con 24.22.1), pnpm 10.34.9 y PostgreSQL con initdb, pg_ctl y postgres en PATH. Para entrar al panel local, registra en Discord el redirect `http://localhost:4100/v1/admin/auth/discord/callback`. Exporta `DISCORD_CLIENT_ID` y `DISCORD_OWNER_ID` antes de ejecutar setup y dev. Para probar el rol lector con otra cuenta, exporta también `DISCORD_READER_ID`.

Ejecuta como usuario normal en macOS o Linux, desde la raíz del repositorio. El directorio debe permitir sockets Unix de PostgreSQL. Reserva los puertos 4099–4102.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run setup
pnpm run build
pnpm run dev
```

Setup crea un clúster PostgreSQL privado en .local, accesible solo por socket local, aplica las migraciones y registra Demo Alpha y Demo Beta. Se puede repetir conservando proyectos y votos. El lanzador sirve el [panel](http://localhost:4100), [Demo Alpha](http://localhost:4101), [Demo Beta](http://localhost:4102) y el [contrato OpenAPI](http://localhost:4099/openapi.json).

## Recorrido de demostración

1. Abre .local/demo.json con tu editor. En Demo Alpha, usa el valor de alphaPassword para entrar. Envía una solicitud con título y descripción. Aparecerá «En revisión».
2. En el panel, pulsa **Continuar con Discord** e identifica la cuenta de propietario. Selecciona Demo Alpha y aprueba la solicitud.
3. En Alpha, pulsa Actualizar y Votar. Actualiza el panel para ver el total persistido. Retirar el voto vuelve a dejar el total en cero.
4. En Demo Beta, entra con el código del archivo .local/beta-code. Envía y aprueba otra solicitud en el proyecto Beta. El código se consume al entrar. Para generar otro, repite pnpm run setup.
5. Cierra la sesión y entra con la cuenta de Discord vinculada al lector. El selector solo ofrece Demo Alpha y la cola se muestra en modo lectura.

Las claves de integración del archivo privado son para los servidores demo. El campo alphaPassword y el código Beta son credenciales de acceso ficticias generadas en tu máquina. El widget conserva el token limitado en el flujo de la página. Ctrl+C detiene los servidores HTTP. El procedimiento para detener PostgreSQL está en la guía.

## Verificación

```sh
pnpm run verify
pnpm audit --audit-level high
```

Verify compila, revisa tipos y lint, ejecuta las pruebas de integración en un esquema PostgreSQL aislado, escanea secretos y comprueba el contenido de los tres paquetes npm después de empaquetarlos. Los archivos temporales se eliminan al terminar.

Para reproducir la prueba visual de extremo a extremo, detén primero pnpm run dev para liberar los puertos. Esta prueba crea su propio clúster temporal, ejecuta los dos consumidores en Chromium y lo elimina al terminar.

```sh
pnpm exec playwright install chromium
pnpm run test:browser
```

Con Chrome ya instalado puedes usar `BROWSER_CHANNEL=chrome pnpm run test:browser`.

## Documentación

- [Arquitectura, modelo y matriz de permisos](docs/architecture.md)
- [API, SDK, widget y configuración](docs/integration.md)
- [Plan por fases y criterios pendientes](docs/plan.md)

Feedback privado, comentarios, Kanban, roadmap y el panel agregado corresponden a la fase 2.

## Jenkins

El `Jenkinsfile` permite validar el despliegue con un proyecto de tipo **Multibranch Pipeline**. Configura el repositorio Git como fuente y usa `Jenkinsfile` como ruta del pipeline. Asigna la etiqueta `evolv-ci` a un agente Linux con Git, Node 24, pnpm y npm. Si el agente carece de PostgreSQL, el pipeline descarga binarios de PostgreSQL 17 para Linux x64 y comprueba su SHA-256 antes de ejecutarlos.

Cada build instala con el lockfile, aplica las migraciones a una base local, compila la aplicación y ejecuta los controles de tipos, lint, aislamiento, escaneo y empaquetado. El clúster de prueba se detiene al terminar. GitHub Actions también ejecuta los recorridos de navegador y la prueba de despliegue con Docker Compose.
