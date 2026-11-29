
const { Sparky, ytEngine, ytHelpers } = require("../lib");
const { sendTextMessage } = ytHelpers;
const { helpPrefix } = require("./pluginsCore/utils");

Sparky(
  {
    name: "ytlogin",
    fromMe: true,
    desc: "Sign in to YouTube",
    category: "youtube",
  },
  async ({ m, client, args }) => {
    const arg = (args || "").trim().toLowerCase();
    const loggedIn = await ytEngine.isLoggedIn();

    if (arg === "status") {
      return sendTextMessage(
        m,
        loggedIn ? "Signed in to YouTube." : "Not signed in to YouTube.",
        client
      );
    }

    if (loggedIn && arg !== "force") {
      return sendTextMessage(
        m,
        `Already signed in.\n${helpPrefix()}ytlogout to sign out, ${helpPrefix()}ytlogin force to sign in again.`,
        client
      );
    }

    await new Promise((resolve) => {
      ytEngine
        .login(async ({ verification_url, user_code, expires_in }) => {
          await sendTextMessage(
            m,
            `*YouTube login*\n\n1. Open ${verification_url}\n2. Enter *${user_code}*\n3. Choose an account and allow access\n\nUse a spare account. The code expires in ${Math.round(expires_in / 60)} minutes.`,
            client
          ).catch(() => {});

          await client.sendMessage(m.jid, { text: user_code });
          resolve();
        })
        .then(() => sendTextMessage(m, "Signed in to YouTube.", client))
        .catch((error) =>
          sendTextMessage(m, `YouTube login failed: ${error.message}`, client)
        )
        .catch(() => {})
        .finally(resolve);
    });
  }
);

Sparky(
  {
    name: "ytlogout",
    fromMe: true,
    desc: "Sign out of YouTube",
    category: "youtube",
  },
  async ({ m, client }) => {
    await ytEngine.logout();
    await sendTextMessage(m, "Signed out of YouTube.", client);
  }
);
