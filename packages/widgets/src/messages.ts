const catalog: Record<string, [string, string]> = {
  "El envío ya existe.": [
    "This submission already exists.",
    "Este envio já existe.",
  ],
  "El comentario ya existe.": [
    "This comment already exists.",
    "Este comentário já existe.",
  ],
  "Solicitud no disponible.": [
    "Request unavailable.",
    "Solicitação indisponível.",
  ],

  Solicitudes: ["Requests", "Solicitações"],
  "Nueva solicitud": ["New request", "Nova solicitação"],
  Título: ["Title", "Título"],
  Descripción: ["Description", "Descrição"],
  "Enviar a revisión": ["Submit for review", "Enviar para revisão"],
  "En revisión": ["Pending review", "Em revisão"],
  Aprobada: ["Approved", "Aprovada"],
  Rechazada: ["Rejected", "Rejeitada"],
  Votar: ["Vote", "Votar"],
  "Retirar voto": ["Remove vote", "Retirar voto"],
  "Todavía no hay solicitudes.": [
    "No requests yet.",
    "Ainda não há solicitações.",
  ],
  "Solicitud enviada": ["Request submitted", "Solicitação enviada"],
  Anterior: ["Previous", "Anterior"],
  Siguiente: ["Next", "Próxima"],
  "Cargando…": ["Loading…", "Carregando…"],
  Actualizar: ["Refresh", "Atualizar"],
  Todos: ["All", "Todos"],
  "Buscar solicitudes": ["Search requests", "Buscar solicitações"],
  Etiqueta: ["Tag", "Etiqueta"],
  Moderación: ["Moderation", "Moderação"],
  Buscar: ["Search", "Buscar"],
  Pendiente: ["Backlog", "Pendiente"],
  Planificada: ["Planned", "Planificada"],
  "En desarrollo": ["In progress", "En desarrollo"],
  Terminada: ["Done", "Terminada"],
  "Publicada en el roadmap": [
    "Published on the roadmap",
    "Publicada en el roadmap",
  ],
  "Solicitud duplicada": ["Duplicate request", "Solicitud duplicada"],
  "Solicitudes deshabilitadas": [
    "Requests disabled",
    "Solicitações desativadas",
  ],
  "Enviar comentario": ["Submit comment", "Enviar comentário"],
  "Más comentarios": ["More comments", "Mais comentários"],
  Rechazado: ["Rejected", "Rejeitado"],
  Comentario: ["Comment", "Comentário"],
  "Comentario enviado": ["Comment submitted", "Comentario enviado"],
  Comentarios: ["Comments", "Comentários"],
  Reintentar: ["Retry", "Tentar novamente"],
  "El tablero es privado.": [
    "This board is private.",
    "El tablero es privado.",
  ],
  Tablero: ["Board", "Quadro"],
  "Sin tarjetas": ["No cards", "Sem cartões"],
  "Votación deshabilitada": ["Voting disabled", "Votación deshabilitada"],
  "Inicia sesión para enviar feedback.": [
    "Sign in to send feedback.",
    "Entre para enviar feedback.",
  ],
  voto: ["vote", "voto"],
  votos: ["votes", "votos"],
  "Session unavailable": ["Session unavailable", "Sessão indisponível"],
  "Feedback deshabilitado": ["Feedback disabled", "Feedback deshabilitado"],
  "Enviar feedback": ["Send feedback", "Enviar feedback"],
  Problema: ["Problem", "Problema"],
  Mejora: ["Improvement", "Melhoria"],
  Categoría: ["Category", "Categoria"],
  "Título del feedback": ["Feedback title", "Título do feedback"],
  "Descripción del feedback": ["Feedback description", "Descrição do feedback"],
  "Feedback privado": ["Private feedback", "Feedback privado"],
  "Feedback enviado": ["Feedback sent", "Feedback enviado"],
  "Roadmap deshabilitado": ["Roadmap disabled", "Roadmap deshabilitado"],
  Ahora: ["Now", "Agora"],
  Después: ["Next", "A seguir"],
  "Más adelante": ["Later", "Mais tarde"],
  "Ver más": ["Show more", "Ver mais"],
  "Todavía no hay publicaciones.": [
    "Nothing published yet.",
    "Todavía no hay publicaciones.",
  ],
  "Sin módulos disponibles": [
    "No modules available",
    "Sin módulos disponibles",
  ],
};
export function message(locale: string, key: string) {
  if (locale === "es") return key;
  return catalog[key]?.[locale === "en" ? 0 : 1] ?? key;
}
const errors: Record<string, string> = {
  "Session unavailable": "No se pudo obtener la sesión.",
  "Admin session required": "Inicia sesión.",
  "Participant session required": "Inicia sesión para continuar.",
  "Participation limit reached":
    "Alcanzaste el límite de acciones. Vuelve a intentarlo en un minuto.",
  "Module disabled": "Módulo deshabilitado.",
  "Invalid input": "Revisa los campos del formulario.",
  "Request unavailable": "Solicitud no disponible.",
  "Project unavailable": "Proyecto no disponible.",
  "Origin denied": "Origen no permitido.",
  "Internal error": "Error interno.",
  "Submission key reused": "El envío ya existe.",
};
export function errorMessage(locale: string, error: unknown) {
  const value = error instanceof Error ? error.message : String(error);
  if (locale === "en") return message(locale, value);
  return errors[value] ?? value;
}
