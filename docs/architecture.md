# Arquitectura y decisiones

## ADR 001 · Monolito modular

El diagnóstico inicial encontró README, licencia MIT y reglas de exclusión, sin código ni dependencias que migrar. Adoptamos un workspace pnpm con TypeScript. Fastify ejecuta las validaciones JSON Schema, controla el tamaño de las peticiones y genera OpenAPI mediante su plugin. PostgreSQL aporta transacciones, claves compuestas y unicidad bajo concurrencia. React se limita al panel. El servidor HTTP de cada demo representa al backend de un consumidor independiente. El lanzador local reúne los cuatro listeners en un proceso por comodidad.

## ADR 002 · Autoridades e identidad

Usamos identificadores de sesión opacos aleatorios de 256 bits. El servidor verifica el hash, la tabla que corresponde a la autoridad, la expiración y el proyecto en cada operación protegida. Las claves de integración solo autorizan el intercambio. Su fuente de identidad se registra en el servidor. La tabla de participantes usa la clave natural (proyecto, fuente, sujeto) y un UUID interno. Un consumidor que permite dos métodos de login debe resolver ambos al mismo identificador canónico en su backend. Dos cuentas con el mismo correo siguen siendo dos identidades.

El participante caduca a los diez minutos y el administrador a la hora. Renovar requiere otra llamada desde una sesión vigente del consumidor. El cierre de sesión elimina la sesión opaca correspondiente. Revocar una integración en la base bloquea desde la siguiente verificación las sesiones que emitió. Una operación ya autorizada puede terminar. El panel usa el flujo de código de Discord con PKCE S256, el permiso `identify` y un estado de un solo uso ligado al navegador que caduca a los diez minutos. El servidor consulta el ID estable de la cuenta y busca su vinculación administrativa en PostgreSQL. Guarda únicamente el hash de la sesión de Evolv. El navegador recibe una cookie HttpOnly, Secure en HTTPS, que permanece al recargar.

| Autoridad                 | Alcance efectivo en fase 1                                                       |
| ------------------------- | -------------------------------------------------------------------------------- |
| Propietario               | Crea proyectos y consulta o modera en cualquiera                                 |
| Administrador de proyecto | Consulta y modera únicamente en sus proyectos                                    |
| Colaborador               | Consulta y modera en sus proyectos                                               |
| Lector                    | Consulta solicitudes, estados y totales en sus proyectos                         |
| Integración               | Intercambia una identidad de su propio proyecto                                  |
| Participante              | Propone, consulta lo aprobado y sus propios envíos, establece y retira su voto   |
| Visitante                 | Lee configuración pública y solicitudes aprobadas si se habilita lectura pública |

En fase 3 el administrador de proyecto también gestionará miembros, integración y configuración. El colaborador seguirá restringido a contenido. La lista central parte de la identidad administrativa y las membresías. Cada acción sobre recursos exige un proyecto explícito. Una sesión de otro proyecto se rechaza incluso cuando se habilita la lectura pública.

## ADR 003 · Persistencia y visibilidad

Las migraciones en `db/` definen el modelo vigente. Proyectos poseen integraciones, identidades, solicitudes, votos, límites de participación, membresías y auditoría. Las columnas de configuración de proyectos cubren solicitudes, votación, origen y lectura. El índice de cola combina proyecto, moderación y fecha. La clave primaria de votos sirve al conteo por solicitud. No se mantiene un contador separado. La decisión de moderación y su registro de auditoría se confirman en la misma transacción. Un segundo moderador que decide otra cosa recibe HTTP 409.

Cada relación de participantes, solicitudes y votos incluye el proyecto en la clave foránea. Las consultas aplican alcance y visibilidad antes de paginar. El API público proyecta los campos declarados y excluye sujetos externos y votantes. Se pospone RLS hasta contar con un rol de aplicación de producción y contexto transaccional verificado. En esta fase no hay caché compartida ni trabajos asíncronos.

Modelo propuesto para la fase 2, en orden de dependencia:

| Entidades                          | Relaciones e invariantes previstas                                                                                                                                     |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feedback y comentarios             | Feedback privado con autor opcional bajo política explícita. Comentario ligado a solicitud e identidad del mismo proyecto, visible según moderación propia y del padre |
| Conversión, duplicados y etiquetas | Una conversión guarda el vínculo a una nueva solicitud con texto público seleccionado. El duplicado apunta a una principal del mismo proyecto, sin trasladar votos     |
| Tablero, columna y tarjeta         | Claves compuestas por proyecto y tablero. Posición persistente por columna, versión para concurrencia y responsable con membresía del proyecto                         |
| Roadmap                            | Publicación con título, texto, horizonte y visibilidad propios. Relaciones opcionales con tarjeta o solicitud del mismo proyecto                                       |
| Configuración                      | Ampliar la configuración tipada por módulo para políticas, apariencia y límites. Los módulos deshabilitados conservan sus datos                                        |

Las solicitudes aprobadas pueden seguir en backlog. La aprobación autoriza la exposición a la audiencia del proyecto. El estado de desarrollo evoluciona por separado. Roadmap tendrá su propia acción de publicación.

## ADR 004 · Contratos y componentes

Los esquemas TypeBox alimentan validación, serialización, tipos inferidos de solicitudes y OpenAPI. El SDK usa fetch sin dependencia de React, ORM o librerías de servidor. Un Web Component montado desde un módulo ES encapsula el formulario, lista, detalle y voto en Shadow DOM. El consumidor puede utilizar HTTP directamente. Los demás módulos tendrán entradas visuales separadas para mantener la carga selectiva. Se posponen wrappers de framework, servicios separados y transporte en tiempo real.
