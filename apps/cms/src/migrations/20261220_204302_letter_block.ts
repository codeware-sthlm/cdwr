import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres';

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "payload"."pages_blocks_letter" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" varchar PRIMARY KEY NOT NULL,
  	"signature_portrait_id" integer,
  	"signature_signature_image_id" integer,
  	"band" "payload"."enum_section_band" DEFAULT 'none',
  	"block_name" varchar
  );
  
  CREATE TABLE "payload"."pages_blocks_letter_locales" (
  	"heading" varchar,
  	"text" jsonb,
  	"signature_greeting" varchar,
  	"signature_name" varchar,
  	"signature_role" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "payload"."_locales" NOT NULL,
  	"_parent_id" varchar NOT NULL
  );
  
  CREATE TABLE "payload"."_pages_v_blocks_letter" (
  	"_order" integer NOT NULL,
  	"_parent_id" integer NOT NULL,
  	"_path" text NOT NULL,
  	"id" serial PRIMARY KEY NOT NULL,
  	"signature_portrait_id" integer,
  	"signature_signature_image_id" integer,
  	"band" "payload"."enum_section_band" DEFAULT 'none',
  	"_uuid" varchar,
  	"block_name" varchar
  );
  
  CREATE TABLE "payload"."_pages_v_blocks_letter_locales" (
  	"heading" varchar,
  	"text" jsonb,
  	"signature_greeting" varchar,
  	"signature_name" varchar,
  	"signature_role" varchar,
  	"id" serial PRIMARY KEY NOT NULL,
  	"_locale" "payload"."_locales" NOT NULL,
  	"_parent_id" integer NOT NULL
  );
  
  ALTER TABLE "payload"."pages_blocks_letter" ADD CONSTRAINT "pages_blocks_letter_signature_portrait_id_media_id_fk" FOREIGN KEY ("signature_portrait_id") REFERENCES "payload"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."pages_blocks_letter" ADD CONSTRAINT "pages_blocks_letter_signature_signature_image_id_media_id_fk" FOREIGN KEY ("signature_signature_image_id") REFERENCES "payload"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."pages_blocks_letter" ADD CONSTRAINT "pages_blocks_letter_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."pages"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload"."pages_blocks_letter_locales" ADD CONSTRAINT "pages_blocks_letter_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."pages_blocks_letter"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload"."_pages_v_blocks_letter" ADD CONSTRAINT "_pages_v_blocks_letter_signature_portrait_id_media_id_fk" FOREIGN KEY ("signature_portrait_id") REFERENCES "payload"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."_pages_v_blocks_letter" ADD CONSTRAINT "_pages_v_blocks_letter_signature_signature_image_id_media_id_fk" FOREIGN KEY ("signature_signature_image_id") REFERENCES "payload"."media"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload"."_pages_v_blocks_letter" ADD CONSTRAINT "_pages_v_blocks_letter_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."_pages_v"("id") ON DELETE cascade ON UPDATE no action;
  ALTER TABLE "payload"."_pages_v_blocks_letter_locales" ADD CONSTRAINT "_pages_v_blocks_letter_locales_parent_id_fk" FOREIGN KEY ("_parent_id") REFERENCES "payload"."_pages_v_blocks_letter"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "pages_blocks_letter_order_idx" ON "payload"."pages_blocks_letter" USING btree ("_order");
  CREATE INDEX "pages_blocks_letter_parent_id_idx" ON "payload"."pages_blocks_letter" USING btree ("_parent_id");
  CREATE INDEX "pages_blocks_letter_path_idx" ON "payload"."pages_blocks_letter" USING btree ("_path");
  CREATE INDEX "pages_blocks_letter_signature_signature_portrait_idx" ON "payload"."pages_blocks_letter" USING btree ("signature_portrait_id");
  CREATE INDEX "pages_blocks_letter_signature_signature_signature_image_idx" ON "payload"."pages_blocks_letter" USING btree ("signature_signature_image_id");
  CREATE UNIQUE INDEX "pages_blocks_letter_locales_locale_parent_id_unique" ON "payload"."pages_blocks_letter_locales" USING btree ("_locale","_parent_id");
  CREATE INDEX "_pages_v_blocks_letter_order_idx" ON "payload"."_pages_v_blocks_letter" USING btree ("_order");
  CREATE INDEX "_pages_v_blocks_letter_parent_id_idx" ON "payload"."_pages_v_blocks_letter" USING btree ("_parent_id");
  CREATE INDEX "_pages_v_blocks_letter_path_idx" ON "payload"."_pages_v_blocks_letter" USING btree ("_path");
  CREATE INDEX "_pages_v_blocks_letter_signature_signature_portrait_idx" ON "payload"."_pages_v_blocks_letter" USING btree ("signature_portrait_id");
  CREATE INDEX "_pages_v_blocks_letter_signature_signature_signature_ima_idx" ON "payload"."_pages_v_blocks_letter" USING btree ("signature_signature_image_id");
  CREATE UNIQUE INDEX "_pages_v_blocks_letter_locales_locale_parent_id_unique" ON "payload"."_pages_v_blocks_letter_locales" USING btree ("_locale","_parent_id");`);
}

export async function down({
  db,
  payload,
  req
}: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   DROP TABLE "payload"."pages_blocks_letter" CASCADE;
  DROP TABLE "payload"."pages_blocks_letter_locales" CASCADE;
  DROP TABLE "payload"."_pages_v_blocks_letter" CASCADE;
  DROP TABLE "payload"."_pages_v_blocks_letter_locales" CASCADE;`);
}
