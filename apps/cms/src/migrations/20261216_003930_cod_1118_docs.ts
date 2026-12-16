import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DO $$ BEGIN
   CREATE TYPE "payload"."enum_docs_status" AS ENUM('draft', 'published');
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   CREATE TYPE "payload"."enum__docs_v_version_status" AS ENUM('draft', 'published');
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   CREATE TYPE "payload"."enum__docs_v_published_locale" AS ENUM('en', 'sv');
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  ALTER TYPE "payload"."enum_code_language" ADD VALUE IF NOT EXISTS 'bash';
  ALTER TYPE "payload"."enum_code_language" ADD VALUE IF NOT EXISTS 'json';
  ALTER TYPE "payload"."enum_code_language" ADD VALUE IF NOT EXISTS 'yaml';
  CREATE TABLE IF NOT EXISTS "payload"."docs" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"tenant_id" integer,
  	"title" varchar,
  	"path" varchar,
  	"visibility" "payload"."enum_content_visibility" DEFAULT 'public',
  	"parent_id" integer,
  	"order" numeric,
  	"content" jsonb,
  	"markdown" varchar,
  	"source_path" varchar,
  	"source_commit" varchar,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"_status" "payload"."enum_docs_status" DEFAULT 'draft'
  );

  CREATE TABLE IF NOT EXISTS "payload"."_docs_v" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"parent_id" integer,
  	"version_tenant_id" integer,
  	"version_title" varchar,
  	"version_path" varchar,
  	"version_visibility" "payload"."enum_content_visibility" DEFAULT 'public',
  	"version_parent_id" integer,
  	"version_order" numeric,
  	"version_content" jsonb,
  	"version_markdown" varchar,
  	"version_source_path" varchar,
  	"version_source_commit" varchar,
  	"version_updated_at" timestamp(3) with time zone,
  	"version_created_at" timestamp(3) with time zone,
  	"version__status" "payload"."enum__docs_v_version_status" DEFAULT 'draft',
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"snapshot" boolean,
  	"published_locale" "payload"."enum__docs_v_published_locale",
  	"latest" boolean,
  	"autosave" boolean
  );

  ALTER TABLE "payload"."payload_locked_documents_rels" ADD COLUMN IF NOT EXISTS "docs_id" integer;
  DO $$ BEGIN
   ALTER TABLE "payload"."docs" ADD CONSTRAINT "docs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "payload"."tenants"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   ALTER TABLE "payload"."docs" ADD CONSTRAINT "docs_parent_id_docs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "payload"."docs"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   ALTER TABLE "payload"."_docs_v" ADD CONSTRAINT "_docs_v_parent_id_docs_id_fk" FOREIGN KEY ("parent_id") REFERENCES "payload"."docs"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   ALTER TABLE "payload"."_docs_v" ADD CONSTRAINT "_docs_v_version_tenant_id_tenants_id_fk" FOREIGN KEY ("version_tenant_id") REFERENCES "payload"."tenants"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   ALTER TABLE "payload"."_docs_v" ADD CONSTRAINT "_docs_v_version_parent_id_docs_id_fk" FOREIGN KEY ("version_parent_id") REFERENCES "payload"."docs"("id") ON DELETE set null ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  DO $$ BEGIN
   ALTER TABLE "payload"."payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_docs_fk" FOREIGN KEY ("docs_id") REFERENCES "payload"."docs"("id") ON DELETE cascade ON UPDATE no action;
  EXCEPTION
   WHEN duplicate_object THEN null;
  END $$;
  CREATE INDEX IF NOT EXISTS "docs_tenant_idx" ON "payload"."docs" USING btree ("tenant_id");
  CREATE INDEX IF NOT EXISTS "docs_path_idx" ON "payload"."docs" USING btree ("path");
  CREATE INDEX IF NOT EXISTS "docs_parent_idx" ON "payload"."docs" USING btree ("parent_id");
  CREATE INDEX IF NOT EXISTS "docs_updated_at_idx" ON "payload"."docs" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "docs_created_at_idx" ON "payload"."docs" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "docs__status_idx" ON "payload"."docs" USING btree ("_status");
  CREATE UNIQUE INDEX IF NOT EXISTS "tenant_path_idx" ON "payload"."docs" USING btree ("tenant_id","path");
  CREATE INDEX IF NOT EXISTS "_docs_v_parent_idx" ON "payload"."_docs_v" USING btree ("parent_id");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version_tenant_idx" ON "payload"."_docs_v" USING btree ("version_tenant_id");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version_path_idx" ON "payload"."_docs_v" USING btree ("version_path");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version_parent_idx" ON "payload"."_docs_v" USING btree ("version_parent_id");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version_updated_at_idx" ON "payload"."_docs_v" USING btree ("version_updated_at");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version_created_at_idx" ON "payload"."_docs_v" USING btree ("version_created_at");
  CREATE INDEX IF NOT EXISTS "_docs_v_version_version__status_idx" ON "payload"."_docs_v" USING btree ("version__status");
  CREATE INDEX IF NOT EXISTS "_docs_v_created_at_idx" ON "payload"."_docs_v" USING btree ("created_at");
  CREATE INDEX IF NOT EXISTS "_docs_v_updated_at_idx" ON "payload"."_docs_v" USING btree ("updated_at");
  CREATE INDEX IF NOT EXISTS "_docs_v_snapshot_idx" ON "payload"."_docs_v" USING btree ("snapshot");
  CREATE INDEX IF NOT EXISTS "_docs_v_published_locale_idx" ON "payload"."_docs_v" USING btree ("published_locale");
  CREATE INDEX IF NOT EXISTS "_docs_v_latest_idx" ON "payload"."_docs_v" USING btree ("latest");
  CREATE INDEX IF NOT EXISTS "_docs_v_autosave_idx" ON "payload"."_docs_v" USING btree ("autosave");
  CREATE INDEX IF NOT EXISTS "version_tenant_version_path_idx" ON "payload"."_docs_v" USING btree ("version_tenant_id","version_path");
  CREATE INDEX IF NOT EXISTS "payload_locked_documents_rels_docs_id_idx" ON "payload"."payload_locked_documents_rels" USING btree ("docs_id");`);
}

// The new code languages stay: Postgres can't drop an enum value, and a code
// block may already use one
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload"."payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_docs_fk";
  DROP INDEX IF EXISTS "payload"."payload_locked_documents_rels_docs_id_idx";
  ALTER TABLE "payload"."payload_locked_documents_rels" DROP COLUMN IF EXISTS "docs_id";
  DROP TABLE IF EXISTS "payload"."_docs_v" CASCADE;
  DROP TABLE IF EXISTS "payload"."docs" CASCADE;
  DROP TYPE IF EXISTS "payload"."enum_docs_status";
  DROP TYPE IF EXISTS "payload"."enum__docs_v_version_status";
  DROP TYPE IF EXISTS "payload"."enum__docs_v_published_locale";`);
}
