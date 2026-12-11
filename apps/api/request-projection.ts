// Shared by /requests and the request side of the Kanban. $2 is the viewer.
export const listFields = `r.id,r.project,r.title,r.description,r.moderation,r.development,r.tags,r.duplicate_of AS "duplicateOf",r.created,r.category,
 coalesce((SELECT json_agg(json_build_object('id',c.id,'body',c.body) ORDER BY c.created,c.id)
   FROM request_staff_comments c WHERE (c.project,c.request_id)=(r.project,r.id)), '[]') AS "staffComments",
 EXISTS(SELECT FROM roadmap_entries e JOIN projects p ON p.key=e.project WHERE p.roadmap AND e.published AND (e.project,e.request_id)=(r.project,r.id)) AS "onRoadmap",
 (SELECT count(DISTINCT v.identity)::int FROM votes v JOIN requests member ON (member.project,member.id)=(v.project,v.request)
   WHERE member.project=r.project AND coalesce(member.duplicate_of,member.id)=coalesce(r.duplicate_of,r.id)) AS votes,
 EXISTS(SELECT FROM votes v JOIN requests member ON (member.project,member.id)=(v.project,v.request)
   WHERE member.project=r.project AND coalesce(member.duplicate_of,member.id)=coalesce(r.duplicate_of,r.id) AND v.identity=$2) AS voted`;
