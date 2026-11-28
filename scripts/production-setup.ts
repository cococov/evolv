import { migrate } from "../apps/api/migrations.ts";
import { pool, transaction, password } from "../apps/api/db.ts";

try {
  await transaction(async (c) => {
    await migrate(c);
    const { rows } = await c.query("SELECT id FROM admins WHERE owner LIMIT 1");
    if (!rows.length) {
      const secret = process.env.BOOTSTRAP_OWNER_PASSWORD;
      if (!secret || secret.length < 24 || secret.length > 256)
        throw Error(
          "A fresh database requires BOOTSTRAP_OWNER_PASSWORD (24–256 characters).",
        );
      await c.query(
        "INSERT INTO admins(login,digest,owner) VALUES('owner',$1,true)",
        [password(secret)],
      );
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
      GRANT SELECT, INSERT, UPDATE, DELETE ON projects, members, integrations, identities, participant_sessions, admin_sessions, requests, votes, participation_limits TO evolv_app;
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
