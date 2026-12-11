# Integrar un proyecto con Evolv

## Registrar un proyecto

Un propietario autenticado usa `POST /v1/admin/projects` con `key`, `name` y `origin` exacto. La respuesta 201 contiene el identificador y una credencial aleatoria que se entrega una vez. Guarda esa credencial directamente en el almacén privado del backend consumidor. En el selector del panel, el propietario puede elegir **Nuevo proyecto** y guardar la credencial que se muestra una vez. El bootstrap ya registra las dos demos.

El contrato navegable como JSON está en [OpenAPI local](http://localhost:4099/openapi.json). El prefijo de participación es `/v1/projects/{project}`. El de administración es `/v1/admin`. El panel envía su cookie de sesión. Las escrituras administrativas requieren el encabezado `Origin` del panel. Los participantes y las integraciones envían `Authorization: Bearer …`. Los cuerpos de escritura con datos usan JSON.

| Método y ruta relativa                                | Autoridad y resultado                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| GET admin/auth/discord                                | Inicia la autorización en Discord con el permiso identify |
| GET admin/auth/discord/callback                       | Valida la cuenta vinculada, establece una cookie HttpOnly y vuelve al panel |
| GET admin/session                                     | Comprueba la sesión administrativa (204 o 401) |
| DELETE admin/session                                  | Finaliza la sesión administrativa                                         |
| GET admin/projects                                    | Proyectos autorizados y capacidad de moderación                           |
| POST admin/projects                                   | Propietario → alta con credencial privada                                 |
| GET admin/projects/{project}/requests                 | Equipo del proyecto → cola paginada con totales                           |
| PUT admin/projects/{project}/requests/{id}/moderation | Moderador → approved o rejected. Repetir la misma decisión es idempotente |
| GET {project}/config                                  | Configuración pública de módulos y lectura                                |
| POST {project}/session                                | Credencial de integración y cuerpo con subject → sesión de participante   |
| DELETE {project}/session                              | Cierra la sesión de participante actual                                   |
| GET {project}/requests y GET {project}/requests/{id}  | Audiencia autorizada → contenido visible y voto propio                    |
| POST {project}/requests                               | Participante → título, descripción y clientId UUID. Devuelve id           |
| PUT o DELETE {project}/requests/{id}/vote             | Participante → establece o retira el voto. Respuesta 204                  |

En la tabla, las rutas admin parten de /v1/ y las rutas {project} de /v1/projects/. Las listas de solicitudes admiten limit (1–100, por defecto 25) y offset (0–100000). Orden descendente por creación y desempate por id. El título admite 120 caracteres y la descripción 3000. Los dos requieren contenido. Conserva clientId al reintentar el mismo envío. Reutilizarlo con texto distinto devuelve 409. El SDK no reintenta escrituras automáticamente. Los errores incluyen message y requestId, también disponible en X-Request-Id. Los estados habituales son 400 por entrada, 401 por sesión, 403 por política, 404 por recurso no visible, 409 por conflicto y 429 por frecuencia.

## Insertar un componente con HTML

1. En **Configuración**, guarda el origen exacto del sitio. Para un roadmap abierto, activa **Roadmap** y **Permitir lectura sin sesión** y publica una entrada desde **Roadmap**.
2. En **Integrar en mi sitio**, elige **Sin sesión** y **Roadmap**. Copia el código a la página donde quieres mostrar las publicaciones. El proyecto y la vista quedan fijados por la URL del módulo.
3. Abre la página desde el origen registrado. El componente usa el idioma y el acento del proyecto. Una página puede montar componentes de varios proyectos si cada proyecto permite ese origen.

Ejemplo para el roadmap público de Gamma, servido desde una instalación ficticia:

```html
<div id="evolv-gamma-roadmap"></div>
<script type="module">
  import { mountEvolv } from "https://evolv.example.org/v1/projects/gamma/embed/v1/roadmap.js";
  mountEvolv(document.getElementById("evolv-gamma-roadmap"), {});
</script>
```

Para conectar cuentas del consumidor, selecciona **Con sesión** y configura el handler del apartado siguiente. El fragmento incluye `sessionEndpoint: "/session"`. Puedes cambiar la ruta por otra del mismo origen o usar tu propio `getAccessToken` si tu aplicación envía un encabezado CSRF. El componente consulta la sesión del consumidor en cada operación. Un 401 del endpoint invoca `onAuthRequired`, si se configuró. Al cerrar sesión o cambiar de cuenta, desmonta la instancia con `widget.unmount()` antes de montar la siguiente.

Cada vista tiene su propio archivo en `/v1/projects/{project}/embed/v1/`: `feedback.js`, `requests.js`, `kanban.js`, `roadmap.js` y `portal.js`. Para un voto independiente, importa `vote.js` y pasa `{ sessionEndpoint: "/session", requestId }` con el UUID de una solicitud aprobada del proyecto. En el portal público solo aparecen los módulos disponibles para visitantes. La lista muestra el total de votos y los comentarios aprobados. El formulario de feedback aparece al habilitar los envíos anónimos.

Si el navegador bloquea la carga del módulo, comprueba el origen completo del sitio, incluido el puerto, en **Orígenes permitidos**. Si el roadmap carga vacío, comprueba que la entrada esté publicada. Si el intercambio devuelve 401, revisa la sesión del consumidor y la vigencia de la credencial en **Configuración → Credenciales**.

## Conectar el backend

Si el consumidor comparte VPS con Evolv, configura `EVOLV_URL=http://evolv-api:3000` en su backend y el dominio HTTPS público en el `apiUrl` del widget. [Configuración de la red compartida en Dokploy](dokploy.md#backend-consumidor-en-el-mismo-vps)

Usa los paquetes del workspace o instálalos desde archivos creados con pnpm pack después de compilarlos. SDK y widgets se instalan juntos. Solo el backend instala @evolv/server. El siguiente fragmento muestra el cuerpo del handler de sesión del consumidor. requireCurrentAccount y requireSameOrigin representan las funciones propias de ese backend.

```ts
import { exchangeSession } from "@evolv/server";

async function participantSession(request: Request) {
  requireSameOrigin(request);
  const account = await requireCurrentAccount(request);
  const session = await exchangeSession(
    {
      apiUrl: process.env.EVOLV_URL!,
      projectKey: "alpha",
      credential: process.env.EVOLV_CREDENTIAL!,
    },
    account.canonicalId,
  );
  return Response.json(session, { headers: { "Cache-Control": "no-store" } });
}
```

Expón ese handler como POST /session. Comprueba la sesión del consumidor también en renovaciones. Para otros lenguajes, envía POST al intercambio con el bearer privado y el objeto JSON { "subject": "demo-account-1" }. El backend puede reutilizar la sesión de Evolv mientras esté vigente y su propia sesión continúe autorizada. Al salir, invalida la sesión propia y llama a DELETE del proyecto con el bearer del participante.

## Montar con paquetes npm

```js
import { mount } from "@evolv/widgets";

const options = {
  apiUrl: "http://localhost:4099",
  projectKey: "alpha",
  locale: "es",
  theme: { mode: "system", accent: "#236c50" },
  getAccessToken: async () => {
    const response = await fetch("/session", { method: "POST" });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("No se pudo obtener la sesión");
    return (await response.json()).accessToken;
  },
  onAuthRequired: () => document.querySelector("#login").focus(),
};
let widget = mount(document.querySelector("#requests"), options);
// Al cambiar de cuenta o proyecto se destruyen el DOM y las peticiones anteriores.
widget = widget.update(options);
widget.unmount();
```

El componente emite el evento evolv:submitted al crear una solicitud. La lista permite ampliar el detalle con teclado. Para una UI propia importa createClient de @evolv/sdk. Sus métodos config, list, detail, submit, vote, logout y dispose usan la misma API. Las demos en apps/demo incluyen el backend y el montaje ejecutables.

## Configuración y operación local

DATABASE_URL apunta a PostgreSQL. ADMIN_ORIGIN identifica el origen exacto del panel. pnpm run setup escribe ambas variables en .local/runtime.env para el lanzador local. El proyecto empieza con todos los módulos activos, lectura privada y un origen. En Configuración se pueden registrar hasta doce orígenes exactos. La API exige requests para votar. El límite inicial es de 60 escrituras por identidad, minuto y proyecto. Hay además un límite de 300 peticiones por IP y minuto y 10 intentos administrativos por IP y minuto.

Las demos usan cookies de primera parte HttpOnly y SameSite=Strict, y verifican Origin en los POST. Los componentes llaman a Evolv con bearer y credentials: omit. En producción se requieren HTTPS, cookies Secure del consumidor y orígenes exactos. En la CSP del consumidor, autoriza el origen de Evolv en `connect-src` y, si importas el módulo alojado, en `script-src`. Para restringir código inline, lleva el arranque a un archivo propio permitido o añade al script el nonce generado por tu servidor para esa respuesta. Pasa ese mismo valor como `styleNonce` y autorízalo en `style-src` para aplicar los estilos del Shadow DOM. Los ejemplos de autenticación y el launcher están limitados a loopback.

Para detener PostgreSQL local ejecuta `pg_ctl -D .local/postgres -m fast -w stop`. El siguiente setup lo inicia y valida los checksums de migraciones. Para ensayar copias, utiliza pg_dump con formato custom y restaura con pg_restore en una base vacía y separada. Protege los backups como la base original. Antes de un piloto se debe ensayar restauración y migración con el rol de servicio previsto. La exportación y el borrado por proyecto se describen en Datos de participantes.

## Componentes del MVP

Los componentes usan Shadow DOM y el mismo cliente HTTP. Elige la entrada que necesita el consumidor. `mount` sigue montando solicitudes en las integraciones existentes.

| Importación | Función | Vista |
| --- | --- | --- |
| `@evolv/widgets` | `mount` | Solicitudes, detalle, búsqueda, comentarios y voto |
| `@evolv/widgets/feedback` | `mountFeedback` | Informe privado con categoría, título y descripción |
| `@evolv/widgets/vote` | `mountVote` | Voto independiente. Añade `requestId` a las opciones |
| `@evolv/widgets/kanban` | `mountKanban` | Columnas y títulos públicos compartidos, en modo lectura |
| `@evolv/widgets/roadmap` | `mountRoadmap` | Publicaciones agrupadas en Ahora, Después y Más adelante |
| `@evolv/widgets/portal` | `mountPortal` | Navegación entre módulos habilitados. `views` permite elegir y ordenar un subconjunto de `requests`, `feedback`, `kanban` y `roadmap` |

Todas las funciones reciben `(elemento, opciones)` y devuelven `unmount()` y `update(opciones)`. Guarda la nueva instancia que devuelve `update`. Al salir o cambiar de identidad, desmonta el componente y descarta el proveedor de sesión anterior. `locale` admite español e inglés y el tema `light`, `dark` o `system`. El acento y el idioma configurados por proyecto se aplican cuando el consumidor omite su preferencia. El formulario de feedback emite `evolv:feedback` al confirmar un envío. Los eventos carecen de datos de identidad.

El SDK ofrece `feedback`, `comments`, `comment`, `roadmap` y `board`, además de los métodos de solicitudes y votos. `list(offset, { q, tag, moderation, sort })` busca por texto, etiqueta y moderación. `sort` admite `recent` y `votes`. Las listas paginadas del SDK devuelven hasta 25 filas. Para reintentar un envío o comentario conserva su `clientId`.

## Rutas y visibilidad

Consulta los cuerpos, respuestas y errores en `/openapi.json`. En la tabla, **P** representa `/v1/projects/{project}` y **A** representa `/v1/admin/projects/{project}`.

| Operación | Ruta | Autoridad y comportamiento |
| --- | --- | --- |
| Enviar feedback | `POST P/feedback` | Participante, o visitante si se habilita feedback anónimo. El contenido entra en la bandeja privada. |
| Revisar o convertir | `GET A/feedback`, `PUT A/feedback/{id}/state`, `POST A/feedback/{id}/convert` | El lector consulta. El equipo editor elige el texto público de cada conversión. |
| Consultar y comentar | `GET`, `POST P/requests/{id}/comments` | Solicitud aprobada. Para escribir se requiere una sesión de participante. |
| Gestionar solicitud y comentarios | `PUT A/requests/{id}/details`, `GET A/requests/{id}/comments`, `PUT A/comments/{id}/moderation` | Etiquetas, desarrollo, agrupación de duplicados y moderación del comentario. |
| Cambiar moderación | `PUT A/requests/{id}/moderation` | El equipo editor puede aprobar, rechazar o devolver a revisión en cualquier momento. |
| Responder o eliminar | `POST A/requests/{id}/staff-comments`, `DELETE A/requests/{id}` | Solo administradores. Las respuestas son visibles para quien puede acceder a la solicitud. Eliminar conserva las tarjetas de trabajo y desasocia la solicitud. |
| Bloquear envíos | `GET A/request-submission-blocks`, `PUT A/request-submission-blocks/{id}` | Solo administradores. El bloqueo se aplica al sujeto de esa fuente y ese proyecto. |
| Gestionar bloqueos desde la integración | `POST`, `PUT P/request-submission-blocks` | La credencial de integración solo puede consultar o modificar bloqueos de su propia fuente. El consumidor debe autorizar a su administrador antes de hacerlo. |
| Consultar y leer avisos | `GET P/request-notifications`, `PUT P/request-notifications/read` | La sesión de participante solo accede a su bandeja. |
| Operar el tablero | `GET A/board`, `POST A/board/changes` | Instantánea interna. Cada cambio incluye la `version` leída. Un conflicto devuelve 409. `beforeId: null` mueve al final. |
| Consultar el tablero compartido | `GET P/board` | Requiere Kanban y tablero compartido habilitados. Devuelve columnas y el `publicTitle` que el equipo eligió para cada tarjeta visible. |
| Editar y publicar roadmap | `GET`, `POST A/roadmap`, `PUT A/roadmap/{id}`, `PUT A/roadmap/{id}/publication` | Crear guarda un borrador. Editar, publicar o retirar requiere la versión vigente. |
| Leer roadmap | `GET P/roadmap` | Solo publicaciones. La política de lectura define si se necesita sesión. |
| Actividad global | `GET /v1/admin/overview` | Solo proyectos autorizados y módulos activos. Acepta `project`, `module`, `state`, `q`, `limit` y `offset`. |
| Configurar y gestionar acceso | `GET`, `PUT A/settings`, `POST A/members`, `PUT`, `DELETE A/members/{id}`, `POST A/credentials`, `DELETE A/credentials/{id}` | Propietario o administrador del proyecto. Las escrituras incluyen `version`. Para rotar, envía `replace` con el ID de la credencial anterior. |

La configuración inicial exige sesión para participar y leer, revisión de solicitudes y comentarios, y hasta 60 escrituras por identidad y minuto. Los proyectos pueden abrir la lectura, aceptar feedback anónimo, restringir nuevas solicitudes o cambiar la moderación de nuevos envíos. El servidor acepta entre 1 y 120 escrituras por minuto según el proyecto. El feedback también tiene un límite de 30 envíos por IP y minuto. Desactivar un módulo conserva sus registros. Votos y comentarios dependen de solicitudes. Roadmap puede funcionar sin compartir el tablero. Compartir columnas habilita su lectura por la audiencia del proyecto, y una tarjeta necesita un título público escrito explícitamente.

La edición de etiquetas, desarrollo y duplicado usa la `version` de la solicitud administrativa. La revisión de feedback usa la versión de su fila. Para crear un borrador de roadmap se puede enviar un `clientId` estable. Repetirlo con los mismos datos recupera el borrador existente.

Cuando la configuración contiene `requestFeatures: true`, las solicitudes admiten `category` (un identificador que define el consumidor). El listado acepta `mine=true` e `includeRejected=false`. Los campos `category` y `staffComments` se devuelven junto a los datos de la solicitud.

Agrupar duplicados conserva los registros originales y muestra una solicitud principal. Gana la que tiene más votos propios y, en caso de empate, la más antigua. El total del grupo cuenta una vez a cada participante. En una tarjeta vinculada, moverla a **En curso** (o **In progress**) registra el inicio y moverla a la última columna registra la finalización. Los avisos también registran las decisiones de aprobación y rechazo.

Con `requestBoardV2`, `GET P/requests` también filtra por `category` y `development`; los mismos filtros se aplican al detalle. `POST P/moderator-requests` y su detalle requieren la credencial de integración y el sujeto del moderador. El consumidor autoriza previamente a su administrador. Estas rutas incluyen las solicitudes privadas de la fuente de la credencial y las aprobadas del proyecto. En Kanban, **En revisión** (o **In review**) se proyecta como `in_review`.

`GET P/requests/{id}/discussion` combina comentarios de participantes y del equipo. Los moderadores del consumidor usan `POST P/moderator-requests/{id}/discussion` y publican respuestas del equipo en la ruta hermana `/discussion/comments`. Los administradores pueden cambiar un bloqueo con `PUT A/request-comment-blocks/{id}`; las integraciones tienen la ruta equivalente en `P`, limitada a autores de su fuente. El identificador corresponde a un comentario existente. El bloqueo se aplica a la identidad en todo el proyecto y conserva sus comentarios existentes.

### Kanban de sugerencias

Si `GET P/config` devuelve `requestKanban: true`, consulta `GET P/request-kanban?development=in_progress` o usa `client.requestKanban({ development: "in_progress" })`. Publica primero la API. Los consumidores pueden conservar `GET P/requests?development=in_progress` mientras falte la capacidad o si la ruta aún devuelve 404. Respeta las denegaciones de acceso sin reintentar en otra ruta.

La consulta requiere el módulo de solicitudes y una sesión de participante, salvo que se permita lectura pública. Cada elemento de la lista tiene una de estas formas.

- `{ kind: "request", request: Suggestion }` para cada solicitud principal aprobada. Una solicitud vinculada aparece una sola vez, en la etapa de su tarjeta. Una solicitud sin tarjeta conserva su propio estado.
- `{ kind: "card", title: string }` para cada tarjeta independiente con título público, solo si Kanban y tablero compartido están activos. Muestra el título como texto sin acciones. Las tarjetas terminadas o descartadas y sus solicitudes vinculadas se omiten hasta la reapertura.

El parámetro obligatorio `development` acepta `backlog`, `planned`, `in_progress`, `in_review` o `done`. Ideas se proyecta como `backlog`, y las columnas Backlog y Refinamiento como `planned`. La búsqueda `q` considera título y descripción de la solicitud o solo el título público de la tarjeta. Con `category` se omiten las tarjetas independientes. Se ordena por fecha de creación descendente, o por votos y luego por fecha con `sort=votes`. Las tarjetas independientes cuentan como cero votos para ordenar. La paginación `limit` (25 por defecto, máximo 100) y `offset` se aplica al conjunto después de filtrar y ordenar.

## Probar un consumidor nuevo

Demo Gamma es un sitio estático de roadmap público en `examples/demo-gamma`. En el panel crea el proyecto `gamma`, registra `http://localhost:4103` como origen y habilita **Permitir lectura sin sesión**. Crea y publica una entrada. El ejemplo solo necesita la URL pública y el identificador del proyecto.

Desde la raíz, con el entorno compilado, prepara una instalación local del consumidor.

```sh
mkdir -p .local/gamma/packages .local/gamma/site
pnpm --dir packages/sdk pack --out "$PWD/.local/gamma/packages/sdk.tgz"
pnpm --dir packages/widgets pack --out "$PWD/.local/gamma/packages/widgets.tgz"
cp examples/demo-gamma/main.js examples/demo-gamma/index.html .local/gamma/site/
(cd .local/gamma && npm init -y >/dev/null && npm install ./packages/sdk.tgz ./packages/widgets.tgz)
pnpm exec esbuild .local/gamma/site/main.js --bundle --format=esm --outfile=.local/gamma/site/app.js
python3 -m http.server 4103 --bind localhost --directory .local/gamma/site
```

Abre `http://localhost:4103`. Cambia el meta `evolv-api` del sitio si usas otro origen para la API. El recorrido automatizado de Chromium compila este mismo ejemplo desde los tarballs y comprueba que Gamma solo muestra su publicación.

## Datos de participantes

El operador de mantenimiento identifica la cuenta por `project`, `source` y `subject`. Comprueba la identidad de la persona mediante el consumidor. Guarda el selector JSON en un archivo privado y apunta `DATABASE_URL` a la base elegida. Un selector ficticio sería `{"project":"alpha","source":"accounts","subject":"demo-member-1"}`. Para desarrollo, Node puede cargar `.local/runtime.env`.

```sh
node --env-file=.local/runtime.env scripts/participant-data.ts export .local/selector.json .local/export.json
node --env-file=.local/runtime.env scripts/participant-data.ts erase .local/selector.json
```

La exportación crea un archivo nuevo con permisos privados. El borrado retira sesiones, votos, comentarios, feedback e identidad del proyecto. Retira y anonimiza las solicitudes del autor, conservando referencias de trabajo y auditoría. Revisa manualmente el texto editorial seleccionado para tarjetas o publicaciones y los plazos de retención de copias de seguridad. El consumidor controla si esa cuenta puede volver a autenticarse. `pnpm run test:operations` prueba la restauración, exportación y borrado en una copia ficticia aislada.

## Checklist del consumidor

- Registrar proyecto, orígenes exactos, módulos y audiencia. Verificar por separado la lectura pública y los envíos anónimos.
- Guardar la credencial en el backend, resolver el sujeto canónico desde la sesión propia y proteger el intercambio con los controles de esa aplicación.
- Montar los componentes con la URL pública de la API, configurar CSP y probar login, renovación, cambio de usuario y salida.
- Probar envío, moderación y publicación con dos cuentas de proyectos distintos. Verificar el proyecto de los resultados, los totales y las vistas embebidas.
- Ensayar rotación, recuperación desde backup y atención de solicitudes de datos. Revisar el contenido de los paquetes y conservar la configuración específica en el repositorio del consumidor.

## Trabajar con tarjetas desde Codex

En Evolv, abre **Configuración → Codex** como administrador del proyecto.
Guarda la URL remota de Git, tal como aparece en el espacio de trabajo de
Codex Desktop. **Desarrollar con Codex** en el detalle de una tarjeta abre
un chat con el proyecto y el número de tarjeta en el mensaje preparado.

Emite una credencial de Codex para cada instalación. El permiso predeterminado
permite consultar el tablero y el detalle de sus tarjetas. Habilita escritura
si la instalación debe crear o mover tarjetas. Evolv muestra la credencial
una vez. Puedes revocarla desde el mismo panel.

Instala la [skill evolv](../.agents/skills/evolv/SKILL.md) copiando su directorio
completo a `.agents/skills/evolv` en el repositorio consumidor. En la raíz de
ese repositorio, crea un archivo ignorado por Git llamado `.env.evolv.local`,
con permisos 600 y estas variables.

```dotenv
EVOLV_CODEX_ORIGIN=https://evolv.example.org
EVOLV_CODEX_PROJECT=demo-alpha
EVOLV_CODEX_TOKEN=<credencial de Codex>
```

Usa `$evolv desarrolla la tarjeta 42` en Codex o prueba el vínculo con
`node .agents/skills/evolv/scripts/evolv.mjs board`. El CLI requiere Node.js
22.12 o superior y Git. La API usa el prefijo `/v1/codex/projects/{project}`.
Consúltala con el esquema OpenAPI de tu instalación para ver las rutas y sus
campos. Las escrituras requieren la versión vigente del tablero.

### Ideas, refinamiento y desarrollo

**Ideas → Backlog → Refinamiento → En curso → En revisión → Terminado**.

- Crea tus ideas en **Ideas**. Al llevar una sugerencia aprobada al tablero, Evolv propone esa misma columna. Cuando decidas hacerla, define el título, la descripción y las etiquetas en **Backlog**.
- Mueve la tarjeta a **Refinamiento** y elige **Planificar con Codex**. La skill guarda el plan en la tarjeta. Puedes pedirle ajustes en el mismo chat. Cuando el plan esté listo, elige **Aprobar plan y pasar a En curso**.
- En el mismo chat, pide `$evolv desarrolla la tarjeta 42` con su número, o abre **Desarrollar con Codex** desde **En curso**. La skill trabaja con el plan aprobado y guarda el resultado y las pruebas. Ese paso mueve la tarjeta a **En revisión**. Se puede cerrar desde el tablero o, con la entrega verificada, mediante `close <tarjeta> <versión>`. El cliente envía la evidencia a `POST /v1/codex/projects/:project/cards/:number/close` con `{ version, text }`. La operación requiere credencial de escritura y agrega la evidencia al resultado al pasar a **Terminado**. El movimiento a **En curso** registra la aprobación. La ejecución comienza al enviar la tarea a Codex.
- Usa **Descartado** para las ideas o tarjetas que decidas abandonar. Las sugerencias vinculadas allí vuelven a figurar como backlog, sin marcarse como completadas.

En **Editar columna**, la opción **Etapa del flujo** asigna un significado estable a la columna. Puedes cambiar el nombre visible o el orden. La actualización reconoce las columnas existentes **Backlog**, **Refinamiento**, **En curso**, **En revisión**, **Terminado** y **Descartado** y añade **Ideas** cuando ya existe **Refinamiento**. En otros tableros, asigna la etapa de **Refinamiento** para activar la aprobación del plan.

Guardar un cambio de título, descripción o etiquetas invalida el plan anterior. Si ya estaba en desarrollo, devuelve la tarjeta a **Refinamiento** para generar y aprobar un nuevo plan. El plan y el resultado son internos. La credencial de la skill necesita permiso de escritura para guardarlos.
