import { migrate } from "../apps/api/migrations.ts";
import { pool, transaction } from "../apps/api/db.ts";

import { discordId } from "../apps/api/discord.ts";

try {
  await transaction(async (c) => {
    await migrate(c);
    const ownerId = process.env.DISCORD_OWNER_ID;
    if (ownerId) {
      if (!discordId.test(ownerId)) throw Error("Invalid DISCORD_OWNER_ID.");
      const bound = await c.query(
        `INSERT INTO admins(login,discord_id,owner) VALUES('owner',$1,true)
         ON CONFLICT(login) DO UPDATE SET discord_id=EXCLUDED.discord_id
         WHERE admins.owner AND (admins.discord_id IS NULL OR admins.discord_id=EXCLUDED.discord_id)
         RETURNING id`,
        [ownerId],
      );
      if (!bound.rowCount)
        throw Error(
          "Existing owner has a different identity. Check DISCORD_OWNER_ID.",
        );
    } else {
      const bound = await c.query(
        "SELECT id FROM admins WHERE owner AND discord_id IS NOT NULL LIMIT 1",
      );
      if (!bound.rowCount)
        throw Error("Set DISCORD_OWNER_ID to bind the initial owner.");
    }
    const appPassword = process.env.APP_DB_PASSWORD;
    if (!appPassword || appPassword.length < 24)
      throw Error("APP_DB_PASSWORD requires at least 24 characters.");
    // Pass the secret as a bound parameter. Role identifiers and grants are fixed.
    await c.query("SELECT set_config('evolv.app_password',$1,true)", [
      appPassword,
    ]);
    await c.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='evolv_app') THEN
        CREATE ROLE evolv_app LOGIN;
      END IF;
      EXECUTE format('ALTER ROLE evolv_app PASSWORD %L',current_setting('evolv.app_password'));
    END $$`);
    await c.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      GRANT USAGE ON SCHEMA public TO evolv_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON projects, project_tags, members, integrations, identities, participant_sessions, admin_sessions, admin_oauth_states, requests, votes, participation_limits, board_columns, board_cards, feedback_items, request_comments, roadmap_entries TO evolv_app;
      GRANT SELECT, INSERT, UPDATE, DELETE ON board_images TO evolv_app;
      GRANT SELECT, INSERT, UPDATE ON request_staff_comments, request_notifications TO evolv_app;
      GRANT SELECT, INSERT, DELETE ON request_submission_blocks, request_comment_blocks, codex_credentials TO evolv_app;
      GRANT SELECT, INSERT, DELETE ON card_requirements TO evolv_app;
      GRANT INSERT (login, discord_id) ON admins TO evolv_app;
      GRANT SELECT ON admins TO evolv_app;
      GRANT INSERT ON audit TO evolv_app;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO evolv_app`);
  });
  console.log("Database ready.");
} catch (error) {
  // Database errors can carry SQL context and bound values. Log only a diagnostic code.
  console.error(
    error instanceof Error && !("code" in error)
      ? error.message
      : "Database initialization failed (" +
          (error as { code?: string }).code +
          ").",
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
