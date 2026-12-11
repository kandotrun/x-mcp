/** Builds one stateless McpServer per request and wires the tool and SEP-2640 skill contracts. */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  SUPPORTED_PROTOCOL_VERSIONS,
  type CallToolResult
} from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod/v4';
import { readConfig, type ConfigEnv } from './config';
import { errorResult, ToolError } from './contract/errors';
import { MAX_TOOL_INPUT_ELEMENTS } from './contract/limits';
import { internalError, invalidArguments } from './contract/messages';
import {
  getSkillResult,
  listResourcesResult,
  listSkillsResult,
  readResourceResult,
  RESOURCE_NOT_FOUND_CODE,
  SKILL_CACHE_SCOPE,
  SKILL_EXTENSION,
  SKILL_TTL_MS,
  SKILL_URI
} from './contract/skill';
import { describeTools, inputShapes, instructions, TOOL_ANNOTATIONS, TOOL_NAMES, type ToolArgs, type ToolName } from './contract/tools';
import * as handlers from './tools/handlers';
import type { ToolContext } from './tools/handlers';
import { createUpstreamClient, type FetchLike } from './upstream/client';
import { createSession, type LogLine, type SharedBudget } from './upstream/session';
import { VERSION } from './version';

const ServerDiscoverRequestSchema = z.object({
  method: z.literal('server/discover'),
  params: z.record(z.string(), z.unknown()).optional()
});

const ListSkillsRequestSchema = z.object({
  method: z.literal('skills/list'),
  params: z.record(z.string(), z.unknown()).optional()
});

const GetSkillRequestSchema = z.object({
  method: z.literal('skills/get'),
  params: z.object({ uri: z.string() })
});

export type ServerDeps = {
  fetch?: FetchLike;
  log?: (line: LogLine) => void;
  /** Upstream requests shared by every tool call this server handles (one server serves one HTTP request). */
  upstreamBudget?: number;
};

type Handler<N extends ToolName> = (args: ToolArgs<N>, context: ToolContext) => Promise<unknown>;

const HANDLERS: { [N in ToolName]: Handler<N> } = {
  search_posts: handlers.searchPosts,
  get_post: handlers.getPost,
  get_profile: handlers.getProfile,
  get_profile_statuses: handlers.getProfileStatuses,
  get_profile_media: handlers.getProfileMedia,
  get_trends: handlers.getTrends,
  typeahead: handlers.typeahead,
  get_openapi: handlers.getOpenapi,
  get_profile_articles: handlers.getProfileArticles,
  get_profile_followers: handlers.getProfileFollowers,
  get_profile_following: handlers.getProfileFollowing,
  get_post_reposts: handlers.getPostReposts
};

export const defaultLog = (line: LogLine) => console.log(JSON.stringify(line));

export function createServer(env: ConfigEnv | undefined, deps: ServerDeps = {}): McpServer {
  const log = deps.log ?? defaultLog;
  const config = readConfig(env, log);
  const flags = { searchEnabled: config.searchEnabled };
  const client = createUpstreamClient({ baseUrl: config.upstreamBaseUrl, ...(deps.fetch ? { fetch: deps.fetch } : {}) });
  const serverInstructions = instructions(flags);
  const server = new McpServer(
    { name: 'x-mcp', version: VERSION },
    {
      capabilities: {
        extensions: { [SKILL_EXTENSION]: {} }
      },
      instructions: serverInstructions,
      maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS
    }
  );
  // Register resources capability directly on the low-level Server so McpServer does not
  // overwrite it with { listChanged: true } (this server is stateless and has no push notifications).
  server.server.registerCapabilities({ resources: {} });
  const text = describeTools(flags);
  const shared: SharedBudget | undefined =
    deps.upstreamBudget === undefined ? undefined : { limit: deps.upstreamBudget, remaining: deps.upstreamBudget };

  // The SDK reports schema validation failures and unknown tools through its private createToolError(message), as
  // plain text. Route them through the same JSON error envelope as every other failure. test/tools.test.ts pins this.
  (server as unknown as { createToolError: (message: string) => CallToolResult }).createToolError = (message) =>
    errorResult(invalidArguments(message));

  for (const name of TOOL_NAMES) {
    const handler = HANDLERS[name] as Handler<ToolName>;
    server.registerTool(
      name,
      { title: text[name].title, description: text[name].description, inputSchema: inputShapes[name], annotations: TOOL_ANNOTATIONS },
      async (args: unknown) =>
        run(name, log, () =>
          handler(args as ToolArgs<ToolName>, { session: createSession(client, { log, ...(shared ? { shared } : {}) }), config })
        )
    );
  }

  // SEP-2640 (Skills over MCP) and MCP resource handlers.
  server.server.setRequestHandler(ServerDiscoverRequestSchema, async () => ({
    supportedVersions: [...SUPPORTED_PROTOCOL_VERSIONS],
    capabilities: {
      resources: {},
      tools: { listChanged: true },
      extensions: { [SKILL_EXTENSION]: {} }
    },
    instructions: serverInstructions,
    ttlMs: SKILL_TTL_MS,
    cacheScope: SKILL_CACHE_SCOPE
  }));

  server.server.setRequestHandler(ListSkillsRequestSchema, async () => listSkillsResult());

  server.server.setRequestHandler(GetSkillRequestSchema, async (request) => {
    if (request.params.uri !== SKILL_URI) {
      throw new McpError(RESOURCE_NOT_FOUND_CODE, `Skill not found: ${request.params.uri}`);
    }
    return getSkillResult();
  });

  server.server.setRequestHandler(ListResourcesRequestSchema, async () => listResourcesResult());

  server.server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: [] }));

  server.server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== SKILL_URI) {
      throw new McpError(RESOURCE_NOT_FOUND_CODE, `Resource not found: ${request.params.uri}`);
    }
    return readResourceResult();
  });

  return server;
}

async function run(name: ToolName, log: (line: LogLine) => void, call: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: 'text', text: JSON.stringify(await call()) }] };
  } catch (error) {
    if (error instanceof ToolError) return errorResult(error);
    log({ evt: 'internal_error', tool: name, message: error instanceof Error ? error.message : String(error) });
    return errorResult(internalError());
  }
}
