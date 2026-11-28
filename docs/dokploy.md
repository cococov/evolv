# Desplegar Evolv en Dokploy

El repositorio incluye una imagen multietapa y un servicio Docker Compose. La misma imagen sirve el panel en `/` y la API en `/v1`, y ejecuta la tarea de migración. Las dependencias se instalan con la versión de pnpm fijada en package.json y el lockfile del repositorio.

## Primer despliegue

1. Sube esta versión del repositorio a una rama a la que tenga acceso Dokploy. En tu proyecto de Dokploy crea un servicio **Docker Compose**, selecciona el repositorio y esa rama, y usa `./compose.yaml` desde la raíz. Selecciona el modo Compose y activa **Isolated Deployments**.
2. En **Environment** define las variables de la tabla. Genera las dos contraseñas de PostgreSQL por separado. En el portal de desarrolladores de Discord, abre la aplicación y registra en **OAuth2 → Redirects** la URL exacta `https://evolv.example.org/v1/admin/auth/discord/callback`, adaptada al dominio del panel. Evolv solicita el permiso `identify` y usa PKCE S256 para el intercambio del código. [OAuth2 de Discord](https://docs.discord.com/developers/topics/oauth2) Las contraseñas hexadecimales aleatorias de 32 bytes evitan problemas de interpolación de Compose.
3. Apunta el DNS del dominio al servidor. En **Domains** registra el dominio del panel, el servicio **app**, el puerto de contenedor **3000** y la ruta **/**. Activa HTTPS y el certificado. El origen configurado debe coincidir exactamente con el que abrirás en el navegador.
4. Pulsa **Deploy**. Espera a que `db` esté saludable, `migrate` termine con código 0 y `app` esté saludable. Abre el dominio e pulsa **Continuar con Discord** e inicia sesión con la cuenta vinculada al propietario.
5. La base empieza sin proyectos ni datos de demo. Registra el primero con el endpoint de alta del propietario descrito en la [guía de integración](integration.md). El widget usa el dominio público de Evolv como `apiUrl`. Si el backend consumidor corre en el mismo VPS, puede hacer el intercambio de sesión por la red compartida descrita más abajo.

| Variable | Uso |
| --- | --- |
| ADMIN_ORIGIN | Origen público exacto, por ejemplo `https://evolv.example.org`, sin barra final |
| POSTGRES_PASSWORD | Contraseña del administrador de PostgreSQL. La usan db y migrate. Se inicializa al crear el volumen |
| APP_DB_PASSWORD | Contraseña del rol evolv_app, mínimo 24 caracteres. El migrador configura el rol y la API lo usa para las operaciones de negocio |
| DISCORD_CLIENT_ID | Application ID público de la aplicación OAuth2 de Discord |
| DISCORD_OWNER_ID | ID numérico de Discord del propietario. Se necesita para una instalación nueva y para vincular un propietario anterior. Una vez vinculado, puedes omitirlo |

Al actualizar desde la versión con contraseñas, configura los dos IDs antes de desplegar y guarda un respaldo de la base. La migración vincula la cuenta interna `owner`, conserva proyectos, membresías y auditoría, elimina los hashes de contraseña e invalida las sesiones administrativas anteriores. Puedes retirar `BOOTSTRAP_OWNER_PASSWORD` de la configuración. Para volver a la versión anterior se necesita el respaldo.

Para habilitar otro administrador existente, asigna su ID de Discord a `admins.discord_id` en la fila correspondiente mediante el rol de mantenimiento de PostgreSQL. Sus permisos siguen en `members`. Al cambiar o retirar una vinculación, elimina las sesiones de ese administrador en la misma transacción.

Traefik enruta solo hacia `app:3000`. La configuración de producción confía en un salto de proxy para los límites por IP. Mantén ese puerto sin publicar en el host. El servicio de base de datos carece de puerto publicado en el host. La aplicación se ejecuta con el usuario node y un rol SQL con permisos sobre las tablas de negocio. El migrador aplica los SQL por orden, bajo bloqueo transaccional, y comprueba el checksum de las migraciones anteriores. Su salida con código 0 es normal en cada despliegue. [Dominios de Compose en Dokploy](https://docs.dokploy.com/docs/core/docker-compose/domains) · [Redes aisladas](https://docs.dokploy.com/docs/core/docker-compose/utilities)

## Backend consumidor en el mismo VPS

El widget llama a `https://evolv.example.org` desde el navegador. Para obtener su sesión llama a `/session` en su propia aplicación. El backend valida al usuario y llama a `http://evolv-api:3000` desde Docker con la credencial privada del proyecto. Solo este último tramo utiliza la red compartida. El Compose base se puede seguir desplegando por sí solo.

1. **Crea la red una vez en el VPS**, en el mismo Docker Engine donde Dokploy despliega ambos servicios Compose. Usa una red dedicada por entorno para que el alias resuelva a una sola instancia de Evolv.

   ```sh
   docker network create --driver bridge --internal evolv-integration
   ```

2. **Activa la opción en Evolv.** Conserva `./compose.yaml` como ruta principal, el dominio HTTPS dirigido a `app:3000` y **Isolated Deployments**. En **Advanced → Command**, copia el comando completo que muestra Dokploy y añade `-f deploy/compose.shared.yaml` inmediatamente después del argumento `-f` **y su ruta original**. Conserva el nombre de proyecto de `-p`, la ruta original y los demás argumentos. Por ejemplo, si el proyecto se llama `evolv-demo`, el comando tendría esta forma:

   ```sh
   compose -p evolv-demo -f ./compose.yaml -f deploy/compose.shared.yaml up -d --build --remove-orphans
   ```

   Dokploy antepone `docker` al comando. El segundo archivo añade el alias `evolv-api` a `app` y usa el nombre de proyecto de `-p` para indicar a Traefik la red aislada de Dokploy por la que llegar al dominio público. PostgreSQL y el migrador quedan en las redes propias de Evolv. Conecta únicamente backends de confianza a la red compartida: sus miembros pueden alcanzar el puerto HTTP de la API, que confía en un salto de proxy para los límites por IP. [Comandos personalizados de Dokploy](https://docs.dokploy.com/docs/core/docker-compose#advanced)

3. **Conecta el backend consumidor.** Incorpora este fragmento a su propio Compose, adaptando el nombre `backend` al servicio real. El ejemplo conserva la red `default`; si el servicio ya usa redes con otros nombres, consérvalas y añade `evolv_exchange`. En **Environment** del consumidor configura `EVOLV_CREDENTIAL` con la credencial privada del proyecto. Si elegiste otro nombre de red, define el mismo `EVOLV_SHARED_NETWORK` en ambos despliegues.

   ```yaml
   services:
     backend:
       environment:
         EVOLV_URL: http://evolv-api:3000
         EVOLV_CREDENTIAL: ${EVOLV_CREDENTIAL:?Configura la credencial del proyecto}
       networks:
         - default
         - evolv_exchange

   networks:
     evolv_exchange:
       external: true
       name: ${EVOLV_SHARED_NETWORK:-evolv-integration}
   ```

4. **Configura el widget** con `apiUrl: "https://evolv.example.org"`, el identificador público del proyecto y su proveedor de sesión. Sustituye el dominio de ejemplo por el de Evolv. En el proyecto de Evolv registra como `origin` el origen público de la página que monta el widget, por ejemplo `https://demo.example.org`. Mantén `ADMIN_ORIGIN` apuntando al origen público del panel.

5. **Redespliega Evolv y después el consumidor.** Desde la terminal del contenedor backend verifica la ruta privada. Este ejemplo usa Node con `fetch` y no requiere credenciales:

   ```sh
   node -e "fetch(process.env.EVOLV_URL + '/healthz').then(async r => { console.log(r.status, await r.text()); process.exitCode = r.ok ? 0 : 1 })"
   ```

   Si el propio backend consumidor también recibe tráfico de Traefik, comprueba que su etiqueta `traefik.docker.network` apunta a la red de entrada de ese consumidor. [Selección de red en Traefik](https://doc.traefik.io/traefik/reference/routing-configuration/other-providers/docker/#specific-provider-options)

   Espera `200 {"ready":true}`. En el VPS, `docker network inspect evolv-integration --format '{{range .Containers}}{{println .Name}}{{end}}'` permite comprobar que solo aparecen la aplicación Evolv y los backends previstos. En el navegador abre el widget, inicia sesión y verifica en la pestaña de red que las llamadas a `/v1/projects/…` usan el dominio HTTPS público. [Redes externas de Docker Compose](https://docs.docker.com/compose/how-tos/networking/#use-an-existing-external-network)

## Actualizar y conservar datos

Conserva el proyecto Compose y su volumen nombrado `postgres-data` entre despliegues. Haz y prueba una copia de PostgreSQL antes de actualizar el esquema. Desde una consola con el CLI y el contexto del proyecto Compose puedes usar `docker compose exec -T db pg_dump -U postgres -d evolv -Fc > evolv.dump`; guarda el dump fuera del repositorio con permisos privados. Para restaurar, usa una base vacía separada con `pg_restore` y vuelve a ejecutar el migrador para configurar el rol del servicio. Para restaurar antes de que exista ese rol usa las opciones `--no-owner --no-acl`. La eliminación del volumen borra los datos.

Los cambios de dominio requieren actualizar ADMIN_ORIGIN y redesplegar. Al rotar POSTGRES_PASSWORD en un volumen existente, cambia también la contraseña del rol postgres en PostgreSQL. La variable de inicialización de la imagen por sí sola solo afecta a volúmenes nuevos.

## Probar con Docker local

Necesitas Docker Engine y el plugin Compose v2 o posterior. Desde la raíz:

```sh
cp -n .env.example .env
# Completa los dos IDs de Discord y las dos contraseñas en .env y conserva ADMIN_ORIGIN=http://localhost:3000.
docker compose -f compose.yaml -f deploy/compose.local.yaml up --build --wait
```

Abre [el panel local](http://localhost:3000). La configuración adicional publica el puerto solo en loopback y desactiva la confianza en cabeceras de proxy. Para detenerlo conservando la base:

```sh
docker compose -f compose.yaml -f deploy/compose.local.yaml down
```

La prueba `bash tests/compose-smoke.sh` construye las imágenes, comprueba la redirección a Discord y la creación de un proyecto con una sesión de prueba, recrea los contenedores y comprueba los datos persistidos. En el segundo arranque también verifica el intercambio autenticado desde un contenedor conectado solo a la red compartida. Al terminar elimina la red y el volumen de prueba.
