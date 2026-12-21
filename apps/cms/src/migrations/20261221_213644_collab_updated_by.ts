import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  ALTER TABLE "payload"."pages" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "payload"."_pages_v" ADD COLUMN "version_updated_by_id" integer;
  ALTER TABLE "payload"."posts" ADD COLUMN "updated_by_id" integer;
  ALTER TABLE "payload"."_posts_v" ADD COLUMN "version_updated_by_id" integer;
  ALTER TABLE "payload"."pages" ADD CONSTRAINT "pages_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "payload"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."_pages_v" ADD CONSTRAINT "_pages_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "payload"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."posts" ADD CONSTRAINT "posts_updated_by_id_users_id_fk" FOREIGN KEY ("updated_by_id") REFERENCES "payload"."users"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."_posts_v" ADD CONSTRAINT "_posts_v_version_updated_by_id_users_id_fk" FOREIGN KEY ("version_updated_by_id") REFERENCES "payload"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "pages_updated_by_idx" ON "payload"."pages" USING btree ("updated_by_id");
  CREATE INDEX "_pages_v_version_version_updated_by_idx" ON "payload"."_pages_v" USING btree ("version_updated_by_id");
  CREATE INDEX "posts_updated_by_idx" ON "payload"."posts" USING btree ("updated_by_id");
  CREATE INDEX "_posts_v_version_version_updated_by_idx" ON "payload"."_posts_v" USING btree ("version_updated_by_id");`);
  // Expand only: with document locking off, pages_id and posts_id on
  // payload_locked_documents_rels go unused but stay, since the release
  // before still locks pages and posts. A later release drops them
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "payload"."pages" DROP CONSTRAINT "pages_updated_by_id_users_id_fk";
  
  ALTER TABLE "payload"."_pages_v" DROP CONSTRAINT "_pages_v_version_updated_by_id_users_id_fk";
  
  ALTER TABLE "payload"."posts" DROP CONSTRAINT "posts_updated_by_id_users_id_fk";
  
  ALTER TABLE "payload"."_posts_v" DROP CONSTRAINT "_posts_v_version_updated_by_id_users_id_fk";
  
  DROP INDEX "payload"."pages_updated_by_idx";
  DROP INDEX "payload"."_pages_v_version_version_updated_by_idx";
  DROP INDEX "payload"."posts_updated_by_idx";
  DROP INDEX "payload"."_posts_v_version_version_updated_by_idx";
  ALTER TABLE "payload"."pages" DROP COLUMN "updated_by_id";
  ALTER TABLE "payload"."_pages_v" DROP COLUMN "version_updated_by_id";
  ALTER TABLE "payload"."posts" DROP COLUMN "updated_by_id";
  ALTER TABLE "payload"."_posts_v" DROP COLUMN "version_updated_by_id";`);
}
