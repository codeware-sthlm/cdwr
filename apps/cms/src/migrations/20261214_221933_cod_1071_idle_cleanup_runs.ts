import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

// A database that ran with push (`DISABLE_DB_PUSH=false`) may hold all of this
// already, so every statement is duplicate-safe.
export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   DO $$ BEGIN
    CREATE TYPE "payload"."enum_idle_cleanup_runs_outcome" AS ENUM('ran', 'off', 'error');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DO $$ BEGIN
    CREATE TYPE "payload"."enum_idle_cleanup_runs_summary" AS ENUM('sent', 'failed', 'none');
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs_warned_names" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL
  );
  
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs_deleted_names" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL
  );
  
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs_reported_names" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL
  );
  
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs_unwarned_names" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL
  );
  
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs_failures" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"name" varchar NOT NULL,
  	"error" varchar
  );
  
  CREATE TABLE IF NOT EXISTS "payload"."idle_cleanup_runs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"ran_at" timestamp(3) with time zone NOT NULL,
  	"outcome" "payload"."enum_idle_cleanup_runs_outcome" NOT NULL,
  	"warned" numeric DEFAULT 0,
  	"deleted" numeric DEFAULT 0,
  	"reported" numeric DEFAULT 0,
  	"unwarned" numeric DEFAULT 0,
  	"failed" numeric DEFAULT 0,
  	"summary" "payload"."enum_idle_cleanup_runs_summary",
  	"error" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
  );
  
  ALTER TABLE "payload"."payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "idle_cleanup_runs_id" integer;
  DO $$ BEGIN
    ALTER TABLE "payload"."idle_cleanup_runs_warned_names" ADD CONSTRAINT "idle_cleanup_runs_warned_names_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DO $$ BEGIN
    ALTER TABLE "payload"."idle_cleanup_runs_deleted_names" ADD CONSTRAINT "idle_cleanup_runs_deleted_names_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DO $$ BEGIN
    ALTER TABLE "payload"."idle_cleanup_runs_reported_names" ADD CONSTRAINT "idle_cleanup_runs_reported_names_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DO $$ BEGIN
    ALTER TABLE "payload"."idle_cleanup_runs_unwarned_names" ADD CONSTRAINT "idle_cleanup_runs_unwarned_names_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  DO $$ BEGIN
    ALTER TABLE "payload"."idle_cleanup_runs_failures" ADD CONSTRAINT "idle_cleanup_runs_failures_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_warned_names_order_idx" ON "payload"."idle_cleanup_runs_warned_names" USING btree ("_order");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_warned_names_parent_id_idx" ON "payload"."idle_cleanup_runs_warned_names" USING btree ("_parent_id");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_deleted_names_order_idx" ON "payload"."idle_cleanup_runs_deleted_names" USING btree ("_order");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_deleted_names_parent_id_idx" ON "payload"."idle_cleanup_runs_deleted_names" USING btree ("_parent_id");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_reported_names_order_idx" ON "payload"."idle_cleanup_runs_reported_names" USING btree ("_order");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_reported_names_parent_id_idx" ON "payload"."idle_cleanup_runs_reported_names" USING btree ("_parent_id");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_unwarned_names_order_idx" ON "payload"."idle_cleanup_runs_unwarned_names" USING btree ("_order");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_unwarned_names_parent_id_idx" ON "payload"."idle_cleanup_runs_unwarned_names" USING btree ("_parent_id");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_failures_order_idx" ON "payload"."idle_cleanup_runs_failures" USING btree ("_order");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_failures_parent_id_idx" ON "payload"."idle_cleanup_runs_failures" USING btree ("_parent_id");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_ran_at_idx" ON "payload"."idle_cleanup_runs" USING btree ("ran_at");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_updated_at_idx" ON "payload"."idle_cleanup_runs" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "idle_cleanup_runs_created_at_idx" ON "payload"."idle_cleanup_runs" USING btree ("created_at");
  DO $$ BEGIN
    ALTER TABLE "payload"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_idle_cleanup_runs_fk" FOREIGN KEY ("idle_cleanup_runs_id") REFERENCES "payload"."idle_cleanup_runs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END $$;
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_idle_cleanup_runs_id_idx" ON "payload"."payload_locked_documents_rels" USING btree ("idle_cleanup_runs_id");`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_idle_cleanup_runs_fk";
  DROP INDEX IF EXISTS "payload"."payload_locked_documents_rels_idle_cleanup_runs_id_idx";
  ALTER TABLE "payload"."payload_locked_documents_rels" DROP COLUMN IF EXISTS "idle_cleanup_runs_id";
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs_warned_names" CASCADE;
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs_deleted_names" CASCADE;
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs_reported_names" CASCADE;
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs_unwarned_names" CASCADE;
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs_failures" CASCADE;
  DROP TABLE IF EXISTS "payload"."idle_cleanup_runs" CASCADE;
  DROP TYPE IF EXISTS "payload"."enum_idle_cleanup_runs_outcome";
  DROP TYPE IF EXISTS "payload"."enum_idle_cleanup_runs_summary";`);
}
