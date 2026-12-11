/**
 * Tool contract: names (in tools/list order), titles, descriptions, input schemas and server instructions.
 * Input schemas never depend on configuration; SEARCH_ENABLED only changes wording.
 * Every v0.1 tool and parameter keeps working: names and order are fixed and constraints only loosen.
 */
import * as z from 'zod/v4';

export type Flags = { searchEnabled: boolean };

/** v0.1 tools first, in v0.1 order, then tools added in 0.2.0. */
export const TOOL_NAMES = [
  'search_posts',
  'get_post',
  'get_profile',
  'get_profile_statuses',
  'get_profile_media',
  'get_trends',
  'typeahead',
  'get_openapi',
  'get_profile_articles',
  'get_profile_followers',
  'get_profile_following',
  'get_post_reposts'
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true
} as const;

// ---------------------------------------------------------------------------------------------
// Shared parameter schemas

/** null means "omitted": some clients send null for unset optional parameters. Defaults still apply. */
const opt = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === null ? undefined : value), schema);

const E = {
  id: 'id must be a string: a post URL or the numeric post ID in quotes, e.g. "20" or "https://x.com/jack/status/20".',
  handle: 'handle must be a string of 1-512 characters, e.g. "nasa", "@nasa" or "https://x.com/nasa".',
  count: 'count must be a whole number from 1 to 100 (default 10).',
  cursor:
    'cursor must be the next_cursor string from a previous result of this tool, passed back unchanged (at most 8192 characters).',
  format: 'response_format must be "concise" (default) or "detailed".',
  feed: 'feed must be "latest" (default) or "top".',
  q: 'q must be a search string of 1-500 characters, e.g. "from:nasa artemis".',
  qTypeahead: 'q must be a string of 1-200 characters, e.g. "nasa".',
  bool: (name: string) => `${name} must be true or false (default false).`
} as const;

const countSchema = (description: string) =>
  opt(
    z
      .number({ error: E.count })
      .int({ error: E.count })
      .min(1, { error: E.count })
      .max(100, { error: E.count })
      .default(10)
      .describe(description)
  );

const countParam = countSchema('1-100 (default 10).');

const cursorParam = opt(
  z.string({ error: E.cursor }).max(8192, { error: E.cursor }).optional().describe('next_cursor.')
);

const responseFormat = opt(z.enum(['concise', 'detailed'], { error: E.format }).default('concise'));

const handleParam = z
  .string({ error: E.handle })
  .min(1, { error: E.handle })
  .max(512, { error: E.handle })
  .describe('@handle or profile URL.');

const postIdParam = z
  .string({ error: E.id })
  .min(1, { error: E.id })
  .max(512, { error: E.id })
  .describe('Post URL or ID string.');

const flag = (name: string, description: string) =>
  opt(z.boolean({ error: E.bool(name) }).default(false).describe(description));

// ---------------------------------------------------------------------------------------------
// Input shapes (raw zod shapes, as McpServer.registerTool expects)

export const inputShapes = {
  search_posts: {
    q: z.string({ error: E.q }).min(1, { error: E.q }).max(500, { error: E.q }).describe('X search query.'),
    feed: opt(z.enum(['latest', 'top'], { error: E.feed }).default('latest')),
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  },
  get_post: {
    id: postIdParam,
    response_format: responseFormat
  },
  get_profile: {
    handle: handleParam,
    include_about: flag('include_about', 'Include About account data.'),
    response_format: responseFormat
  },
  get_profile_statuses: {
    handle: handleParam,
    count: countParam,
    cursor: cursorParam,
    include_replies: flag('include_replies', 'Include replies.'),
    response_format: responseFormat
  },
  get_profile_media: {
    handle: handleParam,
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  },
  get_trends: {
    count: countSchema('1-100 (default 10), max 50.')
  },
  typeahead: {
    q: z.string({ error: E.qTypeahead }).min(1, { error: E.qTypeahead }).max(200, { error: E.qTypeahead }).describe('Partial name/topic.'),
    count: countParam
  },
  get_openapi: {},
  get_profile_articles: {
    handle: handleParam,
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  },
  get_profile_followers: {
    handle: handleParam,
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  },
  get_profile_following: {
    handle: handleParam,
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  },
  get_post_reposts: {
    id: postIdParam,
    count: countParam,
    cursor: cursorParam,
    response_format: responseFormat
  }
} satisfies Record<ToolName, z.ZodRawShape>;

export type ToolArgs<N extends ToolName> = z.output<z.ZodObject<(typeof inputShapes)[N]>>;
export type ResponseFormat = 'concise' | 'detailed';

// ---------------------------------------------------------------------------------------------
// Titles and descriptions

export function describeTools(flags: Flags): Record<ToolName, { title: string; description: string }> {
  const search = flags.searchEnabled;
  return {
    search_posts: {
      title: search ? 'Search X posts' : 'Search X posts (currently unavailable)',
      description: search
        ? 'Search public X posts. Returns paged posts. Example: {"q":"from:nasa"}.'
        : 'Currently unavailable; use get_profile_statuses or get_post. Returns paged posts.'
    },
    get_post: {
      title: 'Get X post',
      description: 'Get one public X post or Article by URL/ID. Returns {post}. Example: {"id":"20"}.'
    },
    get_profile: {
      title: 'Get X profile',
      description: 'Get one public X profile. Returns {user}. Example: {"handle":"nasa"}.'
    },
    get_profile_statuses: {
      title: 'Get profile posts',
      description: 'Get recent posts/reposts of an account. Returns paged posts. Example: {"handle":"nasa"}.'
    },
    get_profile_media: {
      title: 'Get profile media',
      description: 'Get media posts of an account. Returns paged posts. Example: {"handle":"nasa"}.'
    },
    get_trends: {
      title: 'Get X trends',
      description: 'Get current X trends. Returns {trends,returned}. Example: {"count":10}.'
    },
    typeahead: {
      title: search ? 'X typeahead' : 'X typeahead (currently unavailable)',
      description: search
        ? 'Suggest X accounts/topics. Returns {users,topics}. Example: {"q":"nasa"}.'
        : 'Currently unavailable; use get_profile. Returns {users,topics}.'
    },
    get_openapi: {
      title: 'Upstream summary (deprecated)',
      description: 'Deprecated. Returns static upstream endpoint summary. Example: {}.'
    },
    get_profile_articles: {
      title: 'Get profile Articles',
      description: 'Get X Articles of an account. Returns paged posts. Example: {"handle":"jack"}.'
    },
    get_profile_followers: {
      title: 'Get profile followers',
      description: 'List account followers. Returns paged users. Example: {"handle":"nasa"}.'
    },
    get_profile_following: {
      title: 'Get profile following',
      description: 'List accounts followed by a user. Returns paged users. Example: {"handle":"jack"}.'
    },
    get_post_reposts: {
      title: 'Get post reposters',
      description: 'List accounts that reposted a post. Returns paged users. Example: {"id":"20"}.'
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Server instructions (shown to the model by clients that support them, e.g. Claude Code)

export function instructions(flags: Flags): string {
  const search = flags.searchEnabled
    ? 'Use get_post for posts, get_profile_statuses for accounts, or search_posts for keywords.'
    : 'Keyword search (search_posts, typeahead) is unavailable; use get_post or get_profile_statuses.';
  return [
    'x-mcp provides read-only public X/Twitter data.',
    search,
    'Lists return {posts|users,returned,has_more,next_cursor?}; pass next_cursor as cursor.',
    'Errors return {error,code,retryable,hint}.',
    'Full guide: skill://x-mcp/SKILL.md'
  ].join(' ');
}
