# Estado del MVP

| Fase | Entrega en el repositorio | Verificación reproducible |
| --- | --- | --- |
| 0 · Contratos | Monolito TypeScript, PostgreSQL, autoridades independientes y relaciones compuestas por proyecto. Contratos HTTP disponibles en `/openapi.json`. | `pnpm run build` y `pnpm run check` |
| 1 · Primera integración | Discord para el panel, sesiones de participante emitidas por el backend consumidor, solicitudes, moderación y votos. Alpha usa contraseña y Beta un código de un solo uso. | `pnpm test` y `pnpm run test:browser` |
| 2 · Producto | Feedback privado, conversión con texto elegido, comentarios moderados, búsqueda, etiquetas, duplicados, tablero, roadmap y vista global. Portal y componentes independientes. | Pruebas de API en PostgreSQL y recorrido de Alpha en Chromium, desde el informe privado hasta la publicación. |
| 3 · Configuración y calidad | Configuración, membresías, rotación y revocación por proyecto. Panel ES/EN, temas según el sistema, alternativa al arrastre y control de versión. | Las pruebas cubren permisos, concurrencia, cambio de proyecto, escritorio, móvil, teclado, idioma y modo oscuro. |
| 4 · Preparación del piloto | Migraciones, Compose, exportación y borrado por identidad, restauración en una base separada y guía de integración. El panel genera HTML por proyecto. Demo Gamma monta el roadmap desde el paquete y desde el módulo alojado. | `pnpm run verify`, `pnpm run test:operations`, `pnpm run test:browser` y `bash tests/compose-smoke.sh`. |

## Antes de un piloto real

El operador elige el dominio, registra el redirect de Discord, configura secretos, prueba la restauración en su infraestructura y fija retención y respaldo. La integración del consumidor real pertenece a su propio repositorio. El [checklist de integración](integration.md#checklist-del-consumidor) cubre autenticación, configuración y pruebas de aceptación.

Chromium comprueba el movimiento por arrastre y el cambio de columna con teclado en una ventana de 390 px. Axe evalúa el tablero claro, el detalle móvil, el tablero oscuro en inglés, el roadmap embebido y la configuración de integración. Chromium también comprueba los estilos del portal con una CSP que exige nonce. El editor ofrece controles de columna y posición que se pueden activar con un solo puntero. [Criterio WCAG sobre movimientos de arrastre](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements)

Las pruebas funcionales cubren los recorridos principales. Una certificación completa de accesibilidad, pruebas con lectores de pantalla reales y mediciones de capacidad con el volumen del piloto requieren evaluaciones propias. El tablero carga una instantánea completa del proyecto. Las listas de solicitudes, feedback, comentarios, roadmap y actividad se paginan.

Adjuntos, webhooks, notificaciones externas, facturación, tiempo real avanzado y multiorganización quedan para versiones posteriores. Los futuros eventos deben incluir proyecto y proyección autorizada.
