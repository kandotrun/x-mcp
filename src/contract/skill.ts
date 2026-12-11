/**
 * Official Skills over MCP (SEP-2640 / io.modelcontextprotocol/skills) contract and metadata.
 * Single source of truth is skills/x-mcp/SKILL.md, bundled verbatim in skill-content.ts.
 */
import { SKILL_MD } from './skill-content';

export { SKILL_MD };

export const SKILL_EXTENSION = 'io.modelcontextprotocol/skills';
export const SKILL_URI = 'skill://x-mcp/SKILL.md';
export const SKILL_NAME = 'x-mcp';
export const SKILL_MIME_TYPE = 'text/markdown';
export const SKILL_TTL_MS = 3_600_000;
export const SKILL_CACHE_SCOPE = 'public' as const;
export const RESOURCE_NOT_FOUND_CODE = -32002;

export type FrontmatterValue = string | string[];
export type SkillFrontmatter = Record<string, FrontmatterValue>;

export type SkillResourceEntry = {
  uri: string;
  digest: string;
  size: number;
};

export type SkillEntry = {
  uri: string;
  frontmatter: SkillFrontmatter;
  resources: SkillResourceEntry[];
};

const SKILL_BYTES = new TextEncoder().encode(SKILL_MD);
export const SKILL_BYTE_LENGTH = SKILL_BYTES.byteLength;

/** Parses simple YAML frontmatter (scalars and string lists) from a Markdown file. */
export function parseFrontmatter(markdown: string): SkillFrontmatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!match?.[1]) return {};

  const result: SkillFrontmatter = {};
  let currentListKey: string | undefined;

  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;

    const listMatch = /^\s+-\s+(.*)$/.exec(line);
    if (listMatch && currentListKey !== undefined) {
      const existing = result[currentListKey];
      const item = unquote(listMatch[1] ?? '');
      if (Array.isArray(existing)) existing.push(item);
      continue;
    }

    const kvMatch = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (!kvMatch?.[1]) {
      currentListKey = undefined;
      continue;
    }

    const key = kvMatch[1];
    const rawValue = kvMatch[2];
    if (rawValue === undefined || rawValue.trim() === '') {
      result[key] = [];
      currentListKey = key;
    } else {
      result[key] = unquote(rawValue);
      currentListKey = undefined;
    }
  }

  return result;
}

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export const SKILL_FRONTMATTER: SkillFrontmatter = parseFrontmatter(SKILL_MD);

export const SKILL_DESCRIPTION: string =
  typeof SKILL_FRONTMATTER.description === 'string' ? SKILL_FRONTMATTER.description : '';

let cachedDigest: string | undefined;

/** Computes `sha256:<64 lowercase hex>` for the UTF-8 bytes of SKILL_MD using Web Crypto. */
export async function getSkillDigest(): Promise<string> {
  if (cachedDigest !== undefined) return cachedDigest;
  const hashBuffer = await crypto.subtle.digest('SHA-256', SKILL_BYTES);
  const hex = Array.from(new Uint8Array(hashBuffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
  cachedDigest = `sha256:${hex}`;
  return cachedDigest;
}

export async function getSkillEntry(): Promise<SkillEntry> {
  const digest = await getSkillDigest();
  return {
    uri: SKILL_URI,
    frontmatter: SKILL_FRONTMATTER,
    resources: [{ uri: SKILL_URI, digest, size: SKILL_BYTE_LENGTH }]
  };
}

export async function listSkillsResult() {
  return {
    resultType: 'complete' as const,
    skills: [await getSkillEntry()],
    ttlMs: SKILL_TTL_MS,
    cacheScope: SKILL_CACHE_SCOPE
  };
}

export async function getSkillResult() {
  return {
    resultType: 'complete' as const,
    skill: await getSkillEntry(),
    ttlMs: SKILL_TTL_MS,
    cacheScope: SKILL_CACHE_SCOPE
  };
}

export function listResourcesResult() {
  return {
    resources: [
      {
        uri: SKILL_URI,
        name: SKILL_NAME,
        description: SKILL_DESCRIPTION,
        mimeType: SKILL_MIME_TYPE
      }
    ],
    ttlMs: SKILL_TTL_MS,
    cacheScope: SKILL_CACHE_SCOPE
  };
}

export function readResourceResult() {
  return {
    contents: [
      {
        uri: SKILL_URI,
        mimeType: SKILL_MIME_TYPE,
        text: SKILL_MD
      }
    ],
    ttlMs: SKILL_TTL_MS,
    cacheScope: SKILL_CACHE_SCOPE
  };
}
