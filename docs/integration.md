# Integrar solicitudes y votación

## Registrar un proyecto

Un propietario autenticado usa `POST /v1/admin/projects` con `key`, `name` y `origin` exacto. La respuesta 201 contiene el identificador y una credencial aleatoria que se entrega una vez. Guarda esa credencial directamente en el almacén privado del backend consumidor. El panel de fase 1 permite seleccionar proyectos y moderar. El alta se realiza mediante HTTP. El bootstrap ya registra las dos demos.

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

## Montar la interfaz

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

DATABASE_URL apunta a PostgreSQL. ADMIN_ORIGIN identifica el origen exacto del panel. pnpm run setup escribe ambas variables en .local/runtime.env para el lanzador local. El proyecto empieza con requests y voting activos, lectura privada y un único origen registrado. La API exige requests para votar. Una identidad admite hasta 60 escrituras de participación por minuto y proyecto. Hay además un límite de 300 peticiones por IP y minuto y 10 intentos administrativos por IP y minuto.

Las demos usan cookies de primera parte HttpOnly y SameSite=Strict, y verifican Origin en los POST. Los componentes llaman a Evolv con bearer y credentials: omit. En producción se requieren HTTPS, cookies Secure del consumidor y orígenes exactos. En CSP del consumidor permite el origen Evolv en connect-src, el bundle servido por el consumidor en script-src y los estilos del widget según su política de style-src. El estilo inline del Shadow DOM requerirá adaptación para políticas estrictas con nonce. Los ejemplos de autenticación y el launcher están limitados a loopback.

Para detener PostgreSQL local ejecuta `pg_ctl -D .local/postgres -m fast -w stop`. El siguiente setup lo inicia y valida los checksums de migraciones. Para ensayar copias, utiliza pg_dump con formato custom y restaura con pg_restore en una base vacía y separada. Protege los backups como la base original. Antes de un piloto se debe ensayar restauración y migración con el rol de servicio previsto. El procedimiento de privacidad previsto exportará por identidad y proyecto, eliminará sesiones y votos del sujeto, y anonimizará su contenido conservado y referencias de auditoría. La automatización de esas operaciones queda para fase 4.
