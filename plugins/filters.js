const { Sparky } = require("../lib");
const { escapeRegex } = require("./pluginsCore/utils");
const {
  setFilter, deleteFilter, getFilter,
  setGFilter, deleteGFilter, getGFilter,
  setDFilter, deleteDFilter, getDFilter
} = require("../lib/database/filters");

Sparky(
  {
    name: "filter",
    fromMe: true,
    desc: "Set filter (autoreply)",
    category: "utility",
  },
  async ({ m }) => {
    return await m.reply(
      `There are three types of filter:\n\n` +
      `1 ${m.prefix}cfilter - Sets filter in specific group/chat\n\n` +
      `2 ${m.prefix}dfilter - Sets filter in all DMs (inbox)\n\n` +
      `3 ${m.prefix}gfilter - Sets filter in all groups\n\n` +
      `Use ${m.prefix}stop command to delete a filter\n\n` +
      `(Example: ${m.prefix}cfilter "Hi" "Hello")`
    );
  }
);

Sparky(
  {
    name: "stop",
    fromMe: true,
    desc: "Stop/delete a filter",
    category: "utility",
  },
  async ({ m }) => {
    return await m.reply(
      `To stop (delete) a filter, use:\n\n` +
      `1 ${m.prefix}cstop - Deletes filter in specific group/chat\n\n` +
      `2 ${m.prefix}dstop - Deletes filter in all DMs (inbox)\n\n` +
      `3 ${m.prefix}gstop - Deletes filter in all groups\n\n` +
      `(Example: ${m.prefix}cstop "hello")`
    );
  }
);

Sparky(
  {
    name: "cfilter",
    fromMe: true,
    desc: "Adds custom filter (autoreply) in specific chat",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm);
    if (m.quoted && m.quoted.text && matches && matches.length > 0) {
      const pattern = matches[0].replace(/['"“]+/g, "").trim();
      await setFilter(m.jid, pattern, m.quoted.text, matches[0][0] === "'");
      return await m.reply(`Set "${pattern}" to this chat's filter.`);
    }

    if (!matches) {
      const filters = await getFilter(m.jid);
      if (!filters || filters.length === 0) {
        return await m.reply("No filters set in this chat.");
      }
      let msg = "_Your filters in this chat:_\n\n";
      filters.forEach((f) => {
        msg += "```" + f.pattern + "```\n";
      });
      return await m.reply(msg.trim());
    }

    if (matches.length < 2) {
      return await m.reply(`Wrong format! Use: \`${m.prefix}cfilter "input" "output"\``);
    }

    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const text = matches[1].replace(/['"“]+/g, "").replace(/#/g, "\n");
    await setFilter(m.jid, pattern, text, matches[0][0] === "'");
    return await m.reply(`Successfully set "${pattern}" as filter in this chat.`);
  }
);

Sparky(
  {
    name: "gfilter",
    fromMe: true,
    desc: "Adds global filter (autoreply) in all groups",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm);
    if (m.quoted && m.quoted.text && matches && matches.length > 0) {
      const pattern = matches[0].replace(/['"“]+/g, "").trim();
      await setGFilter(pattern, m.quoted.text, matches[0][0] === "'");
      return await m.reply(`Set "${pattern}" to all groups' filter.`);
    }

    if (!matches) {
      const filters = await getGFilter();
      if (!filters || filters.length === 0) {
        return await m.reply("No filters set to all groups.");
      }
      let msg = "_Your global group filters:_\n\n";
      filters.forEach((f) => {
        msg += "```" + f.pattern + "```\n";
      });
      return await m.reply(msg.trim());
    }

    if (matches.length < 2) {
      return await m.reply(`Wrong format! Use: \`${m.prefix}gfilter "input" "output"\``);
    }

    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const text = matches[1].replace(/['"“]+/g, "").replace(/#/g, "\n");
    await setGFilter(pattern, text, matches[0][0] === "'");
    return await m.reply(`Successfully set "${pattern}" to all groups' filter.`);
  }
);

Sparky(
  {
    name: "dfilter",
    fromMe: true,
    desc: "Adds custom filter in all DM/PM/inbox",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm);
    if (m.quoted && m.quoted.text && matches && matches.length > 0) {
      const pattern = matches[0].replace(/['"“]+/g, "").trim();
      await setDFilter(pattern, m.quoted.text, matches[0][0] === "'");
      return await m.reply(`Set "${pattern}" to DM filter.`);
    }

    if (!matches) {
      const filters = await getDFilter();
      if (!filters || filters.length === 0) {
        return await m.reply("No filters set in DM.");
      }
      let msg = "_Your DM filters:_\n\n";
      filters.forEach((f) => {
        msg += "```" + f.pattern + "```\n";
      });
      return await m.reply(msg.trim());
    }

    if (matches.length < 2) {
      return await m.reply(`Wrong format! Use: \`${m.prefix}dfilter "input" "output"\``);
    }

    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const text = matches[1].replace(/['"“]+/g, "").replace(/#/g, "\n");
    await setDFilter(pattern, text, matches[0][0] === "'");
    return await m.reply(`Successfully set "${pattern}" to DM filter.`);
  }
);

Sparky(
  {
    name: "cstop",
    fromMe: true,
    desc: "Deletes a filter from specific chat",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm) || (raw.trim() ? [raw.trim()] : null);
    if (!matches || !matches[0]) {
      return await m.reply(`Wrong format!\n*Example:* \`${m.prefix}cstop "hello"\``);
    }
    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const del = await deleteFilter(m.jid, pattern);
    if (!del) {
      return await m.reply("There are no filters like this in this chat.");
    }
    return await m.reply(`Successfully deleted filter "${pattern}" from this chat.`);
  }
);

Sparky(
  {
    name: "gstop",
    fromMe: true,
    desc: "Deletes a global group filter",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm) || (raw.trim() ? [raw.trim()] : null);
    if (!matches || !matches[0]) {
      return await m.reply(`Wrong format!\n*Example:* \`${m.prefix}gstop "hello"\``);
    }
    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const del = await deleteGFilter(pattern);
    if (!del) {
      return await m.reply("There are no Group filters like this.");
    }
    return await m.reply(`Successfully deleted "${pattern}" from all groups' filter.`);
  }
);

Sparky(
  {
    name: "dstop",
    fromMe: true,
    desc: "Deletes a DM filter",
    category: "utility",
  },
  async ({ m, args }) => {
    const raw = args || "";
    const matches = raw.match(/['"“](.*?)['"“]/gsm) || (raw.trim() ? [raw.trim()] : null);
    if (!matches || !matches[0]) {
      return await m.reply(`Wrong format!\n*Example:* \`${m.prefix}dstop "hello"\``);
    }
    const pattern = matches[0].replace(/['"“]+/g, "").trim();
    const del = await deleteDFilter(pattern);
    if (!del) {
      return await m.reply("There are no DM filters like this.");
    }
    return await m.reply(`Successfully deleted "${pattern}" from all DMs filter.`);
  }
);

Sparky(
  {
    on: "text",
    fromMe: false,
  },
  async ({ m }) => {
    if (!m.body || m.fromMe) return;
    const bodyLower = m.body.toLowerCase().trim();

    // 1. Specific chat filters
    const chatFilters = await getFilter(m.jid);
    if (chatFilters && chatFilters.length > 0) {
      for (const f of chatFilters) {
        const regex = f.regex ? new RegExp(f.pattern, "i") : new RegExp(`\\b(${escapeRegex(f.pattern)})\\b`, "i");
        if (regex.test(bodyLower)) {
          return await m.reply(f.text);
        }
      }
    }

    // 2. Group filters (if group)
    if (m.isGroup) {
      const gFilters = await getGFilter();
      if (gFilters && gFilters.length > 0) {
        for (const f of gFilters) {
          const regex = f.regex ? new RegExp(f.pattern, "i") : new RegExp(`\\b(${escapeRegex(f.pattern)})\\b`, "i");
          if (regex.test(bodyLower)) {
            return await m.reply(f.text);
          }
        }
      }
    }

    // 3. DM filters (if not group)
    if (!m.isGroup) {
      const dFilters = await getDFilter();
      if (dFilters && dFilters.length > 0) {
        for (const f of dFilters) {
          const regex = f.regex ? new RegExp(f.pattern, "i") : new RegExp(`\\b(${escapeRegex(f.pattern)})\\b`, "i");
          if (regex.test(bodyLower)) {
            return await m.reply(f.text);
          }
        }
      }
    }
  }
);

