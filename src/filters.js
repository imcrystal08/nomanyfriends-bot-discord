const { db } = require('./database');

const DEFAULT_BLOCKED_WORDS = [
  'free nitro',
  'steam gift',
  'airdrop claim',
  'crypto giveaway',
  'seed phrase',
  'private key',
  'anjg',
  'anjing',
  'bangsat',
  'kontol',
  'memek',
  'ngentot',
];

const DEFAULT_BLOCKED_DOMAINS = [
  'discord-nitro.com',
  'steamcommunity-login.com',
  'free-nitro-claim.ru',
  'iplogger.org',
  'grabify.link',
  'blasze.com',
  'canarytokens.com',
];

const URL_REGEX = /https?:\/\/[^\s<>]+/gi;
const DISCORD_INVITE_REGEX = /(discord\.gg\/|discord\.com\/invite\/|discordapp\.com\/invite\/)[a-zA-Z0-9-]+/gi;

const spamTracker = new Map();

function extractDomains(text) {
  const matches = text.match(URL_REGEX) || [];
  const domains = [];
  for (const rawUrl of matches) {
    try {
      const cleaned = rawUrl.replace(/[)\]>.,!?;:'"]+$/, '');
      const hostname = new URL(cleaned).hostname.toLowerCase().replace(/^www\./, '');
      if (hostname) domains.push({ url: cleaned, hostname });
    } catch {
      // Abaikan URL tidak valid
    }
  }
  return domains;
}

function getGuildFilterLists(guildId) {
  const customWords = db
    .prepare("SELECT pattern FROM custom_filters WHERE guild_id = ? AND filter_type = 'word'")
    .all(guildId)
    .map((r) => r.pattern.toLowerCase());

  const customDomains = db
    .prepare("SELECT pattern FROM custom_filters WHERE guild_id = ? AND filter_type = 'domain'")
    .all(guildId)
    .map((r) => r.pattern.toLowerCase().replace(/^www\./, ''));

  const whitelistDomains = db
    .prepare("SELECT pattern FROM custom_filters WHERE guild_id = ? AND filter_type = 'whitelist_domain'")
    .all(guildId)
    .map((r) => r.pattern.toLowerCase().replace(/^www\./, ''));

  const words = Array.from(new Set([...DEFAULT_BLOCKED_WORDS, ...customWords]));
  const domains = Array.from(new Set([...DEFAULT_BLOCKED_DOMAINS, ...customDomains]));

  return { words, domains, whitelistDomains };
}

async function checkExternalThreatApis(urls) {
  const apiKey = process.env.SAFE_BROWSING_API_KEY;
  if (!apiKey || !urls.length) return null;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    const res = await fetch(
      `https://safebrowsing.googleapis.com/v4/threatMatches:find?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          client: { clientId: 'discord-guard-bot', clientVersion: '1.0.0' },
          threatInfo: {
            threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'],
            platformTypes: ['ANY_PLATFORM'],
            threatEntryTypes: ['URL'],
            threatEntries: urls.slice(0, 20).map((url) => ({ url })),
          },
        }),
      }
    );
    clearTimeout(timeout);

    if (!res.ok) return null;
    const data = await res.json();
    if (Array.isArray(data.matches) && data.matches.length > 0) {
      return data.matches[0].threat?.url || 'URL terdeteksi berbahaya oleh Google Safe Browsing';
    }
    return null;
  } catch {
    return null;
  }
}

function checkSpam(guildId, userId) {
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  const windowMs = 6000;
  const threshold = 5;

  const timestamps = (spamTracker.get(key) || []).filter((t) => now - t < windowMs);
  timestamps.push(now);
  spamTracker.set(key, timestamps);

  return timestamps.length >= threshold;
}

async function evaluateMessage(message, settings) {
  const content = message.content || '';
  const lower = content.toLowerCase();
  const { words, domains, whitelistDomains } = getGuildFilterLists(message.guild.id);

  for (const w of words) {
    if (w && lower.includes(w)) {
      return { flagged: true, reason: `Menggunakan kata/frasa terlarang: "${w}"` };
    }
  }

  if (settings.automod_invites && DISCORD_INVITE_REGEX.test(content)) {
    return { flagged: true, reason: 'Mengirim tautan undangan server Discord' };
  }

  const foundUrls = extractDomains(content);
  const nonWhitelistedUrls = foundUrls.filter(
    ({ hostname }) => !whitelistDomains.some((wd) => hostname === wd || hostname.endsWith(`.${wd}`))
  );

  for (const { hostname } of nonWhitelistedUrls) {
    if (domains.some((bd) => hostname === bd || hostname.endsWith(`.${bd}`))) {
      return { flagged: true, reason: `Mengirim tautan/domain yang diblokir: ${hostname}` };
    }
  }

  if (settings.automod_links && nonWhitelistedUrls.length > 0) {
    return {
      flagged: true,
      reason: `Mengirim tautan eksternal saat filter link aktif (${nonWhitelistedUrls[0].hostname})`,
    };
  }

  if (nonWhitelistedUrls.length > 0) {
    const threatUrl = await checkExternalThreatApis(nonWhitelistedUrls.map((u) => u.url));
    if (threatUrl) {
      return { flagged: true, reason: `Tautan terblokir database keamanan eksternal: ${threatUrl}` };
    }
  }

  if (settings.automod_mentions) {
    const userMentions = message.mentions.users.size;
    const roleMentions = message.mentions.roles.size;
    const everyoneMention = message.mentions.everyone ? 1 : 0;
    const totalMentions = userMentions + roleMentions + everyoneMention;
    if (totalMentions >= (settings.automod_mention_limit || 5)) {
      return {
        flagged: true,
        reason: `Mention massal (${totalMentions} mention, batas ${settings.automod_mention_limit || 5})`,
      };
    }
  }

  if (settings.automod_spam && checkSpam(message.guild.id, message.author.id)) {
    return { flagged: true, reason: 'Terdeteksi mengirim pesan spam terlalu cepat' };
  }

  return { flagged: false, reason: null };
}

module.exports = {
  DEFAULT_BLOCKED_WORDS,
  DEFAULT_BLOCKED_DOMAINS,
  getGuildFilterLists,
  evaluateMessage,
};
