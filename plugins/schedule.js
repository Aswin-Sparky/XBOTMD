const { Sparky, setSchedule, getSchedule, delSchedule } = require('../lib');

function formatDateTime(dateTime) {
  const regex = /^(\d{1,2}:\d{2}\s?(?:AM|PM))\s+(\d{1,2})-(\d{1,2})-(\d{4})$/i;
  if (regex.test(dateTime)) {
    const match = dateTime.match(regex);
    const time = match[1].trim().toUpperCase();
    const day = match[2].padStart(2, '0');
    const month = match[3].padStart(2, '0');
    const year = match[4];
    return `${time}/${year}-${month}-${day}`;
  }
  return false;
}

function reformatDateTime(formattedStr) {
  if (formattedStr && formattedStr.includes('/')) {
    const [timePart, datePart] = formattedStr.split('/');
    const [year, month, day] = datePart.split('-');
    return `${timePart} ${day}-${month}-${year}`;
  }
  return formattedStr || "Invalid Date";
}

function parseJidFromText(text) {
  const matches = (text || "").match(/[0-9]+(-[0-9]+|)@(g.us|s.whatsapp.net)/g);
  return matches && matches.length ? matches[0] : null;
}

Sparky({
  name: "setschedule",
  fromMe: true,
  category: "schedule",
  desc: "Set a scheduled message to be sent at a specific time"
}, async ({ m, args }) => {
  if (!m.quoted) {
    return await m.reply("Reply to the message you want to schedule!\n\n*Format:*\n.setschedule <jid>, <HH:MM AM/PM DD-MM-YYYY>\n*Example:*\n.setschedule 917012984396@s.whatsapp.net, 10:30 PM 19-11-2026");
  }

  if (!args || !args.includes(',')) {
    return await m.reply("-> *Example:*\n.setschedule <jid>, 10:30 PM 19-11-2026\nOr in current chat:\n.setschedule chat, 10:30 PM 19-11-2026");
  }

  const [idPart, ...timeParts] = args.split(',');
  const timeStr = timeParts.join(',').trim();

  let targetJid;
  if (idPart.trim().toLowerCase() === 'chat') {
    targetJid = m.jid;
  } else {
    targetJid = parseJidFromText(idPart.trim()) || (idPart.trim().replace(/[^0-9]/g, '') + '@s.whatsapp.net');
  }

  const formattedDate = formatDateTime(timeStr);
  if (!formattedDate) {
    return await m.reply("Invalid Date/Time format!\n\n*Correct Format:* `HH:MM AM/PM DD-MM-YYYY`\n*Example:* `10:30 PM 19-11-2026`");
  }

  const content = m.quoted.message;
  const res = await setSchedule(targetJid, formattedDate, "true", content);

  if (res.success) {
    return await m.reply(`Successfully scheduled message to be sent to ${targetJid} at ${timeStr}!`);
  } else {
    return await m.reply(`Failed to schedule: ${res.message}`);
  }
});

Sparky({
  name: "schedule",
  fromMe: true,
  category: "schedule",
  desc: "Set a scheduled message (alias for setschedule)"
}, async ({ m, args }) => {
  if (!m.quoted) {
    return await m.reply("Reply to the message you want to schedule!\n\n*Format:*\n.schedule <jid>, <HH:MM AM/PM DD-MM-YYYY>\n*Example:*\n.schedule 917012984396@s.whatsapp.net, 10:30 PM 19-11-2026");
  }

  if (!args || !args.includes(',')) {
    return await m.reply("*Example:*\n.schedule <jid>, 10:30 PM 19-11-2026\nOr in current chat:\n.schedule chat, 10:30 PM 19-11-2026");
  }

  const [idPart, ...timeParts] = args.split(',');
  const timeStr = timeParts.join(',').trim();

  let targetJid;
  if (idPart.trim().toLowerCase() === 'chat') {
    targetJid = m.jid;
  } else {
    targetJid = parseJidFromText(idPart.trim()) || (idPart.trim().replace(/[^0-9]/g, '') + '@s.whatsapp.net');
  }

  const formattedDate = formatDateTime(timeStr);
  if (!formattedDate) {
    return await m.reply("Invalid Date/Time format!\n\n*Correct Format:* `HH:MM AM/PM DD-MM-YYYY`\n*Example:* `10:30 PM 19-11-2026`");
  }

  const content = m.quoted.message;
  const res = await setSchedule(targetJid, formattedDate, "true", content);

  if (res.success) {
    return await m.reply(`Successfully scheduled message to be sent to ${targetJid} at ${timeStr}!`);
  } else {
    return await m.reply(`Failed to schedule: ${res.message}`);
  }
});

Sparky({
  name: "getschedule",
  fromMe: true,
  category: "schedule",
  desc: "List all scheduled messages"
}, async ({ m }) => {
  const { data } = await getSchedule();
  if (!data || data.length === 0) {
    return await m.reply("No active scheduled messages found.");
  }

  const list = data.map((item, index) => {
    const dateFormatted = reformatDateTime(item.date);
    const contentType = item.content ? Object.keys(item.content)[0] || 'text' : 'unknown';
    return `• *${index + 1}.*\n• *JID:* ${item.jid}\n• *Time:* ${dateFormatted}\n• *Type:* ${contentType}`;
  }).join("\n\n");

  return await m.reply(`*SCHEDULED MESSAGES*\n\n${list}`);
});

Sparky({
  name: "deleteschedule",
  fromMe: true,
  category: "schedule",
  desc: "Delete a scheduled message"
}, async ({ m, args }) => {
  if (!args || !args.includes(',')) {
    return await m.reply("-> *Example:*\n.deleteschedule <jid>, 10:30 PM 19-11-2026\nOr:\n.deleteschedule chat, 10:30 PM 19-11-2026");
  }

  const [idPart, ...timeParts] = args.split(',');
  const timeStr = timeParts.join(',').trim();

  let targetJid;
  if (idPart.trim().toLowerCase() === 'chat') {
    targetJid = m.jid;
  } else {
    targetJid = parseJidFromText(idPart.trim()) || (idPart.trim().replace(/[^0-9]/g, '') + '@s.whatsapp.net');
  }

  const formattedDate = formatDateTime(timeStr);
  if (!formattedDate) {
    return await m.reply("Invalid Date/Time format!\n\n*Format:* `HH:MM AM/PM DD-MM-YYYY`\n*Example:* `10:30 PM 19-11-2026`");
  }

  const result = await delSchedule(targetJid, formattedDate);
  if (!result.status) {
    return await m.reply("Schedule not found.");
  }
  return await m.reply("Schedule successfully deleted.");
});

Sparky({
  name: "delschedule",
  fromMe: true,
  category: "schedule",
  desc: "Delete a scheduled message (alias for deleteschedule)"
}, async ({ m, args }) => {
  if (!args || !args.includes(',')) {
    return await m.reply("*Example:*\n.delschedule <jid>, 10:30 PM 19-11-2026\nOr:\n.delschedule chat, 10:30 PM 19-11-2026");
  }

  const [idPart, ...timeParts] = args.split(',');
  const timeStr = timeParts.join(',').trim();

  let targetJid;
  if (idPart.trim().toLowerCase() === 'chat') {
    targetJid = m.jid;
  } else {
    targetJid = parseJidFromText(idPart.trim()) || (idPart.trim().replace(/[^0-9]/g, '') + '@s.whatsapp.net');
  }

  const formattedDate = formatDateTime(timeStr);
  if (!formattedDate) {
    return await m.reply("Invalid Date/Time format!\n\n*Format:* `HH:MM AM/PM DD-MM-YYYY`\n*Example:* `10:30 PM 19-11-2026`");
  }

  const result = await delSchedule(targetJid, formattedDate);
  if (!result.status) {
    return await m.reply("Schedule not found.");
  }
  return await m.reply("Schedule successfully deleted.");
});

