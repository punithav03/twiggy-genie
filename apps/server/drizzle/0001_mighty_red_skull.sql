DROP INDEX "orders_status_idx";--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "travel_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "prep_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "travel_minutes" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "next_transition_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "orders_next_transition_idx" ON "orders" USING btree ("next_transition_at");