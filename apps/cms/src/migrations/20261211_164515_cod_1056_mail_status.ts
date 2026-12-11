import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

// A database that ran with push (`DISABLE_DB_PUSH=false`) may hold all of this
// already, so every statement is duplicate-safe.
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE IF NOT EXISTS "payload"."mail_status" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"app" varchar NOT NULL,
  	"enabled" boolean DEFAULT false NOT NULL,
  	"relay_host" varchar,
  	"relay_port" numeric,
  	"sender" varchar,
  	"booted_at" timestamp(3) with time zone,
  	"last_success_at" timestamp(3) with time zone,
  	"last_failure_at" timestamp(3) with time zone,
  	"last_failure_code" varchar,
  	"day" varchar,
  	"sent_day" numeric DEFAULT 0 NOT NULL,
  	"failed_day" numeric DEFAULT 0 NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );

  ALTER TABLE "payload"."payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "mail_status_id" integer;
  CREATE UNIQUE INDEX IF NOT EXISTS "mail_status_app_idx" ON "payload"."mail_status" USING btree ("app");
  CREATE INDEX IF NOT EXISTS "mail_status_updated_at_idx" ON "payload"."mail_status" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "mail_status_created_at_idx" ON "payload"."mail_status" USING btree ("created_at");
  DO $$ BEGIN
    ALTER TABLE "payload"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_mail_status_fk" FOREIGN KEY ("mail_status_id") REFERENCES "payload"."mail_status"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_mail_status_id_idx" ON "payload"."payload_locked_documents_rels" USING btree ("mail_status_id");`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_mail_status_fk";
  DROP INDEX IF EXISTS "payload"."payload_locked_documents_rels_mail_status_id_idx";
  ALTER TABLE "payload"."payload_locked_documents_rels" DROP COLUMN IF EXISTS "mail_status_id";
  DROP TABLE IF EXISTS "payload"."mail_status" CASCADE;`);
}
