import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TYPE "payload"."enum_tenant_restricted_fonts" AS ENUM('nasalization');
  CREATE TABLE "payload"."tenants_restricted_fonts" (
  	"order" integer NOT NULL,
  	"parent_id" integer NOT NULL,
  	"value" "payload"."enum_tenant_restricted_fonts",
  	"id" serial PRIMARY KEY NOT NULL
  );
  
  ALTER TABLE "payload"."tenants_restricted_fonts" ADD CONSTRAINT "tenants_restricted_fonts_parent_fk" FOREIGN KEY ("parent_id") REFERENCES "payload"."tenants"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "tenants_restricted_fonts_order_idx" ON "payload"."tenants_restricted_fonts" USING btree ("order");
  CREATE INDEX "tenants_restricted_fonts_parent_idx" ON "payload"."tenants_restricted_fonts" USING btree ("parent_id");`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "payload"."tenants_restricted_fonts" CASCADE;
  DROP TYPE "payload"."enum_tenant_restricted_fonts";`);
}
