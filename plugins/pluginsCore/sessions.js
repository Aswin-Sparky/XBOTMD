const sessions = new Map();

function savePinSession(key, user, data) {
  sessions.set(key, {
    user,
    data,
  });
  setTimeout(() => sessions.delete(key), 10 * 60 * 1000);
}

function getPinSession(key) {
  return sessions.get(key);
}

module.exports = { savePinSession, getPinSession };
