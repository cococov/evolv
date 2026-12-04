import { readFile, writeFile } from "node:fs/promises";
import { transaction, pool } from "../apps/api/db.ts";

// Maintenance-only command. Select the account from a private file, never from browser input.
const [operation, selectorPath, outputPath] = process.argv.slice(2);
try {
  if (
    !process.env.DATABASE_URL ||
    !selectorPath ||
    !["export", "erase"].includes(operation) ||
    (operation === "export" ? !outputPath : outputPath !== undefined)
  )
    throw Error(
      "Usage: participant-data.ts export selector.json output.json | erase selector.json (requires DATABASE_URL)",
    );
  const { project, source, subject } = JSON.parse(
    await readFile(selectorPath, "utf8"),
  );
  if (
    ![project, source, subject].every(
      (s) => typeof s === "string" && s.trim().length,
    )
  )
    throw Error("Invalid identity selector");
  const data = await transaction(async (db) => {
    await db.query("SELECT FROM projects WHERE key=$1 FOR UPDATE", [project]);
    const {
      rows: [identity],
    } = await db.query(
      "SELECT id FROM identities WHERE project=$1 AND source=$2 AND subject=$3 FOR UPDATE",
      [project, source, subject],
    );
    if (!identity) throw Error("Identity unavailable");
    const args = [project, identity.id];
    if (operation === "export")
      return {
        project,
        source,
        subject,
        requests: (
          await db.query(
            "SELECT id,title,description,category,moderation,development,created FROM requests WHERE project=$1 AND author=$2 ORDER BY created,id",
            args,
          )
        ).rows,
        feedback: (
          await db.query(
            "SELECT id,category,title,description,state,created FROM feedback_items WHERE project=$1 AND author=$2 ORDER BY created,id",
            args,
          )
        ).rows,
        comments: (
          await db.query(
            "SELECT id,request_id,body,moderation,created FROM request_comments WHERE project=$1 AND author=$2 ORDER BY created,id",
            args,
          )
        ).rows,
        commentsBlocked: !!(
          await db.query(
            "SELECT FROM request_comment_blocks WHERE (project,identity)=($1,$2)",
            args,
          )
        ).rowCount,
        submissionBlocked: !!(
          await db.query(
            "SELECT FROM request_submission_blocks WHERE (project,source,subject)=($1,$2,$3)",
            [project, source, subject],
          )
        ).rowCount,
        notifications: (
          await db.query(
            "SELECT request_id,title,kind,created,read_at FROM request_notifications WHERE (project,recipient)=($1,$2) ORDER BY created,id",
            args,
          )
        ).rows,
        votes: (
          await db.query(
            "SELECT request FROM votes WHERE project=$1 AND identity=$2 ORDER BY request",
            args,
          )
        ).rows,
      };
    await db.query(
      "DELETE FROM participant_sessions WHERE project=$1 AND identity=$2",
      args,
    );
    await db.query(
      "DELETE FROM participation_limits WHERE project=$1 AND identity=$2",
      args,
    );
    await db.query("DELETE FROM votes WHERE project=$1 AND identity=$2", args);
    await db.query(
      "DELETE FROM request_comments WHERE project=$1 AND author=$2",
      args,
    );
    await db.query(
      "DELETE FROM feedback_items WHERE project=$1 AND author=$2",
      args,
    );
    await db.query(
      "UPDATE requests SET duplicate_of=NULL WHERE project=$1 AND duplicate_of IN (SELECT id FROM requests WHERE project=$1 AND author=$2)",
      args,
    );
    await db.query(
      "UPDATE requests SET author=NULL,client_id=gen_random_uuid(),title='Solicitud retirada',description='Contenido retirado',tags='{}',moderation='rejected' WHERE project=$1 AND author=$2",
      args,
    );
    await db.query(
      "DELETE FROM request_submission_blocks WHERE (project,source,subject)=($1,$2,$3)",
      [project, source, subject],
    );
    await db.query("DELETE FROM identities WHERE project=$1 AND id=$2", args);
  });
  if (operation === "export")
    await writeFile(outputPath, JSON.stringify(data, null, 2), {
      flag: "wx",
      mode: 0o600,
    });
  console.log(
    operation === "export"
      ? "Private export written."
      : "Participant data erased.",
  );
} catch (error) {
  console.error(
    error instanceof Error &&
      !("code" in error) &&
      !(error instanceof SyntaxError)
      ? error.message
      : "Participant data operation failed.",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
