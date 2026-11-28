import { UsageError } from './errors.js';

export const COMMANDS = [
  'recommend',
  'search',
  'get',
  'compare',
  'alternatives',
  'tasks',
  'categories',
  'help',
];

const GLOBAL_VALUE_FLAGS = new Set(['--base-url']);
const GLOBAL_BOOL_FLAGS = new Set(['--json', '--help', '-h', '--version', '-v']);

const COMMAND_VALUE_FLAGS = {
  recommend: new Set(),
  search: new Set([
    '--task',
    '--category',
    '--access',
    '--auth',
    '--since',
    '--sort',
    '--order',
    '--limit',
    '--offset',
    '--page',
  ]),
  get: new Set(),
  compare: new Set(),
  alternatives: new Set(['--limit', '--order']),
  tasks: new Set(),
  categories: new Set(),
  help: new Set(),
};

const COMMAND_BOOL_FLAGS = {
  recommend: new Set(),
  search: new Set(['--official', '--verified']),
  get: new Set(['--markdown', '--md']),
  compare: new Set(),
  alternatives: new Set(),
  tasks: new Set(),
  categories: new Set(),
  help: new Set(),
};

const VALID_SORTS = new Set(['relevance', 'newest', 'skills', 'name']);

function parsePositiveInt(raw, flagName) {
  if (!/^[1-9]\d*$/.test(raw)) {
    throw new UsageError(`Invalid value for ${flagName}: "${raw}" (expected a positive integer).`);
  }
  return Number.parseInt(raw, 10);
}

function parseNonNegativeInt(raw, flagName) {
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`Invalid value for ${flagName}: "${raw}" (expected a non-negative integer).`);
  }
  return Number.parseInt(raw, 10);
}

function splitOptionToken(token) {
  if (!token.startsWith('--')) return { flag: token, inlineValue: undefined };
  const eq = token.indexOf('=');
  if (eq === -1) return { flag: token, inlineValue: undefined };
  return { flag: token.slice(0, eq), inlineValue: token.slice(eq + 1) };
}

function readFlagValue(argv, index, flag, inlineValue) {
  if (inlineValue !== undefined) {
    if (inlineValue.length === 0) {
      throw new UsageError(`Missing value for ${flag}.`);
    }
    return { value: inlineValue, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined || (next.startsWith('-') && next !== '-')) {
    throw new UsageError(`Missing value for ${flag}.`);
  }
  return { value: next, nextIndex: index + 1 };
}

/**
 * Parse CLI argv (without node/script path) into a structured command request.
 */
export function parseArgs(argv) {
  const global = {
    json: false,
    baseUrl: undefined,
    help: false,
    version: false,
  };

  let command = null;
  const positionals = [];
  const rawFlags = {
    access: [],
    auth: [],
  };

  let afterDoubleDash = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (afterDoubleDash) {
      positionals.push(token);
      continue;
    }

    if (token === '--') {
      afterDoubleDash = true;
      continue;
    }

    if (token.startsWith('-') && token !== '-') {
      const { flag, inlineValue } = splitOptionToken(token);

      if (GLOBAL_BOOL_FLAGS.has(flag)) {
        if (inlineValue !== undefined) {
          throw new UsageError(`Option ${flag} does not accept a value.`);
        }
        if (flag === '--json') global.json = true;
        else if (flag === '--help' || flag === '-h') global.help = true;
        else if (flag === '--version' || flag === '-v') global.version = true;
        continue;
      }

      if (GLOBAL_VALUE_FLAGS.has(flag)) {
        const { value, nextIndex } = readFlagValue(argv, i, flag, inlineValue);
        i = nextIndex;
        global.baseUrl = value;
        continue;
      }

      if (!command) {
        throw new UsageError(
          `Unknown option: ${flag}. Run "agentswitchboard --help" for usage.`
        );
      }

      const allowedBool = COMMAND_BOOL_FLAGS[command];
      const allowedValue = COMMAND_VALUE_FLAGS[command];

      if (allowedBool.has(flag)) {
        if (inlineValue !== undefined) {
          throw new UsageError(`Option ${flag} does not accept a value.`);
        }
        if (flag === '--official') rawFlags.official = true;
        else if (flag === '--verified') rawFlags.verified = true;
        else if (flag === '--markdown' || flag === '--md') rawFlags.markdown = true;
        continue;
      }

      if (allowedValue.has(flag)) {
        const { value, nextIndex } = readFlagValue(argv, i, flag, inlineValue);
        i = nextIndex;
        switch (flag) {
          case '--task':
            rawFlags.task = value;
            break;
          case '--category':
            rawFlags.category = value;
            break;
          case '--access':
            rawFlags.access.push(value);
            break;
          case '--auth':
            rawFlags.auth.push(value);
            break;
          case '--since':
            rawFlags.since = value;
            break;
          case '--sort':
            if (!VALID_SORTS.has(value)) {
              throw new UsageError(
                `Invalid --sort value: "${value}". Expected one of: relevance, newest, skills, name.`
              );
            }
            rawFlags.sort = value;
            break;
          case '--order':
            if (value !== 'organic') {
              throw new UsageError(
                `Invalid --order value: "${value}". Expected "organic".`
              );
            }
            rawFlags.order = value;
            break;
          case '--limit':
            rawFlags.limit = parsePositiveInt(value, '--limit');
            break;
          case '--offset':
            rawFlags.offset = parseNonNegativeInt(value, '--offset');
            break;
          case '--page':
            rawFlags.page = parsePositiveInt(value, '--page');
            break;
          default:
            break;
        }
        continue;
      }

      throw new UsageError(
        `Unknown option for "${command}": ${flag}. Run "agentswitchboard ${command} --help" for usage.`
      );
    }

    if (!command) {
      if (!COMMANDS.includes(token)) {
        throw new UsageError(
          `Unknown command: "${token}". Valid commands: ${COMMANDS.filter((c) => c !== 'help').join(', ')}.`
        );
      }
      command = token;
      continue;
    }

    positionals.push(token);
  }

  if (global.version && !command) {
    return { kind: 'version', global };
  }

  if (!command || global.help || command === 'help') {
    const topic = command === 'help' ? positionals[0] ?? null : command;
    if (topic && !COMMANDS.includes(topic)) {
      throw new UsageError(
        `Unknown command: "${topic}". Valid commands: ${COMMANDS.filter((c) => c !== 'help').join(', ')}.`
      );
    }
    return { kind: 'help', topic: topic === 'help' ? null : topic, global };
  }

  switch (command) {
    case 'recommend': {
      const need = positionals.join(' ').trim();
      if (!need) {
        throw new UsageError(
          'Missing need. Usage: agentswitchboard recommend <need...>\nExample: agentswitchboard recommend "query Postgres and send email"'
        );
      }
      return { kind: 'recommend', need, global };
    }

    case 'search': {
      const query = positionals.join(' ').trim();
      const access = rawFlags.access
        .flatMap((v) => v.split(','))
        .map((v) => v.trim())
        .filter(Boolean);
      const auth = rawFlags.auth
        .flatMap((v) => v.split(','))
        .map((v) => v.trim())
        .filter(Boolean);
      return {
        kind: 'search',
        query,
        options: {
          task: rawFlags.task,
          category: rawFlags.category,
          access: access.length > 0 ? access.join(',') : undefined,
          official: Boolean(rawFlags.official),
          verified: Boolean(rawFlags.verified),
          auth: auth.length > 0 ? auth.join(',') : undefined,
          since: rawFlags.since,
          sort: rawFlags.sort,
          order: rawFlags.order,
          limit: rawFlags.limit,
          offset: rawFlags.offset,
          page: rawFlags.page,
        },
        global,
      };
    }

    case 'get': {
      if (positionals.length !== 1) {
        throw new UsageError(
          'Usage: agentswitchboard get <slug> [--markdown] [--json]'
        );
      }
      const markdown = Boolean(rawFlags.markdown);
      if (markdown && global.json) {
        throw new UsageError('Cannot combine --markdown and --json.');
      }
      return {
        kind: 'get',
        slug: positionals[0].trim(),
        markdown,
        global,
      };
    }

    case 'compare': {
      if (positionals.length < 2 || positionals.length > 3) {
        throw new UsageError(
          'Usage: agentswitchboard compare <slug1> <slug2> [slug3] [--json]'
        );
      }
      return {
        kind: 'compare',
        slugs: positionals.map((s) => s.trim()),
        global,
      };
    }

    case 'alternatives': {
      if (positionals.length !== 1) {
        throw new UsageError(
          'Usage: agentswitchboard alternatives <slug> [--limit <1-8>] [--order organic] [--json]'
        );
      }
      return {
        kind: 'alternatives',
        slug: positionals[0].trim(),
        options: {
          limit: rawFlags.limit,
          order: rawFlags.order,
        },
        global,
      };
    }

    case 'tasks': {
      if (positionals.length > 1) {
        throw new UsageError('Usage: agentswitchboard tasks [slug] [--json]');
      }
      return {
        kind: 'tasks',
        slug: positionals[0] ? positionals[0].trim() : null,
        global,
      };
    }

    case 'categories': {
      if (positionals.length > 0) {
        throw new UsageError('Usage: agentswitchboard categories [--json]');
      }
      return { kind: 'categories', global };
    }

    default:
      throw new UsageError(`Unknown command: "${command}".`);
  }
}
