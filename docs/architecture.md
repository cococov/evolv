# Arquitectura y decisiones

## ADR 001 · Monolito modular

El diagnóstico inicial encontró README, licencia MIT y reglas de exclusión, sin código ni dependencias que migrar. Adoptamos un workspace pnpm con TypeScript. Fastify ejecuta las validaciones JSON Schema, controla el tamaño de las peticiones y genera OpenAPI mediante su plugin. PostgreSQL aporta transacciones, claves compuestas y unicidad bajo concurrencia. React se limita al panel. El servidor HTTP de cada demo representa al backend de un consumidor independiente. El lanzador local reúne los cuatro listeners en un proceso por comodidad.

## ADR 002 · Autoridades e identidad

Usamos identificadores de sesión opacos aleatorios de 256 bits. El servidor verifica el hash, la tabla que corresponde a la autoridad, la expiración y el proyecto en cada operación protegida. Las claves de integración solo autorizan el intercambio. Su fuente de identidad se registra en el servidor. La tabla de participantes usa la clave natural (proyecto, fuente, sujeto) y un UUID interno. Un consumidor que permite dos métodos de login debe resolver ambos al mismo identificador canónico en su backend. Dos cuentas con el mismo correo siguen siendo dos identidades.

El participante caduca a los diez minutos y el administrador a la hora. Renovar requiere otra llamada desde una sesión vigente del consumidor. El cierre de sesión elimina la sesión opaca correspondiente. Revocar una integración en la base bloquea desde la siguiente verificación las sesiones que emitió. Una operación ya autorizada puede terminar. El panel usa el flujo de código de Discord con PKCE S256, el permiso `identify` y un estado de un solo uso ligado al navegador que caduca a los diez minutos. El servidor consulta el ID estable de la cuenta y busca su vinculación administrativa en PostgreSQL. Guarda únicamente el hash de la sesión de Evolv. El navegador recibe una cookie HttpOnly, Secure en HTTPS, que permanece al recargar.

| Autoridad                 | Permisos del MVP                                                       |
| ------------------------- | -------------------------------------------------------------------------------- |
| Propietario               | Crea y configura proyectos y administra su contenido                                 |
| Administrador de proyecto | Gestiona configuración, accesos y contenido de sus proyectos                                    |
| Colaborador               | Gestiona contenido en sus proyectos                                               |
| Lector                    | Consulta bandejas, tableros, publicaciones y actividad de sus proyectos                         |
| Integración               | Intercambia una identidad de su propio proyecto                                  |
| Participante              | Propone, consulta lo aprobado y sus propios envíos, establece y retira su voto   |
| Visitante                 | Lee contenido publicado según la política de lectura y puede enviar feedback anónimo si se habilita |

El administrador de proyecto gestiona miembros, integración y configuración. El colaborador gestiona contenido. La lista central parte de la identidad administrativa y las membresías. Cada acción sobre recursos exige un proyecto explícito. Una sesión de otro proyecto se rechaza incluso cuando se habilita la lectura pública.

## ADR 003 · Persistencia y visibilidad

Las migraciones en `db/` definen el modelo vigente. Proyectos poseen integraciones, identidades, solicitudes, votos, límites de participación, membresías y auditoría. Las columnas de configuración de proyectos cubren solicitudes, votación, origen y lectura. El índice de cola combina proyecto, moderación y fecha. La clave primaria de votos sirve al conteo por solicitud. No se mantiene un contador separado. La decisión de moderación y su registro de auditoría se confirman en la misma transacción. Un segundo moderador que decide otra cosa recibe HTTP 409.

Cada relación de participantes, solicitudes y votos incluye el proyecto en la clave foránea. Las consultas aplican alcance y visibilidad antes de paginar. El API público proyecta los campos declarados y excluye sujetos externos y votantes. La aplicación usa un rol de producción con permisos sobre tablas de negocio. La incorporación de RLS requiere definir y validar un contexto de proyecto por transacción. En esta fase no hay caché compartida.

Entidades del producto

| Entidades                          | Relaciones e invariantes                                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feedback y comentarios             | Feedback privado con autor opcional bajo política explícita. Comentario ligado a solicitud e identidad del mismo proyecto, visible según moderación propia y del padre |
| Conversión, duplicados y etiquetas | Una conversión guarda el vínculo a una nueva solicitud con texto público seleccionado. El duplicado apunta a una principal del mismo proyecto, sin trasladar votos     |
| Tablero, columna y tarjeta         | Claves compuestas por proyecto y tablero. Posición persistente por columna, versión para concurrencia y responsable con membresía del proyecto                         |
| Roadmap                            | Publicación con título, texto, horizonte y visibilidad propios. Relaciones opcionales con tarjeta o solicitud del mismo proyecto                                       |
| Configuración                      | La configuración tipada por proyecto define módulos, políticas, apariencia y límites. Los módulos deshabilitados conservan sus datos                                        |

Las solicitudes aprobadas pueden seguir en backlog. La aprobación autoriza la exposición a la audiencia del proyecto. El estado de desarrollo evoluciona por separado. El roadmap tiene su propia acción de publicación.

### Imágenes privadas de tarjetas

En el editor de descripción o de plan, elige **Insertar imagen** o pega una captura. Escribe su texto alternativo y pulsa **Subir imagen**. El Markdown guarda una referencia interna y permite modificar el texto alternativo después. En la vista previa, abre la imagen con Enter y vuelve con Escape. Las imágenes externas solo muestran el texto alternativo.

El panel envía archivos PNG, JPEG o WebP de hasta 5 MiB, 16 megapíxeles y 8192 píxeles por lado. La API valida y decodifica la imagen estática y guarda una copia WebP sin metadatos, con las dimensiones y un UUID en PostgreSQL. La copia de seguridad de la base incluye estas imágenes. El límite de JSON sigue siendo 16 KiB.

Hasta guardar, solo puede leer o asociar la imagen quien la cargó desde el panel, dentro del mismo proyecto, campo y tarjeta si ya existe. Los borradores caducan a las 24 horas y un proceso de la API elimina los vencidos cada hora. Al guardar, la asociación y la eliminación de imágenes que pierden su última referencia comparten la transacción del tablero. Las imágenes guardadas requieren acceso de lectura al proyecto y Kanban habilitado. Una credencial de Codex puede conservar referencias válidas de la misma tarjeta y campo, pero no leer archivos ni incorporar cargas temporales. Los resultados y el título compartido no admiten referencias internas.

## ADR 004 · Contratos y componentes

Los esquemas TypeBox alimentan validación, serialización, tipos inferidos de solicitudes y OpenAPI. El SDK usa fetch sin dependencia de React, ORM o librerías de servidor. Un Web Component montado desde un módulo ES encapsula el formulario, lista, detalle y voto en Shadow DOM. El consumidor puede utilizar HTTP directamente. Los demás módulos tienen entradas visuales separadas para mantener la carga selectiva. Se posponen wrappers de framework, servicios separados y transporte en tiempo real.

## ADR 005 · Tablero y publicación

Cada proyecto tiene un tablero. PostgreSQL crea sus cuatro columnas iniciales al registrar el proyecto y la migración inicializa también los proyectos existentes. Cada tarjeta tiene un número estable dentro del proyecto, orden de columna, prioridad, etiquetas y una membresía opcional. Las escrituras bloquean la fila del proyecto y comparan `board_version`. Una versión obsoleta recibe 409. Mover una tarjeta, reordenar el destino, registrar auditoría y avanzar la versión forman una transacción. Quitar un miembro deja sus tarjetas sin responsable. Los lectores pueden abrir los detalles.

El título público de una tarjeta se escribe por separado. Compartir el tablero habilita una proyección con los nombres de columna y los títulos públicos elegidos. El roadmap guarda su propio título, descripción y horizonte. Una publicación puede relacionarse con una solicitud o una tarjeta del proyecto. Para editar texto ya publicado, primero se retira la publicación. La audiencia ve el texto publicado y el horizonte. Las notas, prioridades, responsables y etiquetas del tablero son internos.

### Dependencias y confirmación de despliegue

En el detalle de una tarjeta, abre **Requisitos y dependientes** y busca otra tarjeta del mismo proyecto por número o título. Puedes combinar varios requisitos, incluso uno de cada tipo sobre la misma tarjeta. El servidor rechaza repeticiones del mismo tipo, autorreferencias y ciclos que mezclen ambos tipos. Para eliminar una tarjeta que otras necesitan, quita antes esos vínculos.

- **Desarrollo** exige que el requisito esté en `done`, incluso si ya está archivado. Al reabrirlo o descartarlo, vuelven a quedar pendientes los vínculos de desarrollo de toda la cadena. Evolv comprueba esta condición al entrar en desarrollo, revisión o terminado, incluidos los saltos entre etapas.
- **Despliegue** exige una revisión publicada y confirmada. Evolv permite avanzar en el tablero antes de publicar. La confirmación permanece al pasar de revisión a terminado. Reabrir, descartar, cambiar el alcance o modificar los requisitos de una tarjeta invalida su confirmación.

En la API administrativa, `card.create` y `card.update` aceptan `requirements` como lista completa de objetos con `id` de tarjeta y `kind` igual a `development` o `deployment`. Omitir la lista conserva los vínculos y enviar `[]` los elimina. La versión se valida antes de modificar el grafo. Las lecturas privadas de Codex devuelven `requirements` y `dependents` por número de tarjeta, con el tipo y el estado `pending` del vínculo. La proyección pública excluye las relaciones y la revisión desplegada.

#### Integrar el control en el pipeline del consumidor

Configura la credencial de Codex del proyecto en el archivo privado `.env.evolv.local` del checkout. El script de la skill está en `.agents/skills/evolv/scripts/evolv.mjs`. Antes de publicar una tarjeta en revisión o terminada, ejecuta la comprobación y detén el pipeline ante cualquier error.

```sh
set -eu
cli=.agents/skills/evolv/scripts/evolv.mjs
check=$(node "$cli" deploy-check DEMO-ALPHA-42)
version=$(node -p 'JSON.parse(process.argv[1]).version' "$check")
```

Tras publicar y verificar la revisión exacta, usa la versión devuelta por la comprobación para registrar el éxito. El siguiente ejemplo supone que el pipeline desplegó el commit del checkout.

```sh
node "$cli" deployed DEMO-ALPHA-42 "$version" "$(git rev-parse HEAD)"
```

El primer comando consulta `GET /v1/codex/projects/:project/cards/:number/deploy-check`. El segundo exige escritura y envía `version` y `revision` a `POST /v1/codex/projects/:project/cards/:number/deployed`. El servidor revalida los requisitos y registra la confirmación en auditoría. Si devuelve 409, compara los cambios del tablero con la revisión realmente publicada antes de confirmar. El pipeline externo es responsable de verificar la publicación y de detenerse si la comprobación falla.

## ADR 006 · Feedback, solicitudes y administración

El feedback es privado para el equipo. La conversión crea una solicitud aprobada con título y descripción seleccionados por el moderador. Una clave foránea y un vínculo único impiden conversiones dobles y cruces de proyecto. Los comentarios visibles requieren una solicitud aprobada y moderación propia. Un participante también puede ver sus propios comentarios pendientes o rechazados. Los duplicados apuntan a una principal aprobada y conservan sus votos originales. Las búsquedas filtran por audiencia antes de paginar. La vista global agrega únicamente módulos habilitados en los proyectos autorizados.

El propietario crea proyectos. El propietario y el administrador del proyecto configuran políticas, orígenes, miembros y credenciales. El colaborador modera y edita contenido. El lector consulta contenido interno. La pertenencia a un proyecto se valida en el servidor en cada operación. Cambiar la configuración requiere su versión vigente. Cada credencial tiene un identificador público de gestión y un digest privado. Rotar conserva la fuente de identidad del consumidor e invalida las sesiones emitidas por la credencial anterior desde su siguiente verificación.
