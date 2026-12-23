import type { Risk } from '../catalog/types.ts';
import type { Secret } from '../moodle/secret.ts';

export type Surface = 'hybrid' | 'curated' | 'full';

/** What an agent may do. Everything here can only narrow what the Moodle token already permits. */
export interface PolicyConfig {
  /** Ceiling on risk. Beats every other rule. Default `read`. */
  access: Risk;
  /** Function-name patterns (`*` wildcard). Empty means all. Only narrows. */
  allow: string[];
  /** Function-name patterns. Always wins. */
  deny: string[];
  /** Exact names of `blocked` functions to permit. `access`, `allow` and `deny` still apply. */
  unblock: string[];
  /**
   * Which calls need a human to confirm. `risky` (default): destructive calls plus functions flagged
   * `sends` or `privilege`. `writes`: everything that is not a read.
   */
  confirm: 'risky' | 'writes' | 'never';
}

export interface SurfaceConfig {
  surface: Surface;
  /** Toolset names, `default` or `all`. */
  toolsets: string[];
  /** Extra tools by exact name. */
  tools: string[];
  /** Tools to remove by exact name. Always wins. */
  excludeTools: string[];
  /** Characters of JSON one result may use. Default 24000. */
  maxResultChars: number;
}

export interface SiteConfig {
  /** https, or http for a loopback host only. No credentials, query, fragment or trailing slash. */
  url: string;
  token: Secret;
  timeoutMs: number;
  maxConcurrency: number;
  /** Path to the JSON printed by docker/export-functions.php on this site (a MoodleDump). */
  catalog?: string;
  /** Role short name to id, e.g. { student: 5 }. Core Moodle has no way to list roles. */
  roles: Record<string, number>;
}

export type TransportConfig =
  | { kind: 'stdio' }
  | {
      kind: 'http';
      host: string;
      port: number;
      /** Required unless `host` is loopback. */
      bearer?: Secret;
      allowedHosts: string[];
      /** Exact browser origins. Empty (default): any request with an Origin header is refused. */
      allowedOrigins: string[];
    };

/** One process serves one site as one Moodle user. For several sites, run several servers. */
export interface AppConfig {
  site: SiteConfig;
  policy: PolicyConfig;
  surface: SurfaceConfig;
  transport: TransportConfig;
  /** Directory for upload and download. Unset: files can only be read inline as text. */
  filesRoot?: string;
  /** Path of the JSON-lines audit log; stderr when unset. */
  auditLog?: string;
}
