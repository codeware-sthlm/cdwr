import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "payload"."enum_tenant_mail_sender_kind" AS ENUM('default', 'own');
  ALTER TYPE "payload"."enum_payload_jobs_log_task_slug" ADD VALUE 'reset-showcases';
  ALTER TYPE "payload"."enum_payload_jobs_task_slug" ADD VALUE 'reset-showcases';
  ALTER TABLE "payload"."tenants" ADD COLUMN "mail_sender_kind" "payload"."enum_tenant_mail_sender_kind" DEFAULT 'default';
  ALTER TABLE "payload"."tenants" ADD COLUMN "mail_sender_name" varchar;
  ALTER TABLE "payload"."tenants" ADD COLUMN "mail_sender_address" varchar;
  ALTER TABLE "payload"."tenants" ADD COLUMN "mail_sender_domain" varchar;`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "payload"."enum_payload_jobs_log_task_slug";
  CREATE TYPE "payload"."enum_payload_jobs_log_task_slug" AS ENUM('inline', 'anonymize-tour-signups', 'build-custom-component', 'clean-up-idle-workspaces', 'delete-expired-form-submissions');
  ALTER TABLE "payload"."payload_jobs_log" ALTER COLUMN "task_slug" SET DATA TYPE "payload"."enum_payload_jobs_log_task_slug" USING "task_slug"::"payload"."enum_payload_jobs_log_task_slug";
  ALTER TABLE "payload"."payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE text;
  DROP TYPE "payload"."enum_payload_jobs_task_slug";
  CREATE TYPE "payload"."enum_payload_jobs_task_slug" AS ENUM('inline', 'anonymize-tour-signups', 'build-custom-component', 'clean-up-idle-workspaces', 'delete-expired-form-submissions');
  ALTER TABLE "payload"."payload_jobs" ALTER COLUMN "task_slug" SET DATA TYPE "payload"."enum_payload_jobs_task_slug" USING "task_slug"::"payload"."enum_payload_jobs_task_slug";
  ALTER TABLE "payload"."tenants" DROP COLUMN "mail_sender_kind";
  ALTER TABLE "payload"."tenants" DROP COLUMN "mail_sender_name";
  ALTER TABLE "payload"."tenants" DROP COLUMN "mail_sender_address";
  ALTER TABLE "payload"."tenants" DROP COLUMN "mail_sender_domain";
  DROP TYPE "payload"."enum_tenant_mail_sender_kind";`);
}
