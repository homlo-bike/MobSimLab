import type { ColumnType, Generated } from "kysely";
import { Kysely, PostgresDialect, sql } from "kysely";
import { Logger } from "@nestjs/common";
import { Pool } from "pg";
import type { AppConfig } from "../config/env";
import { onQuery } from "../logging/timing";

/** Instance roles (05 §3.2), highest first. */
export const INSTANCE_ROLES = ["owner", "admin", "user", "viewer", "restricted"] as const;
export type InstanceRole = (typeof INSTANCE_ROLES)[number];

/** Roles a group mapping may grant. Owner is never granted automatically. */
export const MAPPABLE_ROLES = ["admin", "user", "viewer", "restricted"] as const;
export type MappableRole = (typeof MAPPABLE_ROLES)[number];

/**
 * Purpose: rank of a role (0 = owner, highest).
 * Inputs: role. Output: index in INSTANCE_ROLES.
 */
export function roleRank(role: InstanceRole): number {
  return INSTANCE_ROLES.indexOf(role);
}

/** Project roles (05 §3.2), highest first. */
export const PROJECT_ROLES = ["owner", "editor", "commenter", "viewer"] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];
/** Who can open a project: its members only, or anyone signed in to this instance, read-only (0013). */
export const PROJECT_VISIBILITIES = ["private", "public"] as const;
export type ProjectVisibility = (typeof PROJECT_VISIBILITIES)[number];
/** Where a project's area comes from: drawn by the planner, or worked out from what is drawn (migration 0062). */
export const AREA_MODES = ["drawn", "auto"] as const;
export type AreaMode = (typeof AREA_MODES)[number];

/** Where a project's country came from (migration 0060). */
export const COUNTRY_SOURCES = ["first_item", "area", "planner"] as const;
export type CountrySource = (typeof COUNTRY_SOURCES)[number];

/** How a simulation run stands (db/migrations/0007_simulation_runs.sql; a simulation may be paused, 0041). */
export const RUN_STATUSES = ["queued", "running", "paused", "done", "failed", "cancelled"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Where a population layer comes from (db/migrations/0014_population.sql). */
export type PopulationLayerSource = "worldpop" | "ghsl" | "upload";
/** What a population layer holds: grid cells, zone polygons or points. */
export type PopulationLayerKind = "grid" | "zones" | "points";
export type PopulationLayerStatus = "importing" | "ready" | "failed";
export type PopulationConfidence = "high" | "medium" | "low";

/**
 * Kinds of simulation run: the rail capacity run, a sweep of its settings (0008_agent_runs.sql), the road
 * simulation (0009_road_runs.sql), the demand model (0012_demand_runs.sql) and calendar runs
 * (0015_calendar_runs.sql), line designs (0032_line_design_runs.sql) and simulations of the Sim Lab
 * (0041_simulation_runs.sql).
 */
export type RunKind = "capacity" | "sweep" | "road" | "demand" | "calendar" | "line_design" | "simulation";

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

/** Table types for the tables the API reads and writes (db/migrations). */
export interface DB {
  "iam.instance": {
    id: Generated<boolean>;
    mode: "setup" | "open";
    name: string;
    auto_registration: boolean;
    default_role: "user" | "viewer";
    allowed_email_domains: ColumnType<string[], never, string[]>;
    allowed_groups: ColumnType<string[], never, string[]>;
    setup_finished_at: Date | null;
    updated_at: Timestamp;
    agent_registration: Generated<boolean>;
    allow_unsigned_plugins: Generated<boolean>;
    plugin_memory_mb: Generated<number>;
    plugin_time_s: Generated<number>;
    /** ArcGIS API key for Esri World Imagery (db/migrations/0019_esri_imagery.sql); never sent to browsers. */
    esri_api_key: string | null;
    esri_terms_accepted_at: Date | null;
    esri_terms_accepted_by: string | null;
    /** Plugins an Admin turned off for the whole instance (db/migrations/0026_plugins_off.sql). */
    plugins_off: ColumnType<string[], never, string[]>;
    /** An Admin's data limits over the environment's (db/migrations/0053_data_limits.sql, config/data-limits.ts). */
    data_limits: ColumnType<Record<string, unknown>, never, string>;
  };
  "iam.user": {
    id: Generated<string>;
    email: string | null;
    email_verified: Generated<boolean>;
    display_name: string | null;
    instance_role: InstanceRole;
    status: "pending" | "active" | "deleted";
    role_override: Generated<boolean>;
    created_at: Generated<Date>;
    last_login_at: Date | null;
    deleted_at: ColumnType<Date | null, never, Date | null>;
    preferences: ColumnType<Record<string, unknown>, never, string>;
    /** Where the profile picture came from (the provider's `picture` claim), or null when it gave none. */
    picture_url: ColumnType<string | null, never, string | null>;
    picture: ColumnType<Buffer | null, never, Buffer | null>;
    picture_type: ColumnType<string | null, never, string | null>;
    /** A short hash of the picture's bytes: the web app's address for it changes when the picture does. */
    picture_hash: ColumnType<string | null, never, string | null>;
    picture_checked_at: ColumnType<Date | null, never, Date | null>;
  };
  "iam.identity": {
    issuer: string;
    subject: string;
    user_id: string;
    email: string | null;
    groups: ColumnType<string[], string, string>;
    last_seen_at: Timestamp;
  };
  "iam.auth_flow": {
    state_hash: Buffer;
    code_verifier: string;
    nonce: string;
    return_to: string;
    expires_at: Date;
  };
  "iam.session": {
    token_hash: Buffer;
    user_id: string;
    created_at: Generated<Date>;
    last_seen_at: Timestamp;
    idle_expires_at: Date;
    absolute_expires_at: Date;
    revoked_at: Date | null;
    /** The provider's ID token, kept only for `id_token_hint` at sign-out; null once revoked. */
    id_token: Generated<string | null>;
  };
  "iam.group_mapping": {
    id: Generated<string>;
    issuer: string | null;
    group_value: string;
    instance_role: MappableRole;
    created_at: Generated<Date>;
  };
  "iam.api_token": {
    id: Generated<string>;
    token_hash: Buffer;
    name: string;
    created_by: string;
    permissions: ColumnType<string[], string[], string[]>;
    all_projects: boolean;
    created_at: Generated<Date>;
    expires_at: Date;
    last_used_at: Date | null;
    revoked_at: Date | null;
    revoked_by: string | null;
  };
  "iam.api_token_project": {
    token_id: string;
    project_id: string;
  };
  "agent.client": {
    id: string;
    name: string;
    redirect_uris: ColumnType<string[], string[], string[]>;
    client_uri: string | null;
    registered_by: "dynamic" | "admin";
    created_at: Generated<Date>;
    last_used_at: Date | null;
  };
  "agent.consent_request": {
    id_hash: Buffer;
    client_id: string;
    redirect_uri: string;
    scopes: ColumnType<string[], string[], string[]>;
    code_challenge: string;
    state: string | null;
    resource: string;
    expires_at: Date;
  };
  "agent.connection": {
    id: Generated<string>;
    user_id: string;
    client_id: string | null;
    kind: "oauth" | "pat";
    name: string;
    scopes: ColumnType<string[], string[], string[]>;
    created_at: Generated<Date>;
    last_used_at: Date | null;
    expires_at: Date | null;
    revoked_at: Date | null;
    default_access: Generated<"write" | "propose" | "read" | "none">;
    /** A session in the projects of agent.session_project, or an account session (migration 0035). */
    session: Generated<"account" | "projects">;
    runs_per_day: number | null;
    compute_minutes_per_day: number | null;
    /** Team names for team mentions in the agents chat (migration 0041). */
    teams: ColumnType<string[], string[] | undefined, string[]>;
    /** The AI model, such as Gemini, shown after the name (migration 0043). */
    model: ColumnType<string | null, string | null | undefined, string | null>;
  };
  "agent.chat_message": {
    id: Generated<string>;
    project_id: string;
    user_id: string;
    connection_id: string | null;
    /** Null: the shared chat; a connection id: the private chat with that agent session. */
    channel_id: string | null;
    /** Written in the shared tab while it was open to everyone (migration 0052); false in private chats. */
    shared: Generated<boolean>;
    mention_users: ColumnType<string[], string[] | undefined, string[]>;
    mention_agents: ColumnType<string[], string[] | undefined, string[]>;
    /** `all`, `users`, `agents` or `team:<name>` (migration 0041). */
    mention_groups: ColumnType<string[], string[] | undefined, string[]>;
    edited_at: Date | null;
    deleted_at: Date | null;
    deleted_by: string | null;
    changed_at: Date | null;
    author: "person" | "agent";
    agent_name: string | null;
    body: string;
    created_at: Generated<Date>;
  };
  /** The running summary of a shared agents chat tab (migration 0042). */
  "agent.chat_summary": {
    project_id: string;
    /** 'project' for the chat open to everyone, else the person's own shared tab (their user id). */
    scope: string;
    body: string;
    through_id: string;
    user_id: string | null;
    connection_id: string | null;
    agent_name: string | null;
    updated_at: Generated<Date>;
  };
  /** How far each agent session has read a project's agents chat (migration 0040). */
  "agent.chat_read": {
    connection_id: string;
    project_id: string;
    last_read_id: string;
    read_at: Generated<Date>;
  };
  /** Agents an Admin set up for a person or a group, waiting for each person to accept them (migration 0037). */
  "agent.assignment": {
    id: Generated<string>;
    name: string;
    scopes: ColumnType<string[], string[], string[]>;
    expires_in_days: number;
    user_id: string | null;
    group_value: string | null;
    created_by: string;
    created_at: Generated<Date>;
  };
  "agent.assignment_answer": {
    assignment_id: string;
    user_id: string;
    answer: "accepted" | "declined";
    connection_id: string | null;
    answered_at: Generated<Date>;
  };
  "agent.session_project": {
    connection_id: string;
    project_id: string;
  };
  "agent.connection_project": {
    connection_id: string;
    project_id: string;
    access: "write" | "propose" | "read" | "none";
  };
  "agent.edit": {
    id: Generated<string>;
    connection_id: string;
    user_id: string;
    project_id: string;
    session_id: string;
    kind: string;
    tool: string;
    before_version: number | null;
    before_doc: ColumnType<unknown, string | null, string | null>;
    after_version: number;
    at: Generated<Date>;
    undone_at: Date | null;
  };
  "agent.proposal": {
    id: Generated<string>;
    connection_id: string;
    user_id: string;
    project_id: string;
    client_name: string;
    status: Generated<"open" | "accepted" | "rejected">;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
    decided_at: Date | null;
    decided_by: string | null;
  };
  "agent.proposal_part": {
    proposal_id: string;
    kind: string;
    base_version: number | null;
    version: number;
    doc: ColumnType<unknown, string, string>;
    tools: ColumnType<string[], string[] | undefined, string[]>;
    updated_at: Generated<Date>;
    /** A file the part proposes to upload (a population file), until the person decides (migration 0044). */
    file: ColumnType<Buffer | null, Buffer | null | undefined, Buffer | null>;
    /** The saved part the agent started from (base_version's document); null when never saved (migration 0045). */
    base_doc: ColumnType<unknown, string | null | undefined, string | null>;
  };
  "agent.token": {
    token_hash: Buffer;
    connection_id: string;
    kind: "code" | "access" | "refresh" | "pat";
    redirect_uri: string | null;
    code_challenge: string | null;
    resource: string | null;
    expires_at: Date;
    used_at: Date | null;
    created_at: Generated<Date>;
  };
  "agent.scenario": {
    id: Generated<string>;
    owner_id: string;
    connection_id: string | null;
    origin: "agent" | "user";
    client_name: string | null;
    name: string;
    description: Generated<string>;
    parent_id: string | null;
    version: Generated<number>;
    doc: ColumnType<unknown, string, string>;
    created_at: Generated<Date>;
    updated_at: Timestamp;
  };
  "project.project": {
    id: Generated<string>;
    name: string;
    description: Generated<string>;
    area_name: string | null;
    modes: ColumnType<string[], string[] | undefined, string[]>;
    visibility: Generated<ProjectVisibility>;
    copied_from: string | null;
    created_at: Generated<Date>;
    updated_at: Timestamp;
    archived_at: Date | null;
    deleted_at: Date | null;
    /** Polygons the planner drew as the project area (projects/area-polygons.ts `AreaPolygon[]`). */
    area_polygons: ColumnType<unknown, string | undefined, string>;
    /** The agents chat's shared tab is open to every member and their agents (migration 0036). */
    agent_chat_shared: Generated<boolean>;
    /** The agent session that keeps the shared agents chat summary, or null (migration 0042). */
    agent_chat_summary_keeper: ColumnType<string | null, string | null | undefined, string | null>;
    /** The agent session that keeps it while the keeper is unavailable, or null (migration 0042). */
    agent_chat_summary_fallback: ColumnType<string | null, string | null | undefined, string | null>;
    /** Days the agents chat's messages are kept, or null for good (migration 0048). */
    agent_chat_keep_days: ColumnType<number | null, number | null | undefined, number | null>;
    /** When a chat history of the project was last deleted, or null (migration 0048). */
    agent_chat_cleared_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** Owners let the project's Viewers comment (db/migrations/0038_comment_status_mentions.sql). */
    viewers_comment: Generated<boolean>;
    /** The project's country, ISO 3166-1 alpha-2, or null until known (migration 0060). */
    country: ColumnType<string | null, string | null | undefined, string | null>;
    /** Where the country came from: the first thing drawn, the project area, or the planner (migration 0060). */
    country_source: ColumnType<CountrySource | null, CountrySource | null | undefined, CountrySource | null>;
    /** The area the planner drew (`area_polygons`) or the automatic one round what is drawn (migration 0062). */
    area_mode: ColumnType<AreaMode, AreaMode | undefined, AreaMode>;
    /** The automatic area's polygons (projects/auto-area.ts), as `area_polygons` holds them (migration 0062). */
    auto_area_polygons: ColumnType<unknown, string | undefined, string>;
    /** The automatic area's distance round stations, stops and depots, m (migration 0062). */
    area_station_m: ColumnType<number, number | undefined, number>;
    /** The automatic area's distance either side of the lines, m (migration 0062). */
    area_line_m: ColumnType<number, number | undefined, number>;
    /** When the drawing changed since the automatic area was last worked out, or null (migration 0062). */
    area_changed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** When the automatic area was last worked out, or null (migration 0062). */
    auto_area_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
    /** Guard rules for agents' railway saves (projects/rail-guard.ts `RailGuard`), or null (migration 0072). */
    agent_rail_guard: ColumnType<unknown, string | null | undefined, string | null>;
  };
  "project.data_cache": {
    project_id: string;
    kind: "osm" | "height" | "facts";
    key: string;
    body: string;
    fetched_at: Generated<Date>;
  };
  /** Map data held once for the instance (db/migrations/0028_shared_data.sql). */
  "geo.shared_data": {
    id: Generated<string>;
    kind: "osm" | "height" | "glo30";
    key: string;
    data_date: Generated<Date>;
    body: Buffer;
  };
  /** The shared copies a project's tools used (db/migrations/0028_shared_data.sql). */
  "project.data_use": {
    project_id: string;
    kind: "osm" | "height";
    key: string;
    shared_id: string;
    /** Size and date of the shared copy, set by the database when the pointer is set (0047). */
    bytes: Generated<string | null>;
    data_date: Generated<Date | null>;
  };
  /** The history of changed values opened from a .mslab file, read-only (0029_file_comments_history.sql). */
  "project.file_value_history": {
    project_id: string;
    n: number;
    at: Date;
    by_name: string | null;
    action: "changed" | "reason";
    value_id: string;
    before: ColumnType<unknown, string | null, string | null>;
    after: ColumnType<unknown, string | null, string | null>;
    reason: string | null;
  };
  /** Results the project's tools worked out (db/migrations/0023_project_results.sql): gzip-compressed JSON. */
  "project.result": {
    project_id: string;
    kind: string;
    inputs: string;
    body: Buffer;
    computed_by: string | null;
    computed_at: Generated<Date>;
  };
  "project.drawing": {
    project_id: string;
    kind: string;
    schema_version: Generated<number>;
    doc: ColumnType<unknown, string, string>;
    version: Generated<number>;
    updated_by: string | null;
    updated_at: Timestamp;
  };
  /** Saved versions of the project's drawings (db/migrations/0046_drawing_versions.sql). */
  "project.drawing_version": {
    project_id: string;
    kind: string;
    version: number;
    schema_version: Generated<number>;
    doc: ColumnType<unknown, string, string>;
    saved_by: string | null;
    saved_at: Timestamp;
    agent_client: string | null;
    agent_tool: string | null;
    restored_from: number | null;
    /** The API token a script saved it with, or null for a person or an agent (migration 0073). */
    api_token_id: string | null;
    stats: ColumnType<Record<string, number> | null, string | null, string | null>;
  };
  "geo.population_layer": {
    id: Generated<string>;
    project_id: string;
    name: string;
    source: PopulationLayerSource;
    kind: PopulationLayerKind;
    status: Generated<PopulationLayerStatus>;
    error: string | null;
    progress: ColumnType<Record<string, unknown> | null, string | null, string | null>;
    licence: Generated<string>;
    source_url: Generated<string>;
    citation: Generated<string>;
    confidence: PopulationConfidence;
    reference_year: number | null;
    resolution_m: number | null;
    coverage: ColumnType<unknown, never, never>;
    people_total: Generated<number>;
    feature_count: Generated<number>;
    /** Bytes of the layer's features, measured when they were stored (migration 0066); null: not measured yet. */
    feature_bytes: ColumnType<string | null, string | null | undefined, string | null>;
    is_primary: Generated<boolean>;
    options: ColumnType<Record<string, unknown>, string, string>;
    created_by: string | null;
    created_at: Generated<Date>;
    updated_at: Timestamp;
  };
  "geo.population_feature": {
    layer_id: string;
    n: number;
    zone_id: string | null;
    people: number;
    geom: ColumnType<unknown, never, never>;
    /** Metres a point's people are spread over (migration 0044); null or 0: the cell holding it. */
    spread_m: ColumnType<number | null, number | null | undefined, number | null>;
  };
  "simulation.run": {
    id: Generated<string>;
    project_id: string;
    kind: RunKind;
    status: Generated<RunStatus>;
    input: ColumnType<unknown, string, string>;
    network: string;
    lines: string;
    progress: ColumnType<unknown, string | null, string | null>;
    result: ColumnType<unknown, string | null, string | null>;
    error: string | null;
    cancel_requested: Generated<boolean>;
    /** A simulation stops after the step it is on and is settled as paused (0041). */
    pause_requested: Generated<boolean>;
    job_id: string | null;
    created_by: string | null;
    created_at: Generated<Date>;
    started_at: Date | null;
    finished_at: Date | null;
    /** The agent connection that started the run (db/migrations/0008_agent_runs.sql), null for people. */
    agent_connection_id: Generated<string | null>;
    /** The run's street tiles, kept once per distinct set (db/migrations/0061_run_street_tiles.sql); null: none. */
    tiles_id: Generated<string | null>;
  };
  /** Street tiles of runs, gzipped JSON of OSM XML tiles, by the SHA-256 of `data` (0061). */
  "simulation.street_tiles": {
    id: string;
    data: Buffer;
    created_at: Generated<Date>;
  };
  /** The replay of a road run, gzipped JSON (db/migrations/0009_road_runs.sql). */
  "simulation.run_replay": {
    run_id: string;
    data: Buffer;
    created_at: Generated<Date>;
  };
  /** The parts of a simulation's replay, gzipped JSON each (db/migrations/0041_simulation_runs.sql). */
  "simulation.run_replay_part": {
    run_id: string;
    part: string;
    data: Buffer;
    created_at: Generated<Date>;
  };
  /** Comments on project objects (db/migrations/0016_comments.sql). */
  "collab.comment": {
    id: Generated<string>;
    project_id: string;
    object_type: string;
    object_id: string;
    parent_id: string | null;
    body: string;
    author_id: string | null;
    created_at: Generated<Date>;
    edited_at: Date | null;
    resolved_at: Date | null;
    resolved_by: string | null;
    /** Opened from a .mslab file (db/migrations/0029_file_comments_history.sql), with the names kept as text. */
    from_file: Generated<boolean>;
    file_author: string | null;
    file_resolved_by: string | null;
    /** The thread's status, on its first comment (db/migrations/0038_comment_status_mentions.sql). */
    status: Generated<"open" | "resolved" | "dismissed" | "archived">;
    /** The agent session that wrote it for `author_id`, and its client's name; null for people. */
    connection_id: Generated<string | null>;
    agent_name: Generated<string | null>;
    /** The people and agent sessions it @-mentions. */
    mention_users: Generated<string[]>;
    mention_agents: Generated<string[]>;
    /**
     * Where a map pin, street or street-strip thread is (WGS84), and the label it is listed by; null on other
     * threads and on replies (db/migrations/0039_comment_places.sql).
     */
    lng: Generated<number | null>;
    lat: Generated<number | null>;
    object_label: Generated<string | null>;
    /** The key of the draft it was sent from, so a resend gives it back (db/migrations/0057_comment_request_key.sql). */
    request_key: Generated<string | null>;
  };
  /** Comments a person has read, for the notices of new comments (db/migrations/0026_comment_read.sql). */
  "collab.comment_read": {
    user_id: string;
    comment_id: string;
    read_at: Generated<Date>;
  };
  /** Files a run saves next to its result, such as a demand run's OD matrices (0012_demand_runs.sql). */
  "simulation.run_file": {
    run_id: string;
    name: string;
    media_type: string;
    content: Buffer;
    created_at: Generated<Date>;
  };
  "project.member": {
    project_id: string;
    user_id: string;
    role: ProjectRole;
    added_by: string | null;
    created_at: Generated<Date>;
  };
  /** WMS and WMTS services an Admin added as map layers (db/migrations/0023_map_layer_services.sql). */
  "plugin.map_layer_service": {
    id: Generated<string>;
    kind: "wms" | "wmts" | "xyz";
    name: string;
    url: string;
    auth_type: "none" | "basic" | "query" | "header";
    auth_name: string | null;
    /** Password or key; never sent to browsers, logged or audited. */
    auth_secret: string | null;
    show_as: "basemap" | "overlay";
    attribution: string;
    layers: ColumnType<unknown, string, never>;
    /** Id of a service MobSimLab comes with (builtin-layers.ts); null for an Admin's. */
    builtin: string | null;
    hidden: Generated<boolean>;
    added_by: string | null;
    added_at: Generated<Date>;
  };
  "plugin.trusted_key": {
    id: Generated<string>;
    name: string;
    public_key: string;
    fingerprint: string;
    added_by: string | null;
    added_at: Generated<Date>;
  };
  "plugin.package": {
    plugin_id: string;
    version: string;
    manifest: ColumnType<unknown, string, string>;
    entry: ColumnType<unknown, string, string>;
    sha256: string;
    size_bytes: number;
    signature: "trusted" | "unsigned";
    signed_by: string | null;
    signer_name: string | null;
    installed_by: string | null;
    installed_at: Generated<Date>;
  };
  "plugin.file": {
    plugin_id: string;
    version: string;
    path: string;
    media_type: string;
    data: Buffer;
    sha256: string;
  };
  "project.plugin": {
    project_id: string;
    plugin_id: string;
    enabled: boolean;
    version: string | null;
    updated_by: string | null;
    updated_at: Timestamp;
  };
  "audit.record": {
    id: Generated<string>;
    chain: string;
    seq: string;
    at: Date;
    actor_id: string | null;
    action: string;
    object_type: string;
    object_id: string | null;
    before: unknown;
    after: unknown;
    reason: string | null;
  };
  /** WARN+ log entries, one partition per day (0010_logs.sql). The app role may only insert. */
  "logs.entry": {
    id: Generated<string>;
    at: ColumnType<Date, string | undefined, never>;
    level: string;
    origin: string;
    module: string | null;
    message: string;
    request_id: string | null;
    user_id: string | null;
    project_id: string | null;
    run_id: string | null;
    context: ColumnType<unknown, string | null, never>;
  };
}

/** Injection token for the Kysely instance. */
export const DATABASE = Symbol("DATABASE");
export type Database = Kysely<DB>;

/** Longest a query waits for a free connection of the pool, ms. */
export const POOL_WAIT_MS = 60_000;

/**
 * Limits of the API's own connections, ms: without them a request behind a stuck lock waited for good, and ten of
 * them took every connection (code review 2026-12-30, S5).
 */
export const DB_TIMEOUTS = {
  /** Waiting for a lock: less than POOL_WAIT_MS, so the requests behind it still get the connection. */
  lock_timeout: 30_000,
  /** One statement. Longer than a reverse proxy lets anyone wait for an answer; see {@link allowLongStatements}. */
  statement_timeout: 5 * 60_000,
  /** A transaction left open between two statements. */
  idle_in_transaction_session_timeout: 5 * 60_000,
};
/** Longest statement of work known to take long (copying or removing a large project), ms. */
export const LONG_STATEMENT_MS = 30 * 60_000;

/**
 * Purpose: let the statements of a transaction run for up to LONG_STATEMENT_MS, for work known to take long.
 * Inputs: the transaction. Side effects: only for the rest of the transaction.
 */
export async function allowLongStatements(tx: Database): Promise<void> {
  await sql`SELECT set_config('statement_timeout', ${String(LONG_STATEMENT_MS)}, true)`.execute(tx);
}

/**
 * Purpose: create the connection pool for the app role.
 * Inputs: validated config, and (tests) how long a query waits for a connection and the connections' timeouts. Output: a Kysely instance; no connection is opened until the first query.
 * Side effects: times every query (logging/timing.ts); logs errors of connections, idle or in use, such as the server closing them on a
 * restart, instead of letting them end the process; the pool opens a new connection for the next query.
 */
export function createDatabase(
  config: AppConfig,
  poolWaitMs = POOL_WAIT_MS,
  timeouts = DB_TIMEOUTS,
): Database {
  // Background jobs (imports) may hold a statement for long, and have a pool of their own unless they run in this
  // process (development, the desktop app), where one person's requests are all there is.
  const api = config.jobs === "queue" && !config.jobsProcess;
  const pool = new Pool({
    ...(api ? timeouts : {}),
    host: config.db.host,
    port: config.db.port,
    database: config.db.name,
    user: "mobsimlab_app",
    password: config.secrets.db_app_password,
    // The jobs process has a pool of its own (ADR-0054), so its jobs never take the connections pages need.
    max: config.dbPoolMax ?? 10,
    // A request waits this long for a connection when all are taken (by queries held up behind a lock, say), then
    // fails with an error instead of waiting, and the requests behind it, for good.
    connectionTimeoutMillis: poolWaitMs,
  });
  // The pool listens for errors only on idle connections, and passes them on here. A connection in use (a request's
  // query or transaction) that the server closes, as on a database restart, emits "error" with nobody listening,
  // which ended the API ("Connection terminated unexpectedly", 23 Dec 2026). So every connection gets a listener
  // of its own, which logs; a query on it fails with the error as before.
  pool.on("error", () => undefined);
  pool.on("connect", (client) =>
    client.on("error", (e) => new Logger("Database").warn(`Database connection closed: ${e.message}`)),
  );
  // Every query is timed for its request and slow ones are logged (logging/timing.ts).
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }), log: onQuery });
}
