function badgesOf(item) {
  const list = [];
  if (item.official) list.push('Official');
  if (item.verified) list.push('Verified');
  return list.length > 0 ? ` [${list.join(', ')}]` : '';
}

function formatList(values, fallback = 'none') {
  return Array.isArray(values) && values.length > 0 ? values.join(', ') : fallback;
}

function formatDate(iso) {
  if (!iso || typeof iso !== 'string') return null;
  return iso.slice(0, 10);
}

function formatCompareValue(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.length > 0 ? value.join(', ') : '—';
  if (typeof value === 'object' && typeof value.code === 'string') {
    return value.note ? `${value.code} (${value.note})` : value.code;
  }
  return String(value);
}

export function formatRecommend(data) {
  const lines = [];

  for (const rec of data.recommendations ?? []) {
    const pick = rec.pick;
    lines.push(`For "${rec.need}": ${pick.name} (${pick.slug})${badgesOf(pick)}`);

    const meta = [
      `Access: ${formatList(pick.accessMethods)}`,
      pick.authType ? `Auth: ${pick.authType}` : null,
      pick.lastChecked ? `Checked: ${pick.lastChecked}` : null,
      rec.task ? `Task: ${rec.task.slug}` : 'Source: search fallback',
    ].filter(Boolean);
    lines.push(`  ${meta.join(' | ')}`);

    const reasonParts = [rec.pickedBecause, rec.why].filter(Boolean);
    if (reasonParts.length > 0) {
      lines.push(`  Why: ${reasonParts.join(' ')}`);
    }

    if (rec.nextStep) {
      lines.push(`  Next step: ${rec.nextStep.label}`);
      const server = rec.nextStep.server;
      if (server?.url) {
        lines.push(`    MCP URL: ${server.url}`);
      } else if (server?.command) {
        const cmd = [server.command, ...(server.args ?? [])].join(' ');
        lines.push(`    MCP command: ${cmd}`);
      }
      if (rec.nextStep.url) {
        lines.push(`    Docs: ${rec.nextStep.url}`);
      }
      if (rec.nextStep.note) {
        lines.push(`    Note: ${rec.nextStep.note}`);
      }
    }

    if (Array.isArray(rec.limitations) && rec.limitations.length > 0) {
      lines.push(`  Limitations: ${rec.limitations.join('; ')}`);
    }
    if (Array.isArray(rec.unmet) && rec.unmet.length > 0) {
      lines.push(`  Unmet: ${rec.unmet.join('; ')}`);
    }
    if (Array.isArray(rec.alternatives) && rec.alternatives.length > 0) {
      const alts = rec.alternatives.map((a) => `${a.name} (${a.slug})`).join(', ');
      lines.push(`  Alternatives: ${alts}`);
    }
    lines.push(`  Listing: ${pick.url}`);
    lines.push('');
  }

  for (const item of data.unmatched ?? []) {
    const nearest = (item.nearestTasks ?? []).map((t) => t.slug).join(', ');
    lines.push(
      `No pick for "${item.need}"${nearest ? ` — closest tasks: ${nearest}` : ''}.`
    );
  }

  if (data.stackUrl) {
    lines.push(`Stack: ${data.stackUrl}`);
  }
  if (data.operatorUrl) {
    lines.push(`Operator: ${data.operatorUrl}`);
  }
  for (const note of data.notes ?? []) {
    lines.push(`Note: ${note}`);
  }

  return lines.join('\n').trimEnd();
}

export function formatSearch(data) {
  const agents = data.agents ?? [];
  if (agents.length === 0) {
    return 'No matching listings found (total: 0).';
  }

  const start = (data.offset ?? 0) + 1;
  const end = (data.offset ?? 0) + agents.length;
  const sincePart = data.since ? ` (since ${data.since})` : '';
  const lines = [`Showing ${start}-${end} of ${data.total} listings${sincePart}:`, ''];

  for (const agent of agents) {
    lines.push(`${agent.name} (${agent.slug})${badgesOf(agent)}`);
    if (agent.description) {
      lines.push(`  ${agent.description}`);
    }
    const meta = [
      `Access: ${formatList(agent.accessMethods)}`,
      agent.categories?.length ? `Categories: ${agent.categories.join(', ')}` : null,
      agent.url,
    ].filter(Boolean);
    lines.push(`  ${meta.join(' | ')}`);
    lines.push('');
  }

  if (data.next) {
    const nextOffset = (data.offset ?? 0) + (data.limit ?? agents.length);
    lines.push(`More results: re-run with --offset ${nextOffset} --limit ${data.limit}`);
  }

  return lines.join('\n').trimEnd();
}

export function formatAgent(agent) {
  const lines = [];
  lines.push(`${agent.name} (${agent.slug})${badgesOf(agent)}`);

  const providerLine = [
    agent.provider ? `Provider: ${agent.provider}` : null,
    agent.officialVendor ? `Official vendor: ${agent.officialVendor}` : null,
    `Access: ${formatList(agent.accessMethods)}`,
    agent.authType ? `Auth: ${agent.authType}` : null,
  ].filter(Boolean);
  lines.push(providerLine.join(' | '));

  const truthParts = [
    agent.pricing ? `Pricing: ${agent.pricing}` : null,
    agent.openSource === true
      ? `Open source${agent.license ? ` (${agent.license})` : ''}`
      : agent.openSource === false
        ? 'Closed source'
        : null,
    Array.isArray(agent.deployment) && agent.deployment.length > 0
      ? `Deployment: ${agent.deployment.join(', ')}`
      : null,
    agent.lifecycle ? `Lifecycle: ${agent.lifecycle}` : null,
  ].filter(Boolean);
  if (truthParts.length > 0) {
    lines.push(truthParts.join(' | '));
  }
  if (agent.lifecycleNote) {
    lines.push(`Lifecycle note: ${agent.lifecycleNote}`);
  }

  if (agent.description) {
    lines.push('');
    lines.push(agent.description);
  }

  lines.push('');
  if (agent.url) lines.push(`Listing:    ${agent.url}`);
  if (agent.homepage) lines.push(`Homepage:   ${agent.homepage}`);
  if (agent.quickstartUrl) lines.push(`Quickstart: ${agent.quickstartUrl}`);
  if (agent.pricingUrl) lines.push(`Pricing:    ${agent.pricingUrl}`);

  const use = agent.useItNow;
  if (use && (use.mcp || use.cli || use.api || use.extension)) {
    lines.push('');
    lines.push('Use it now:');
    if (use.mcp) {
      if (use.mcp.endpoint) lines.push(`  MCP URL:     ${use.mcp.endpoint}`);
      if (use.mcp.command) lines.push(`  MCP command: ${use.mcp.command}`);
      if (use.mcp.claudeCodeCommand) {
        lines.push(`  Claude Code: ${use.mcp.claudeCodeCommand}`);
      }
      if (use.mcp.clientConfig) {
        lines.push(`  MCP config:  ${JSON.stringify(use.mcp.clientConfig)}`);
      }
      if (use.mcp.docsUrl) lines.push(`  MCP docs:    ${use.mcp.docsUrl}`);
    }
    if (use.cli) {
      if (use.cli.install?.command) {
        lines.push(`  CLI install: ${use.cli.install.command} (${use.cli.install.type})`);
      }
      if (use.cli.docsUrl) lines.push(`  CLI docs:    ${use.cli.docsUrl}`);
    }
    if (use.api) {
      if (use.api.baseUrl) lines.push(`  API base:    ${use.api.baseUrl}`);
      if (use.api.auth) lines.push(`  API auth:    ${use.api.auth}`);
      if (use.api.docsUrl) lines.push(`  API docs:    ${use.api.docsUrl}`);
    }
    if (use.extension?.url) {
      lines.push(`  Extension:   ${use.extension.url}`);
    }
  }

  if (Array.isArray(agent.skills) && agent.skills.length > 0) {
    lines.push('');
    lines.push(`Skills (${agent.skills.length}):`);
    for (const skill of agent.skills) {
      lines.push(`  - ${skill.name}: ${skill.description}`);
    }
  }

  if (Array.isArray(agent.limitations) && agent.limitations.length > 0) {
    lines.push('');
    lines.push('Limitations:');
    for (const item of agent.limitations) {
      lines.push(`  - ${item}`);
    }
  }

  if (Array.isArray(agent.categories) && agent.categories.length > 0) {
    lines.push('');
    lines.push(`Categories: ${agent.categories.join(', ')}`);
  }
  if (Array.isArray(agent.tags) && agent.tags.length > 0) {
    lines.push(`Tags: ${agent.tags.join(', ')}`);
  }
  const updated = formatDate(agent.updatedAt);
  if (updated) {
    lines.push(`Updated: ${updated}`);
  }

  return lines.join('\n').trimEnd();
}

export function formatCompare(data) {
  const lines = [];
  lines.push(data.title);
  if (data.intro) {
    lines.push(data.intro);
  }
  if (data.url) {
    lines.push(`URL: ${data.url}`);
  }

  const agents = data.agents ?? [];
  const hasSetsApart = agents.some((a) => Array.isArray(a.setsApart) && a.setsApart.length > 0);
  if (hasSetsApart) {
    lines.push('');
    lines.push('What sets each apart:');
    for (const agent of agents) {
      const facts =
        Array.isArray(agent.setsApart) && agent.setsApart.length > 0
          ? agent.setsApart.join('; ')
          : 'No unique highlights';
      lines.push(`  ${agent.name} (${agent.slug}): ${facts}`);
    }
  }

  if (Array.isArray(data.rows) && data.rows.length > 0) {
    lines.push('');
    lines.push('Comparison:');
    for (const row of data.rows) {
      const sameTag = row.same ? ' (same)' : '';
      lines.push(`  ${row.label}${sameTag}:`);
      for (const agent of agents) {
        const val = formatCompareValue(row.values?.[agent.slug]);
        lines.push(`    ${agent.name}: ${val}`);
      }
    }
  }

  if (Array.isArray(data.notes) && data.notes.length > 0) {
    lines.push('');
    for (const note of data.notes) {
      lines.push(`Note: ${note}`);
    }
  }

  return lines.join('\n').trimEnd();
}

export function formatAlternatives(data) {
  const lines = [];
  lines.push(
    `Alternatives to ${data.agent.name} (${data.agent.slug}) — ${data.total} found:`
  );
  if (data.basis) {
    lines.push(data.basis);
  }

  const alts = data.alternatives ?? [];
  if (alts.length > 0) {
    lines.push('');
    for (const alt of alts) {
      lines.push(`${alt.name} (${alt.slug})${badgesOf(alt)}`);
      if (alt.why) {
        lines.push(`  ${alt.why}`);
      }
      const meta = [
        `Shared access: ${formatList(alt.sharedAccess)}`,
        alt.authType ? `Auth: ${alt.authType}` : null,
        alt.url,
      ].filter(Boolean);
      lines.push(`  ${meta.join(' | ')}`);
      lines.push('');
    }
  }

  if (data.compareUrl) {
    lines.push(`Compare top picks: ${data.compareUrl}`);
  }
  if (data.url) {
    lines.push(`Alternatives page: ${data.url}`);
  }

  return lines.join('\n').trimEnd();
}

export function formatTasks(data) {
  // Single task detail: GET /api/tasks/<slug>
  if (Array.isArray(data.agents)) {
    const lines = [];
    lines.push(
      `I need to ${data.label} (${data.slug}) — ${data.count} tools (${data.official} official)`
    );
    if (data.blurb) lines.push(data.blurb);
    lines.push('');

    for (const agent of data.agents) {
      lines.push(`${agent.name} (${agent.slug})${badgesOf(agent)}`);
      if (agent.why) {
        lines.push(`  ${agent.why}`);
      } else if (agent.description) {
        lines.push(`  ${agent.description}`);
      }
      const meta = [
        `Access: ${formatList(agent.accessMethods)}`,
        agent.authType ? `Auth: ${agent.authType}` : null,
        agent.url,
      ].filter(Boolean);
      lines.push(`  ${meta.join(' | ')}`);
      lines.push('');
    }

    if (Array.isArray(data.relatedTasks) && data.relatedTasks.length > 0) {
      lines.push(`Related tasks: ${data.relatedTasks.join(', ')}`);
    }
    if (data.url) {
      lines.push(`Task page: ${data.url}`);
    }
    return lines.join('\n').trimEnd();
  }

  // Task list: GET /api/tasks
  const tasks = data.tasks ?? [];
  const lines = [`${data.total ?? tasks.length} tasks:`, ''];
  for (const task of tasks) {
    lines.push(
      `${task.slug} — ${task.label} (${task.count} tools, ${task.official} official)`
    );
    if (task.blurb) {
      lines.push(`  ${task.blurb}`);
    }
  }
  return lines.join('\n').trimEnd();
}

export function formatCategories(data) {
  const categories = data.categories ?? [];
  const lines = [`${categories.length} categories:`, ''];
  for (const cat of categories) {
    lines.push(`${cat.slug} — ${cat.name} (${cat.agentCount})`);
    if (cat.description) {
      lines.push(`  ${cat.description}`);
    }
  }
  return lines.join('\n').trimEnd();
}
