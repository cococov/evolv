# Evolv

Evolv reúne feedback privado, solicitudes, votos, Kanban y roadmap en un panel por proyecto. Los consumidores pueden usar la API HTTP, el SDK TypeScript o componentes web independientes.

## Conectar un proyecto

En el panel, elige **Nuevo proyecto**, registra el origen de tu aplicación y guarda la credencial en su backend. Abre **Configuración → Integrar en mi sitio**, elige el componente y copia el HTML. Evolv sirve el JavaScript desde tu instalación. Un sitio estático puede mostrar un roadmap publicado al habilitar la lectura sin sesión. Para sugerir y votar, conecta el endpoint de sesión de tu aplicación. [Guía de integración](docs/integration.md#insertar-un-componente-con-html)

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

Si esos puertos están ocupados, ejecuta `EVOLV_DEMO_PORT=14209 pnpm run setup` antes de `pnpm run dev`. El panel queda en `http://localhost:14210` y el redirect de Discord pasa a `http://localhost:14210/v1/admin/auth/discord/callback`. El setup actualiza los orígenes localhost que generó para las demos.

## Recorrido de demostración

1. En Demo Alpha, entra con `alphaPassword` de `.local/demo.json`. Abre **Feedback** y envía un informe ficticio.
2. En el panel, entra con Discord y selecciona **Demo Alpha → Feedback**. Pulsa **Convertir en solicitud**, escribe el título y la descripción que pueden ver los participantes y publica la solicitud.
3. En Alpha, abre **Solicitudes**, vota y escribe un comentario en el detalle. En el panel puedes moderar el comentario, ver el total de votos y llevar la solicitud al tablero.
4. En **Tablero**, asigna la tarjeta a un miembro, añade etiquetas y elige su prioridad. Muévela por arrastre o abre su detalle y elige **Columna** y **Posición**. Abre **Vista previa pública** para ver las columnas y los títulos que marcaste para compartir. Puedes revisar la vista previa aunque el tablero siga siendo privado.
5. En **Roadmap**, crea un borrador con texto público, elige el horizonte y vincula la tarjeta. Pulsa **Publicar**. Abre **Roadmap** en Alpha para ver el resultado.
6. Demo Beta usa el código de un solo uso de `.local/beta-code`. Su bandeja y su tablero son independientes. El panel ofrece una **Vista global** con filtros por proyecto, módulo y estado. El lector de la demo tiene acceso únicamente a Alpha.

Las claves de integración del archivo privado son para los servidores demo. El campo alphaPassword y el código Beta son credenciales de acceso ficticias generadas en tu máquina. El widget conserva el token limitado en el flujo de la página. Ctrl+C detiene los servidores HTTP. El procedimiento para detener PostgreSQL está en la guía.

## Límite y archivo del tablero

En **Configuración → Máximo de tarjetas visibles por columna**, elige un entero positivo para el proyecto. El panel muestra las primeras 10 por defecto, en orden manual y después de aplicar los filtros. Cada contador muestra cuántas ves y cuántas coinciden. La API de Codex y el tablero compartido no aplican este límite.

Las columnas con etapa **Terminado** o **Descartado** siguen recibiendo tarjetas. Al llegar a ellas, las tarjetas desaparecen del tablero y de su vista pública. En **Vista global**, filtra por el módulo **Tablero** y el estado **Archivado** para leer el detalle. El archivo conserva la etapa original y los vínculos, también para tarjetas anteriores a la actualización.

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
pnpm run test:operations
```

`test:operations` ensaya la restauración, la exportación, el borrado y los permisos del rol de aplicación en un clúster temporal. `EVOLV_DEMO_PORT=14209 pnpm run test:browser` usa los puertos 14209–14212 si los habituales están ocupados.

Con Chrome ya instalado puedes usar `BROWSER_CHANNEL=chrome pnpm run test:browser`.

## Documentación

- [Arquitectura, modelo y matriz de permisos](docs/architecture.md)
- [API, SDK, widget y configuración](docs/integration.md)
- [Plan por fases y criterios pendientes](docs/plan.md)

[Componentes, API del MVP y Demo Gamma](docs/integration.md#componentes-del-mvp) · [Exportación y borrado por identidad](docs/integration.md#datos-de-participantes).

## Jenkins

El `Jenkinsfile` permite validar el despliegue con un proyecto de tipo **Multibranch Pipeline**. Configura el repositorio Git como fuente y usa `Jenkinsfile` como ruta del pipeline. Asigna la etiqueta `evolv-ci` a un agente Linux con Git, Node 24, pnpm y npm. Si el agente carece de PostgreSQL, el pipeline descarga binarios de PostgreSQL 17 para Linux x64 y comprueba su SHA-256 antes de ejecutarlos.

Cada build instala con el lockfile, aplica las migraciones a una base local, compila la aplicación y ejecuta los controles de tipos, lint, aislamiento, escaneo y empaquetado. El clúster de prueba se detiene al terminar. GitHub Actions también ejecuta los recorridos de navegador y la prueba de despliegue con Docker Compose.
