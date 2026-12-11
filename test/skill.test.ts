import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import {
  SKILL_CACHE_SCOPE,
  SKILL_EXTENSION,
  SKILL_MD,
  SKILL_MIME_TYPE,
  SKILL_NAME,
  SKILL_TTL_MS,
  SKILL_URI
} from '../src/contract/skill';
import { TOOL_NAMES } from '../src/contract/tools';
import { VERSION } from '../src/version';
import { ENV, fakeUpstream, json } from './helpers';

const ROOT = join(import.meta.dirname, '..');
const ORIGIN = 'https://x.mcp.2-38.com';

function mcpPost(body: unknown, headers: Record<string, string> = {}) {
  return new Request(`${ORIGIN}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-11-25',
      ...headers
    },
    body: JSON.stringify(body)
  });
}

describe('bundled SKILL.md single source of truth', () => {
  it('matches skills/x-mcp/SKILL.md byte-for-byte', () => {
    const onDisk = readFileSync(join(ROOT, 'skills/x-mcp/SKILL.md'), 'utf8');
    expect(SKILL_MD).toBe(onDisk);
  });
});

describe('SEP-2640 Skills over MCP and HTTP skill endpoints', () => {
  const app = createApp({ fetch: fakeUpstream(() => json({})).fetch, log: () => {} });
  const expectedBytes = Buffer.byteLength(SKILL_MD, 'utf8');
  const expectedDigest = `sha256:${createHash('sha256').update(Buffer.from(SKILL_MD, 'utf8')).digest('hex')}`;

  it('advertises resources and io.modelcontextprotocol/skills capabilities in initialize', async () => {
    const response = await app.request(
      mcpPost({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } }
      }),
      undefined,
      ENV
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result: {
        capabilities: {
          resources?: Record<string, unknown>;
          tools?: Record<string, unknown>;
          extensions?: Record<string, unknown>;
        };
        instructions: string;
      };
    };

    expect(body.result.capabilities.resources).toEqual({});
    expect(body.result.capabilities.extensions).toEqual({ [SKILL_EXTENSION]: {} });
    expect(body.result.capabilities.tools).toEqual({ listChanged: true });
    expect(body.result.instructions).toContain(SKILL_URI);
    expect(body.result.instructions.length).toBeGreaterThanOrEqual(180);
    expect(body.result.instructions.length).toBeLessThanOrEqual(350);
  });

  it('responds to server/discover with capabilities, instructions and cache metadata', async () => {
    const response = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 2, method: 'server/discover', params: {} }),
      undefined,
      ENV
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result: {
        supportedVersions: string[];
        capabilities: Record<string, unknown>;
        instructions: string;
        ttlMs: number;
        cacheScope: string;
      };
    };

    expect(body.result.supportedVersions).toContain('2025-11-25');
    expect(body.result.capabilities).toEqual({
      resources: {},
      tools: { listChanged: true },
      extensions: { [SKILL_EXTENSION]: {} }
    });
    expect(body.result.instructions).toContain(SKILL_URI);
    expect(body.result.ttlMs).toBe(SKILL_TTL_MS);
    expect(body.result.cacheScope).toBe(SKILL_CACHE_SCOPE);
  });

  it('lists the x-mcp skill with verbatim frontmatter, exact SHA-256 digest and UTF-8 byte size', async () => {
    const response = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 3, method: 'skills/list', params: {} }),
      undefined,
      ENV
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result: {
        resultType: string;
        skills: {
          uri: string;
          frontmatter: Record<string, unknown>;
          resources: { uri: string; digest: string; size: number }[];
        }[];
        ttlMs: number;
        cacheScope: string;
      };
    };

    expect(body.result.resultType).toBe('complete');
    expect(body.result.ttlMs).toBe(SKILL_TTL_MS);
    expect(body.result.cacheScope).toBe(SKILL_CACHE_SCOPE);
    expect(body.result.skills).toHaveLength(1);

    const skill = body.result.skills[0]!;
    expect(skill.uri).toBe(SKILL_URI);
    expect(skill.frontmatter).toMatchObject({
      name: SKILL_NAME,
      version: VERSION,
      author: 'Kan Ninomiya / kandotrun',
      license: 'MIT',
      tags: ['mcp', 'x', 'twitter', 'social-media', 'search']
    });
    expect(typeof skill.frontmatter.description).toBe('string');
    expect((skill.frontmatter.description as string).length).toBeGreaterThan(20);

    expect(skill.resources).toEqual([
      {
        uri: SKILL_URI,
        digest: expectedDigest,
        size: expectedBytes
      }
    ]);
    expect(skill.resources[0]!.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('handles skills/get for known URI and returns JSON-RPC -32002 for unknown URI', async () => {
    const listBody = (await (
      await app.request(mcpPost({ jsonrpc: '2.0', id: 4, method: 'skills/list', params: {} }), undefined, ENV)
    ).json()) as { result: { skills: unknown[] } };

    const hit = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 5, method: 'skills/get', params: { uri: SKILL_URI } }),
      undefined,
      ENV
    );
    expect(hit.status).toBe(200);
    expect(await hit.json()).toEqual({
      jsonrpc: '2.0',
      id: 5,
      result: {
        resultType: 'complete',
        skill: listBody.result.skills[0],
        ttlMs: SKILL_TTL_MS,
        cacheScope: SKILL_CACHE_SCOPE
      }
    });

    const miss = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 6, method: 'skills/get', params: { uri: 'skill://x-mcp/UNKNOWN.md' } }),
      undefined,
      ENV
    );
    expect(miss.status).toBe(200);
    const missBody = (await miss.json()) as { error: { code: number; message: string } };
    expect(missBody.error.code).toBe(-32002);
  });

  it('lists and reads the skill resource and returns JSON-RPC -32002 on unknown resource URI', async () => {
    const listRes = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 7, method: 'resources/list', params: {} }),
      undefined,
      ENV
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      result: {
        resources: { uri: string; name: string; description: string; mimeType: string }[];
        ttlMs: number;
        cacheScope: string;
      };
    };
    expect(listBody.result.ttlMs).toBe(SKILL_TTL_MS);
    expect(listBody.result.cacheScope).toBe(SKILL_CACHE_SCOPE);
    expect(listBody.result.resources).toHaveLength(1);
    expect(listBody.result.resources[0]).toMatchObject({
      uri: SKILL_URI,
      name: SKILL_NAME,
      mimeType: SKILL_MIME_TYPE
    });
    expect(listBody.result.resources[0]!.description).toContain('https://x.mcp.2-38.com/mcp');

    const readHit = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 8, method: 'resources/read', params: { uri: SKILL_URI } }),
      undefined,
      ENV
    );
    expect(readHit.status).toBe(200);
    expect(await readHit.json()).toEqual({
      jsonrpc: '2.0',
      id: 8,
      result: {
        contents: [{ uri: SKILL_URI, mimeType: SKILL_MIME_TYPE, text: SKILL_MD }],
        ttlMs: SKILL_TTL_MS,
        cacheScope: SKILL_CACHE_SCOPE
      }
    });

    const readMiss = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 9, method: 'resources/read', params: { uri: 'skill://x-mcp/MISSING.md' } }),
      undefined,
      ENV
    );
    expect(readMiss.status).toBe(200);
    const missBody = (await readMiss.json()) as { error: { code: number } };
    expect(missBody.error.code).toBe(-32002);
  });

  it.each(['/skill.md', '/SKILL.md'])('serves exact SKILL_MD bytes on GET %s with markdown & cache headers', async (path) => {
    const response = await app.request(`${ORIGIN}${path}`, {}, ENV);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=3600, s-maxage=86400');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(await response.text()).toBe(SKILL_MD);
  });

  it('advertises SEP-2640 extension and skill URL in /.well-known/mcp.json while keeping legacy fields', async () => {
    const response = await app.request(`${ORIGIN}/.well-known/mcp.json`, {}, ENV);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      name: 'x-mcp',
      version: VERSION,
      transport: 'streamable-http',
      endpoint: `${ORIGIN}/mcp`,
      mcpServers: { x: { url: `${ORIGIN}/mcp` } },
      tools: [...TOOL_NAMES],
      extensions: [SKILL_EXTENSION],
      skills: [{ name: SKILL_NAME, uri: SKILL_URI, url: `${ORIGIN}/skill.md` }]
    });
  });

  it('accepts POST /mcp with Accept: application/json as well as application/json, text/event-stream', async () => {
    const jsonOnly = await app.request(
      mcpPost(
        {
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/list',
          params: {}
        },
        { Accept: 'application/json' }
      ),
      undefined,
      ENV
    );
    expect(jsonOnly.status).toBe(200);
    const body = (await jsonOnly.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);

    const rejected = await app.request(
      mcpPost({ jsonrpc: '2.0', id: 11, method: 'tools/list', params: {} }, { Accept: 'text/plain' }),
      undefined,
      ENV
    );
    expect(rejected.status).toBe(406);
  });
});
