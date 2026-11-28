const {
	Sparky,
	isPublic
} = require("../lib/");

Sparky({
	name: "whois",
	fromMe: isPublic,
	category: "misc",
	desc: "Get profile information, bio, and image of a user"
}, async ({ m, client, args }) => {
	let user = m.quoted ? m.quoted.sender : (args ? args.replace(/[^0-9]/g, '') + '@s.whatsapp.net' : (m.mentions?.[0] || ''));
	if (!user || user === '@s.whatsapp.net') {
		return await m.reply("Reply to a user or mention someone!_\n_Example: " + m.prefix + "whois @user");
	}
	try {
		await m.react('⏳');
		let statusInfo;
		try {
			statusInfo = await client.fetchStatus(user);
		} catch {
			statusInfo = { status: "Hidden / Private", setAt: null };
		}

		let ppUrl;
		try {
			ppUrl = await client.profilePictureUrl(user, 'image');
		} catch {
			ppUrl = "https://i.ibb.co/sFjZh7S/6883ac4d6a92.jpg";
		}

		let name = (await client.getName(user)) || user.split('@')[0];
		let setAt = statusInfo?.setAt ? new Date(statusInfo.setAt).toLocaleString('en-US', {
			year: 'numeric',
			month: 'long',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric'
		}) : "Unknown";
		let about = statusInfo?.status || "None";
		let wm = 'https://wa.me/' + user.split('@')[0];

		const caption = `*User Information*\n\n` +
			`• *Name:* ${name}\n` +
			`• *Number:* +${user.split('@')[0]}\n` +
			`• *About:* ${about}\n` +
			`• *About Set Date:* ${setAt}\n` +
			`• *WhatsApp:* ${wm}`;

		return await m.sendFromUrl(ppUrl, { caption, quoted: m });
	} catch (e) {
		console.error("Whois error:", e);
		return await m.reply("Failed to fetch user information.");
	}
});

