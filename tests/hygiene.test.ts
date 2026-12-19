import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const migrationsDir = path.resolve(process.cwd(), "supabase/migrations");

function readMigration(name: string): string {
  return readFileSync(path.join(migrationsDir, name), "utf8");
}

function allMigrations(): string {
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readMigration(name))
    .join("\n");
}

describe("database migrations", () => {
  it("uses numbered migration files", () => {
    const files = readdirSync(migrationsDir)
      .filter((name) => name.endsWith(".sql"))
      .sort();
    expect(files[0]).toBe("0001_init.sql");
    for (const file of files) {
      expect(file).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
    }
    // Production-grade additions are in new numbered files.
    expect(files).toContain("0005_realtime_events.sql");
    expect(files).toContain("0006_rate_limits_and_idempotency.sql");
    expect(files).toContain("0007_nexus_resilience.sql");
    expect(files).toContain("0008_hygiene.sql");
  });

  it("defines purge_old_rooms that deletes rooms older than 7 days with their data", () => {
    const sql = readMigration("0008_hygiene.sql");
    expect(sql).toMatch(/create or replace function purge_old_rooms/i);
    expect(sql).toMatch(/interval '7 days'/i);
    expect(sql).toMatch(/delete from rooms where created_at < now\(\) - p_max_age/i);
    expect(sql).toMatch(/returns int/i);
    expect(sql).toMatch(/grant execute on function purge_old_rooms\(interval\) to service_role/i);

    // Room-scoped tables cascade so deleting a room removes all its data.
    const all = allMigrations();
    for (const table of [
      "features",
      "versions",
      "turns",
      "presence",
      "room_events",
      "room_circuits",
    ]) {
      expect(all).toMatch(
        new RegExp(`references rooms\\(id\\) on delete cascade`, "i"),
      );
      expect(all).toContain(table);
    }
    // votes cascade via features.
    expect(all).toMatch(/votes[\s\S]*references features\(id\) on delete cascade/i);
  });

  it("indexes every query in the hot paths", () => {
    const all = allMigrations();
    for (const index of [
      "features_room_status_idx",
      "features_room_status_votes_idx",
      "features_room_status_created_idx",
      "features_voter_created_idx",
      "versions_room_n_idx",
      "versions_room_n_desc_idx",
      "turns_room_created_idx",
      "turns_room_version_created_idx",
      "turns_room_feature_kind_idx",
      "turns_room_feature_created_idx",
      "presence_room_seen_idx",
      "room_events_room_id_idx",
      "votes_voter_idx",
      "rooms_created_at_idx",
      "idempotency_keys_created_idx",
    ]) {
      expect(all).toContain(index);
    }
    // Primary keys cover the remaining point lookups.
    expect(all).toMatch(/primary key \(scope, subject, window_start\)/i);
    expect(all).toMatch(/primary key \(scope, idem_key\)/i);
    expect(all).toMatch(/primary key \(feature_id, voter_id\)/i);
    expect(all).toMatch(/code text unique/i);
  });

  it("adds the new production tables, columns and SQL functions", () => {
    const all = allMigrations();
    expect(all).toMatch(/create table if not exists room_events/i);
    expect(all).toMatch(/create or replace function publish_room_event/i);
    expect(all).toMatch(/create table if not exists rate_limits/i);
    expect(all).toMatch(/create or replace function consume_rate_limit/i);
    expect(all).toMatch(/create table if not exists idempotency_keys/i);
    expect(all).toMatch(/alter table turns add column if not exists request_id text/i);
    expect(all).toMatch(/create table if not exists room_circuits/i);
  });
});
