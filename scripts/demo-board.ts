import type { PoolClient } from "pg";
const alpha = [
  [
    0,
    "Definir los filtros de búsqueda",
    "Elegir qué campos se pueden combinar al buscar una solicitud.",
    "medium",
    "Vera Luna",
  ],
  [
    0,
    "Exportar una vista guardada",
    "Conservar el orden y los filtros en el archivo descargado.",
    "low",
    null,
  ],
  [
    1,
    "Diseñar el detalle de una solicitud",
    "Reunir el contexto, los votos y la actividad en una sola vista.",
    "high",
    "Nora Vega",
  ],
  [
    1,
    "Recordar el último proyecto",
    "Volver al proyecto seleccionado al abrir el panel.",
    "medium",
    "Leo Prado",
  ],
  [
    2,
    "Revisar la navegación por teclado",
    "Comprobar el foco al abrir una tarjeta y al cerrar su detalle.",
    "high",
    "Vera Luna",
  ],
  [
    3,
    "Unificar los estados de moderación",
    "Usar los mismos nombres en el panel y el formulario.",
    "low",
    "Leo Prado",
  ],
  [
    3,
    "Simplificar el formulario de envío",
    "Agrupar el título y la descripción en un único paso.",
    "medium",
    "Nora Vega",
  ],
] as const;
const beta = [
  [
    0,
    "Organizar las colecciones",
    "Agrupar las vistas que comparten un mismo tema.",
    "medium",
    null,
  ],
  [
    1,
    "Preparar el catálogo inicial",
    "Elegir las colecciones de la primera entrega.",
    "high",
    "Nora Vega",
  ],
  [3, "Definir la navegación del catálogo", "", "low", "Vera Luna"],
] as const;
export async function seedDemoBoard(db: PoolClient, project: "alpha" | "beta") {
  const cards = project === "alpha" ? alpha : beta;
  const fresh = await db.query(
    "UPDATE projects SET board_version=1,next_card_number=$2 WHERE key=$1 AND board_version=0",
    [project, cards.length + 1],
  );
  if (!fresh.rowCount) return;
  for (const name of new Set(cards.map((c) => c[4]).filter(Boolean))) {
    await db.query(
      "INSERT INTO admins(login) VALUES($1) ON CONFLICT DO NOTHING",
      [name],
    );
    await db.query(
      "INSERT INTO members SELECT $1,id,'collaborator' FROM admins WHERE login=$2 AND discord_id IS NULL AND NOT owner ON CONFLICT DO NOTHING",
      [project, name],
    );
  }
  for (const [
    i,
    [position, title, description, priority, name],
  ] of cards.entries()) {
    await db.query(
      `INSERT INTO board_cards(project,column_id,position,number,title,description,priority,assignee)
      SELECT c.project,c.id,$3,$3,$4,$5,$6,(SELECT m.admin FROM members m JOIN admins a ON a.id=m.admin WHERE m.project=c.project AND a.login=$7)
      FROM board_columns c WHERE c.project=$1 AND c.position=$2`,
      [project, position, i + 1, title, description, priority, name],
    );
  }
}
