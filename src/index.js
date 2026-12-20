require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  ActivityType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
  MessageFlags,
} = require('discord.js');
const { db, getGuildSettings, updateGuildSetting } = require('./database');
const { isStaff, canBotActOn, canModeratorActOn, executePunishment } = require('./permissions');
const { DEFAULT_BLOCKED_WORDS, DEFAULT_BLOCKED_DOMAINS, getGuildFilterLists, evaluateMessage } = require('./filters');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel, Partials.Message, Partials.GuildMember],
});

let lastActiveGuildName = null;
const botDeletedMessageIds = new Set();

function markBotDeletedMessage(messageId) {
  if (!messageId) return;
  botDeletedMessageIds.add(messageId);
  setTimeout(() => botDeletedMessageIds.delete(messageId), 15000);
}

function truncateText(text, maxLen = 1000) {
  if (!text) return '*(Kosong / tidak tersedia di cache)*';
  return text.length > maxLen ? `${text.slice(0, maxLen - 3)}...` : text;
}

function getTotalNonBotMembers() {
  let total = 0;
  for (const guild of client.guilds.cache.values()) {
    const nonBots = guild.members.cache.filter((m) => !m.user.bot).size;
    if (nonBots > 0) {
      total += nonBots;
    } else if (typeof guild.memberCount === 'number') {
      total += guild.memberCount;
    }
  }
  return total;
}

function updatePresence(preferredGuildName = null) {
  if (!client.user) return;
  if (preferredGuildName) {
    lastActiveGuildName = preferredGuildName;
  }
  const guildName = lastActiveGuildName || client.guilds.cache.first()?.name || 'Discord Server';
  const memberCount = getTotalNonBotMembers();
  client.user.setPresence({
    activities: [
      {
        name: `${guildName} | ${memberCount} member`,
        type: ActivityType.Watching,
      },
    ],
    status: 'online',
  });
}

async function sendModLog(guild, settings, embed, overrideChannelId = null) {
  const targetChannelId = overrideChannelId || settings.mod_log_channel;
  if (!targetChannelId) return;
  const ch = guild.channels.cache.get(targetChannelId);
  if (ch && ch.isTextBased()) {
    await ch.send({ embeds: [embed] }).catch(() => null);
  }
}

function buildAnnouncementPayload(record) {
  if (record.use_embed) {
    const embed = new EmbedBuilder()
      .setDescription(record.content || '')
      .setColor(record.color || '#2b2d31')
      .setTimestamp(record.updated_at * 1000);
    if (record.title) embed.setTitle(record.title);
    return { content: null, embeds: [embed] };
  }
  const text = record.title ? `**${record.title}**\n${record.content || ''}` : (record.content || '');
  return { content: text, embeds: [] };
}

client.once('ready', async () => {
  console.log(`Bot aktif sebagai ${client.user.tag}`);
  for (const guild of client.guilds.cache.values()) {
    await guild.members.fetch().catch(() => null);
    getGuildSettings(guild.id);
  }
  updatePresence();
  setInterval(() => updatePresence(), 60 * 1000);
});

client.on('guildCreate', async (guild) => {
  await guild.members.fetch().catch(() => null);
  getGuildSettings(guild.id);
  updatePresence(guild.name);
});

client.on('guildMemberAdd', async (member) => {
  updatePresence(member.guild.name);
  if (member.user.bot) return;

  const settings = getGuildSettings(member.guild.id);

  if (settings.welcome_role) {
    const role = member.guild.roles.cache.get(settings.welcome_role);
    if (role && member.guild.members.me.roles.highest.position > role.position) {
      await member.roles.add(role, 'Welcome auto-role').catch(() => null);
    }
  }

  if (settings.welcome_channel) {
    const ch = member.guild.channels.cache.get(settings.welcome_channel);
    if (ch && ch.isTextBased()) {
      const nonBotCount = member.guild.members.cache.filter((m) => !m.user.bot).size || member.guild.memberCount;
      const text = (settings.welcome_message || '')
        .replaceAll('{user}', `<@${member.id}>`)
        .replaceAll('{server}', member.guild.name)
        .replaceAll('{memberCount}', String(nonBotCount));
      await ch.send(text).catch(() => null);
    }
  }

  const logEmbed = new EmbedBuilder()
    .setTitle('📥 Anggota Masuk Server')
    .setColor('#22c55e')
    .addFields(
      { name: 'Anggota', value: `${member.user.tag} (<@${member.id}>)`, inline: true },
      { name: 'Akun Dibuat', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`, inline: true }
    )
    .setTimestamp();
  await sendModLog(member.guild, settings, logEmbed);
});

client.on('guildMemberRemove', async (member) => {
  updatePresence(member.guild.name);
  if (member.user.bot) return;

  const settings = getGuildSettings(member.guild.id);
  if (settings.goodbye_channel) {
    const ch = member.guild.channels.cache.get(settings.goodbye_channel);
    if (ch && ch.isTextBased()) {
      const text = (settings.goodbye_message || '')
        .replaceAll('{user}', member.user.tag)
        .replaceAll('{server}', member.guild.name);
      ch.send(text).catch(() => null);
    }
  }

  const logEmbed = new EmbedBuilder()
    .setTitle('📤 Anggota Keluar Server')
    .setColor('#64748b')
    .addFields({ name: 'Anggota', value: `${member.user.tag} (${member.id})`, inline: true })
    .setTimestamp();
  await sendModLog(member.guild, settings, logEmbed);
});

client.on('guildMemberUpdate', async (oldMember, newMember) => {
  if (!newMember.guild) return;
  const oldRoles = oldMember.roles.cache;
  const newRoles = newMember.roles.cache;

  const added = newRoles.filter((r) => !oldRoles.has(r.id));
  const removed = oldRoles.filter((r) => !newRoles.has(r.id));

  if (!added.size && !removed.size) return;

  const settings = getGuildSettings(newMember.guild.id);
  const embed = new EmbedBuilder()
    .setTitle('🏷️ Perubahan Role Anggota')
    .setColor('#3b82f6')
    .addFields({ name: 'Anggota', value: `${newMember.user.tag} (<@${newMember.id}>)`, inline: false })
    .setTimestamp();

  if (added.size) {
    embed.addFields({ name: 'Role Ditambahkan', value: added.map((r) => `<@&${r.id}>`).join(', '), inline: false });
  }
  if (removed.size) {
    embed.addFields({ name: 'Role Dilepas', value: removed.map((r) => `<@&${r.id}>`).join(', '), inline: false });
  }

  await sendModLog(newMember.guild, settings, embed);
});

client.on('messageDelete', async (message) => {
  if (!message.guild) return;
  if (message.author?.bot) return;
  if (botDeletedMessageIds.has(message.id)) return;

  const settings = getGuildSettings(message.guild.id);
  if (!settings.mod_log_channel || message.channel.id === settings.mod_log_channel) return;

  const authorText = message.author
    ? `${message.author.tag} (<@${message.author.id}>)`
    : '*(Penulis tidak diketahui / pesan lama)*';

  const embed = new EmbedBuilder()
    .setTitle('🗑️ Pesan Dihapus')
    .setColor('#ef4444')
    .addFields(
      { name: 'Penulis', value: authorText, inline: true },
      { name: 'Channel', value: `<#${message.channel.id}>`, inline: true },
      { name: 'Isi Pesan', value: truncateText(message.content), inline: false }
    )
    .setTimestamp();

  if (message.attachments?.size > 0) {
    const files = Array.from(message.attachments.values())
      .map((a) => a.name || a.url)
      .join(', ');
    embed.addFields({ name: 'Lampiran', value: truncateText(files, 500), inline: false });
  }

  await sendModLog(message.guild, settings, embed);
});

client.on('messageUpdate', async (oldMessage, newMessage) => {
  if (!newMessage.guild) return;
  if (newMessage.author?.bot) return;
  if (oldMessage.partial || newMessage.partial) return;

  const oldContent = oldMessage.content ?? '';
  const newContent = newMessage.content ?? '';
  if (oldContent === newContent) return;

  const settings = getGuildSettings(newMessage.guild.id);
  if (!settings.mod_log_channel || newMessage.channel.id === settings.mod_log_channel) return;

  const embed = new EmbedBuilder()
    .setTitle('✏️ Pesan Diedit')
    .setColor('#3b82f6')
    .addFields(
      { name: 'Penulis', value: `${newMessage.author.tag} (<@${newMessage.author.id}>)`, inline: true },
      { name: 'Channel', value: `<#${newMessage.channel.id}>`, inline: true },
      { name: 'Sebelum', value: truncateText(oldContent), inline: false },
      { name: 'Sesudah', value: truncateText(newContent), inline: false }
    )
    .setTimestamp();

  await sendModLog(newMessage.guild, settings, embed);
});

client.on('messageCreate', async (message) => {
  if (!message.guild || message.author.bot) return;
  updatePresence(message.guild.name);

  const settings = getGuildSettings(message.guild.id);
  const member = message.member || (await message.guild.members.fetch(message.author.id).catch(() => null));
  if (!member) return;

  if (
    settings.honeypot_enabled &&
    settings.honeypot_channel &&
    message.channel.id === settings.honeypot_channel &&
    !isStaff(member)
  ) {
    markBotDeletedMessage(message.id);
    await message.delete().catch(() => null);
    const reason = `Memicu Honeypot di #${message.channel.name}`;
    const result = await executePunishment(message.guild, member, {
      punishment: settings.honeypot_punishment,
      timeoutMinutes: settings.honeypot_timeout_minutes,
      deleteMessageSeconds: settings.honeypot_delete_msg_seconds,
      reason,
    });

    const logEmbed = new EmbedBuilder()
      .setTitle('🍯 Honeypot Terpicu')
      .setColor('#ef4444')
      .addFields(
        { name: 'Pengguna', value: `${member.user.tag} (<@${member.id}>)`, inline: true },
        { name: 'Channel Jebakan', value: `<#${message.channel.id}>`, inline: true },
        { name: 'Hukuman', value: result.ok ? result.actionText : `Gagal: ${result.detail}`, inline: false }
      )
      .setTimestamp();

    await sendModLog(message.guild, settings, logEmbed);
    return;
  }

  if (settings.automod_enabled && !isStaff(member)) {
    const verdict = await evaluateMessage(message, settings);
    if (verdict.flagged) {
      markBotDeletedMessage(message.id);
      await message.delete().catch(() => null);

      const warnNotice = await message.channel
        .send(`<@${member.id}> pesan Anda dihapus oleh Auto-Mod: **${verdict.reason}**.`)
        .catch(() => null);
      if (warnNotice) setTimeout(() => warnNotice.delete().catch(() => null), 6000);

      const punResult = await executePunishment(message.guild, member, {
        punishment: settings.automod_punishment,
        timeoutMinutes: settings.automod_timeout_minutes,
        deleteMessageSeconds: 3600,
        reason: `Auto-Mod: ${verdict.reason}`,
      });

      const logEmbed = new EmbedBuilder()
        .setTitle('🛡️ Auto-Moderation Triggered')
        .setColor('#f59e0b')
        .addFields(
          { name: 'Pengguna', value: `${member.user.tag} (<@${member.id}>)`, inline: true },
          { name: 'Channel', value: `<#${message.channel.id}>`, inline: true },
          { name: 'Alasan', value: verdict.reason, inline: false },
          { name: 'Tindakan', value: punResult.ok ? punResult.actionText : punResult.detail, inline: false }
        )
        .setTimestamp();

      await sendModLog(message.guild, settings, logEmbed);
    }
  }
});

client.on('interactionCreate', async (interaction) => {
  if (interaction.isButton() && interaction.customId.startsWith('selfrole:')) {
    const roleId = interaction.customId.split(':')[1];
    const role = interaction.guild.roles.cache.get(roleId);
    if (!role) {
      return interaction.reply({ content: 'Role tidak ditemukan.', flags: MessageFlags.Ephemeral });
    }
    if (interaction.guild.members.me.roles.highest.position <= role.position) {
      return interaction.reply({
        content: 'Role bot berada di bawah role tersebut, sehingga tidak dapat diatur.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const member = interaction.member;
    if (member.roles.cache.has(role.id)) {
      await member.roles.remove(role);
      return interaction.reply({ content: `Role **${role.name}** dilepas.`, flags: MessageFlags.Ephemeral });
    } else {
      await member.roles.add(role);
      return interaction.reply({ content: `Role **${role.name}** ditambahkan.`, flags: MessageFlags.Ephemeral });
    }
  }

  if (!interaction.isChatInputCommand()) return;

  const { commandName, guild, member } = interaction;
  if (!guild) {
    return interaction.reply({ content: 'Perintah hanya dapat digunakan di dalam server.', flags: MessageFlags.Ephemeral });
  }

  const settings = getGuildSettings(guild.id);
  const customLogChannelId = interaction.options.getChannel('log_channel')?.id || null;

  try {
    if (commandName === 'warn') {
      const targetUser = interaction.options.getUser('user', true);
      const reason = interaction.options.getString('reason', true);
      const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);

      if (targetMember && !canModeratorActOn(member, targetMember)) {
        return interaction.reply({
          content: 'Anda tidak dapat memberi peringatan kepada anggota dengan role setara atau lebih tinggi.',
          flags: MessageFlags.Ephemeral,
        });
      }

      const now = Math.floor(Date.now() / 1000);
      db.prepare('INSERT INTO warnings (guild_id, user_id, moderator_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(
        guild.id,
        targetUser.id,
        interaction.user.id,
        reason,
        now
      );

      const countRow = db
        .prepare('SELECT COUNT(*) as total FROM warnings WHERE guild_id = ? AND user_id = ?')
        .get(guild.id, targetUser.id);
      const totalWarns = countRow.total;

      let escalationText = 'Tidak ada eskalasi otomatis';
      if (targetMember) {
        if (totalWarns >= settings.warn_ban_threshold) {
          const res = await executePunishment(guild, targetMember, {
            punishment: 'ban',
            deleteMessageSeconds: 86400,
            reason: `Mencapai ${totalWarns} peringatan (${reason})`,
          });
          escalationText = res.ok ? res.actionText : res.detail;
        } else if (totalWarns >= settings.warn_kick_threshold) {
          const res = await executePunishment(guild, targetMember, {
            punishment: 'kick',
            reason: `Mencapai ${totalWarns} peringatan (${reason})`,
          });
          escalationText = res.ok ? res.actionText : res.detail;
        } else if (totalWarns >= settings.warn_timeout_threshold) {
          const res = await executePunishment(guild, targetMember, {
            punishment: 'timeout',
            timeoutMinutes: 60,
            reason: `Mencapai ${totalWarns} peringatan (${reason})`,
          });
          escalationText = res.ok ? res.actionText : res.detail;
        }
      }

      await targetUser.send(`Anda menerima peringatan di **${guild.name}**: **${reason}** (Total: ${totalWarns}).`).catch(() => null);

      const embed = new EmbedBuilder()
        .setTitle('⚠️ Peringatan Anggota')
        .setColor('#f59e0b')
        .addFields(
          { name: 'Target', value: `${targetUser.tag} (<@${targetUser.id}>)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Total Peringatan', value: String(totalWarns), inline: true },
          { name: 'Alasan', value: reason, inline: false },
          { name: 'Eskalasi', value: escalationText, inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, embed, customLogChannelId);
      return interaction.reply({ content: `Peringatan diberikan kepada **${targetUser.tag}** (Total: ${totalWarns}).` });
    }

    if (commandName === 'warnings') {
      const targetUser = interaction.options.getUser('user', true);
      const rows = db
        .prepare('SELECT id, reason, moderator_id, created_at FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 15')
        .all(guild.id, targetUser.id);

      if (!rows.length) {
        return interaction.reply({ content: `Tidak ada catatan peringatan untuk **${targetUser.tag}**.`, flags: MessageFlags.Ephemeral });
      }

      const list = rows
        .map((r) => `#${r.id} • ${r.reason} (oleh <@${r.moderator_id}>, <t:${r.created_at}:R>)`)
        .join('\n');

      return interaction.reply({ content: `**Riwayat Peringatan ${targetUser.tag}:**\n${list}`, flags: MessageFlags.Ephemeral });
    }

    if (commandName === 'clearwarn') {
      const targetUser = interaction.options.getUser('user', true);
      const info = db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?').run(guild.id, targetUser.id);

      const logEmbed = new EmbedBuilder()
        .setTitle('🧹 Peringatan Dibersihkan')
        .setColor('#3b82f6')
        .addFields(
          { name: 'Target', value: `${targetUser.tag} (<@${targetUser.id}>)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Jumlah Dihapus', value: String(info.changes), inline: true }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({
        content: `Menghapus ${info.changes} peringatan milik **${targetUser.tag}**.`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (commandName === 'timeout') {
      const targetUser = interaction.options.getUser('user', true);
      const minutes = interaction.options.getInteger('minutes', true);
      const reason = interaction.options.getString('reason') || 'Timeout oleh moderator';
      const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);

      if (!targetMember) {
        return interaction.reply({ content: 'Anggota tidak ditemukan di server.', flags: MessageFlags.Ephemeral });
      }
      if (!canModeratorActOn(member, targetMember)) {
        return interaction.reply({ content: 'Role target setara atau lebih tinggi dari role Anda.', flags: MessageFlags.Ephemeral });
      }

      const res = await executePunishment(guild, targetMember, { punishment: 'timeout', timeoutMinutes: minutes, reason });
      if (!res.ok) return interaction.reply({ content: `Gagal: ${res.detail}`, flags: MessageFlags.Ephemeral });

      const logEmbed = new EmbedBuilder()
        .setTitle('⏳ Anggota Di-Timeout')
        .setColor('#f97316')
        .addFields(
          { name: 'Target', value: `${targetUser.tag} (<@${targetUser.id}>)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Durasi', value: `${minutes} menit`, inline: true },
          { name: 'Alasan', value: reason, inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: `${targetUser.tag} di-timeout selama **${minutes} menit**. Alasan: ${reason}` });
    }

    if (commandName === 'kick') {
      const targetUser = interaction.options.getUser('user', true);
      const reason = interaction.options.getString('reason') || 'Dikeluarkan oleh moderator';
      const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);

      if (!targetMember) {
        return interaction.reply({ content: 'Anggota tidak ditemukan di server.', flags: MessageFlags.Ephemeral });
      }
      if (!canModeratorActOn(member, targetMember)) {
        return interaction.reply({ content: 'Role target setara atau lebih tinggi dari role Anda.', flags: MessageFlags.Ephemeral });
      }

      const res = await executePunishment(guild, targetMember, { punishment: 'kick', reason });
      if (!res.ok) return interaction.reply({ content: `Gagal: ${res.detail}`, flags: MessageFlags.Ephemeral });

      const logEmbed = new EmbedBuilder()
        .setTitle('👢 Anggota Di-Kick')
        .setColor('#ef4444')
        .addFields(
          { name: 'Target', value: `${targetUser.tag} (<@${targetUser.id}>)`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Alasan', value: reason, inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: `${targetUser.tag} telah di-kick. Alasan: ${reason}` });
    }

    if (commandName === 'ban') {
      const targetUser = interaction.options.getUser('user', true);
      const reason = interaction.options.getString('reason') || 'Di-ban oleh moderator';
      const deleteDays = interaction.options.getInteger('delete_days') || 0;
      const targetMember = await guild.members.fetch(targetUser.id).catch(() => null);

      if (targetMember && !canModeratorActOn(member, targetMember)) {
        return interaction.reply({ content: 'Role target setara atau lebih tinggi dari role Anda.', flags: MessageFlags.Ephemeral });
      }
      if (targetMember && !canBotActOn(guild, targetMember)) {
        return interaction.reply({ content: 'Role target setara atau lebih tinggi dari role bot.', flags: MessageFlags.Ephemeral });
      }

      await guild.bans.create(targetUser.id, {
        reason,
        deleteMessageSeconds: deleteDays * 86400,
      });

      const logEmbed = new EmbedBuilder()
        .setTitle('🔨 Anggota Di-Ban')
        .setColor('#dc2626')
        .addFields(
          { name: 'Target', value: `${targetUser.tag} (${targetUser.id})`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Hapus Pesan', value: `${deleteDays} hari`, inline: true },
          { name: 'Alasan', value: reason, inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: `${targetUser.tag} telah di-ban. Alasan: ${reason}` });
    }

    if (commandName === 'unban') {
      const userId = interaction.options.getString('user_id', true).trim();
      const reason = interaction.options.getString('reason') || 'Unban oleh moderator';
      await guild.bans.remove(userId, reason);

      const logEmbed = new EmbedBuilder()
        .setTitle('🔓 Ban Dicabut')
        .setColor('#22c55e')
        .addFields(
          { name: 'User ID', value: `\`${userId}\``, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Alasan', value: reason, inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: `User ID \`${userId}\` telah di-unban.` });
    }

    if (commandName === 'purge') {
      const amount = interaction.options.getInteger('amount', true);
      const messagesToDelete = await interaction.channel.messages.fetch({ limit: amount }).catch(() => null);
      if (messagesToDelete) {
        for (const msg of messagesToDelete.values()) {
          markBotDeletedMessage(msg.id);
        }
      }
      const deleted = await interaction.channel.bulkDelete(amount, true);

      const logEmbed = new EmbedBuilder()
        .setTitle('🗑️ Purge Pesan Massal')
        .setColor('#6366f1')
        .addFields(
          { name: 'Channel', value: `<#${interaction.channel.id}>`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true },
          { name: 'Jumlah Dihapus', value: `${deleted.size} pesan`, inline: true }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({
        content: `Menghapus **${deleted.size}** pesan (pesan lebih dari 14 hari tidak dapat dihapus massal oleh API Discord).`,
        flags: MessageFlags.Ephemeral,
      });
    }

    if (commandName === 'lock' || commandName === 'unlock') {
      const ch = interaction.options.getChannel('channel') || interaction.channel;
      const allowSend = commandName === 'unlock' ? null : false;
      await ch.permissionOverwrites.edit(guild.roles.everyone, {
        SendMessages: allowSend,
      });

      const isLock = commandName === 'lock';
      const logEmbed = new EmbedBuilder()
        .setTitle(isLock ? '🔒 Channel Dikunci' : '🔓 Channel Dibuka')
        .setColor(isLock ? '#f59e0b' : '#22c55e')
        .addFields(
          { name: 'Channel', value: `<#${ch.id}>`, inline: true },
          { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({
        content: isLock ? `Channel <#${ch.id}> dikunci.` : `Channel <#${ch.id}> dibuka kembali.`,
      });
    }

    if (commandName === 'automod') {
      const sub = interaction.options.getSubcommand();

      if (sub === 'config') {
        const changes = [];
        const pairs = [
          ['automod_enabled', interaction.options.getBoolean('enabled'), 'Aktif'],
          ['automod_links', interaction.options.getBoolean('block_links'), 'Blokir Link'],
          ['automod_invites', interaction.options.getBoolean('block_invites'), 'Blokir Invite'],
          ['automod_mentions', interaction.options.getBoolean('block_mentions'), 'Blokir Mention'],
          ['automod_mention_limit', interaction.options.getInteger('mention_limit'), 'Batas Mention'],
          ['automod_spam', interaction.options.getBoolean('block_spam'), 'Blokir Spam'],
          ['automod_punishment', interaction.options.getString('punishment'), 'Hukuman'],
          ['automod_timeout_minutes', interaction.options.getInteger('timeout_minutes'), 'Durasi Timeout (m)'],
          ['mod_log_channel', interaction.options.getChannel('mod_log_channel')?.id, 'Mod Log Channel'],
        ];
        for (const [col, val, label] of pairs) {
          if (val !== null && val !== undefined) {
            const dbVal = typeof val === 'boolean' ? (val ? 1 : 0) : val;
            updateGuildSetting(guild.id, col, dbVal);
            changes.push(`${label}: \`${val}\``);
          }
        }
        const updated = getGuildSettings(guild.id);

        const logEmbed = new EmbedBuilder()
          .setTitle('⚙️ Konfigurasi Auto-Mod Diubah')
          .setColor('#8b5cf6')
          .addFields(
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Perubahan', value: changes.length ? changes.join('\n') : 'Tidak ada opsi yang diubah', inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, updated, logEmbed, customLogChannelId);

        return interaction.reply({
          content:
            `**Konfigurasi Auto-Mod diperbarui:**\n` +
            `• Aktif: \`${Boolean(updated.automod_enabled)}\` | Hukuman: \`${updated.automod_punishment}\` (${updated.automod_timeout_minutes}m)\n` +
            `• Link: \`${Boolean(updated.automod_links)}\` | Invite: \`${Boolean(updated.automod_invites)}\` | Mention: \`${Boolean(updated.automod_mentions)}\` (batas ${updated.automod_mention_limit}) | Spam: \`${Boolean(updated.automod_spam)}\`\n` +
            `• Mod Log: ${updated.mod_log_channel ? `<#${updated.mod_log_channel}>` : 'Belum diatur'}`,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'filter-add') {
        const type = interaction.options.getString('type', true);
        const pattern = interaction.options.getString('pattern', true).trim().toLowerCase().replace(/^www\./, '');
        db.prepare('INSERT OR IGNORE INTO custom_filters (guild_id, filter_type, pattern) VALUES (?, ?, ?)').run(
          guild.id,
          type,
          pattern
        );

        const logEmbed = new EmbedBuilder()
          .setTitle('➕ Filter Auto-Mod Ditambah')
          .setColor('#10b981')
          .addFields(
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Tipe', value: `\`${type}\``, inline: true },
            { name: 'Pattern', value: `\`${pattern}\``, inline: true }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        return interaction.reply({
          content: `Filter \`${type}\` ditambahkan: **${pattern}**`,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'filter-remove') {
        const type = interaction.options.getString('type', true);
        const pattern = interaction.options.getString('pattern', true).trim().toLowerCase().replace(/^www\./, '');
        const res = db
          .prepare('DELETE FROM custom_filters WHERE guild_id = ? AND filter_type = ? AND pattern = ?')
          .run(guild.id, type, pattern);

        if (res.changes > 0) {
          const logEmbed = new EmbedBuilder()
            .setTitle('➖ Filter Auto-Mod Dihapus')
            .setColor('#f97316')
            .addFields(
              { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
              { name: 'Tipe', value: `\`${type}\``, inline: true },
              { name: 'Pattern', value: `\`${pattern}\``, inline: true }
            )
            .setTimestamp();

          await sendModLog(guild, settings, logEmbed, customLogChannelId);
        }

        return interaction.reply({
          content:
            res.changes > 0
              ? `Filter kustom \`${type}\` **${pattern}** dihapus.`
              : `Tidak ditemukan filter kustom **${pattern}** pada \`${type}\` (filter bawaan tidak dihapus, gunakan \`whitelist_domain\` untuk mengecualikan domain aman).`,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'filter-list') {
        const lists = getGuildFilterLists(guild.id);
        return interaction.reply({
          content:
            `**Ringkasan Filter Server (${guild.name}):**\n` +
            `• Total Kata Terlarang: **${lists.words.length}** (termasuk ${DEFAULT_BLOCKED_WORDS.length} bawaan)\n` +
            `• Total Domain Terblokir: **${lists.domains.length}** (termasuk ${DEFAULT_BLOCKED_DOMAINS.length} bawaan)\n` +
            `• Whitelist Domain Aman: ${lists.whitelistDomains.length ? lists.whitelistDomains.join(', ') : 'Kosong'}\n` +
            `• Contoh Domain Terblokir: ${lists.domains.slice(0, 10).join(', ')}`,
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    if (commandName === 'honeypot') {
      const sub = interaction.options.getSubcommand();
      if (sub === 'set') {
        const enabled = interaction.options.getBoolean('enabled', true);
        const ch = interaction.options.getChannel('channel');
        const punishment = interaction.options.getString('punishment');
        const timeoutMin = interaction.options.getInteger('timeout_minutes');
        const delSec = interaction.options.getInteger('delete_msg_seconds');

        updateGuildSetting(guild.id, 'honeypot_enabled', enabled ? 1 : 0);
        if (ch) updateGuildSetting(guild.id, 'honeypot_channel', ch.id);
        if (punishment) updateGuildSetting(guild.id, 'honeypot_punishment', punishment);
        if (timeoutMin !== null && timeoutMin !== undefined) {
          updateGuildSetting(guild.id, 'honeypot_timeout_minutes', timeoutMin);
        }
        if (delSec !== null && delSec !== undefined) {
          updateGuildSetting(guild.id, 'honeypot_delete_msg_seconds', delSec);
        }

        const cur = getGuildSettings(guild.id);

        const logEmbed = new EmbedBuilder()
          .setTitle('🍯 Konfigurasi Honeypot Diubah')
          .setColor('#ec4899')
          .addFields(
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Status', value: cur.honeypot_enabled ? 'AKTIF' : 'NONAKTIF', inline: true },
            { name: 'Channel', value: cur.honeypot_channel ? `<#${cur.honeypot_channel}>` : 'Belum dipilih', inline: true },
            { name: 'Hukuman', value: `\`${cur.honeypot_punishment}\``, inline: true },
            { name: 'Timeout', value: `${cur.honeypot_timeout_minutes} menit`, inline: true },
            { name: 'Hapus Pesan Ban', value: `${cur.honeypot_delete_msg_seconds} detik`, inline: true }
          )
          .setTimestamp();

        await sendModLog(guild, cur, logEmbed, customLogChannelId);

        return interaction.reply({
          content:
            `**Honeypot diperbarui:**\n` +
            `• Status: **${cur.honeypot_enabled ? 'AKTIF' : 'NONAKTIF'}**\n` +
            `• Channel: ${cur.honeypot_channel ? `<#${cur.honeypot_channel}>` : 'Belum dipilih'}\n` +
            `• Hukuman: **${cur.honeypot_punishment}** (Timeout: ${cur.honeypot_timeout_minutes}m | Hapus pesan ban: ${cur.honeypot_delete_msg_seconds}s)`,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'status') {
        const cur = getGuildSettings(guild.id);
        return interaction.reply({
          content:
            `**Status Honeypot:**\n` +
            `• Aktif: \`${Boolean(cur.honeypot_enabled)}\`\n` +
            `• Channel: ${cur.honeypot_channel ? `<#${cur.honeypot_channel}>` : 'Belum diatur'}\n` +
            `• Hukuman: \`${cur.honeypot_punishment}\` (Timeout: \`${cur.honeypot_timeout_minutes} menit\`, Hapus pesan ban: \`${cur.honeypot_delete_msg_seconds} detik\`)`,
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    if (commandName === 'welcome') {
      const ch = interaction.options.getChannel('channel');
      const role = interaction.options.getRole('role');
      const msg = interaction.options.getString('message');
      const gbCh = interaction.options.getChannel('goodbye_channel');
      const changes = [];

      if (ch) {
        updateGuildSetting(guild.id, 'welcome_channel', ch.id);
        changes.push(`Welcome Channel: <#${ch.id}>`);
      }
      if (role) {
        updateGuildSetting(guild.id, 'welcome_role', role.id);
        changes.push(`Welcome Role: <@&${role.id}>`);
      }
      if (msg) {
        updateGuildSetting(guild.id, 'welcome_message', msg);
        changes.push('Welcome Message diperbarui');
      }
      if (gbCh) {
        updateGuildSetting(guild.id, 'goodbye_channel', gbCh.id);
        changes.push(`Goodbye Channel: <#${gbCh.id}>`);
      }

      const logEmbed = new EmbedBuilder()
        .setTitle('👋 Konfigurasi Welcome/Goodbye Diubah')
        .setColor('#14b8a6')
        .addFields(
          { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
          { name: 'Perubahan', value: changes.length ? changes.join('\n') : 'Tidak ada perubahan', inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: 'Pengaturan welcome & goodbye berhasil diperbarui.', flags: MessageFlags.Ephemeral });
    }

    if (commandName === 'rolepanel') {
      const title = interaction.options.getString('title', true);
      const roles = [
        interaction.options.getRole('role1', true),
        interaction.options.getRole('role2'),
        interaction.options.getRole('role3'),
      ].filter(Boolean);

      const row = new ActionRowBuilder();
      for (const r of roles) {
        row.addComponents(
          new ButtonBuilder().setCustomId(`selfrole:${r.id}`).setLabel(r.name).setStyle(ButtonStyle.Secondary)
        );
      }

      const embed = new EmbedBuilder().setTitle(title).setDescription('Klik tombol di bawah untuk mengambil/melepas role.').setColor('#3b82f6');
      await interaction.channel.send({ embeds: [embed], components: [row] });

      const logEmbed = new EmbedBuilder()
        .setTitle('🎛️ Panel Self-Role Dibuat')
        .setColor('#3b82f6')
        .addFields(
          { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
          { name: 'Channel', value: `<#${interaction.channel.id}>`, inline: true },
          { name: 'Role', value: roles.map((r) => `<@&${r.id}>`).join(', '), inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      return interaction.reply({ content: 'Panel role berhasil dibuat.', flags: MessageFlags.Ephemeral });
    }

    if (commandName === 'ticket') {
      const sub = interaction.options.getSubcommand();
      if (sub === 'create') {
        const subject = interaction.options.getString('subject', true);
        const nextNum = (settings.ticket_counter || 0) + 1;
        updateGuildSetting(guild.id, 'ticket_counter', nextNum);

        const overwrites = [
          { id: guild.id, deny: [PermissionsBitField.Flags.ViewChannel] },
          {
            id: interaction.user.id,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory],
          },
          {
            id: guild.members.me.id,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ManageChannels],
          },
        ];
        if (settings.ticket_support_role) {
          overwrites.push({
            id: settings.ticket_support_role,
            allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory],
          });
        }

        const ticketChannel = await guild.channels.create({
          name: `ticket-${String(nextNum).padStart(4, '0')}`,
          type: ChannelType.GuildText,
          parent: settings.ticket_category || null,
          permissionOverwrites: overwrites,
        });

        db.prepare('INSERT INTO tickets (guild_id, channel_id, owner_id, subject, created_at) VALUES (?, ?, ?, ?, ?)').run(
          guild.id,
          ticketChannel.id,
          interaction.user.id,
          subject,
          Math.floor(Date.now() / 1000)
        );

        await ticketChannel.send(
          `Halo <@${interaction.user.id}>, tiket Anda dibuat dengan topik: **${subject}**.\nGunakan \`/ticket close\` bila sudah selesai.`
        );

        const logEmbed = new EmbedBuilder()
          .setTitle('🎫 Tiket Dibuka')
          .setColor('#0ea5e9')
          .addFields(
            { name: 'Tiket', value: `<#${ticketChannel.id}> (\`${ticketChannel.name}\`)`, inline: true },
            { name: 'Pembuat', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Topik', value: subject, inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        return interaction.reply({ content: `Tiket dibuat: <#${ticketChannel.id}>`, flags: MessageFlags.Ephemeral });
      }

      if (sub === 'close') {
        const ticketRow = db.prepare('SELECT * FROM tickets WHERE guild_id = ? AND channel_id = ?').get(guild.id, interaction.channel.id);
        if (!ticketRow) {
          return interaction.reply({ content: 'Channel ini bukan channel tiket terdaftar.', flags: MessageFlags.Ephemeral });
        }
        if (ticketRow.owner_id !== interaction.user.id && !isStaff(member)) {
          return interaction.reply({ content: 'Hanya pemilik tiket atau staf yang dapat menutup tiket ini.', flags: MessageFlags.Ephemeral });
        }
        db.prepare("UPDATE tickets SET status = 'closed' WHERE id = ?").run(ticketRow.id);

        const logEmbed = new EmbedBuilder()
          .setTitle('🔒 Tiket Ditutup')
          .setColor('#64748b')
          .addFields(
            { name: 'Tiket', value: `#${ticketRow.id} (\`${interaction.channel.name}\`)`, inline: true },
            { name: 'Ditutup Oleh', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Pemilik Tiket', value: `<@${ticketRow.owner_id}>`, inline: true },
            { name: 'Topik', value: ticketRow.subject, inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        await interaction.reply('Menutup tiket dalam 3 detik...');
        setTimeout(() => interaction.channel.delete().catch(() => null), 3000);
      }
    }

    if (commandName === 'announce') {
      const sub = interaction.options.getSubcommand();

      if (sub === 'create') {
        const ch = interaction.options.getChannel('channel', true);
        const content = interaction.options.getString('content', true);
        const title = interaction.options.getString('title') || null;
        const useEmbed = interaction.options.getBoolean('embed') ?? true;
        const color = interaction.options.getString('color') || '#2b2d31';
        const now = Math.floor(Date.now() / 1000);

        const tempRecord = { title, content, use_embed: useEmbed ? 1 : 0, color, updated_at: now };
        const sentMsg = await ch.send(buildAnnouncementPayload(tempRecord));

        const info = db
          .prepare(
            'INSERT INTO announcements (guild_id, channel_id, message_id, author_id, title, content, use_embed, color, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
          )
          .run(guild.id, ch.id, sentMsg.id, interaction.user.id, title, content, useEmbed ? 1 : 0, color, now);

        const logEmbed = new EmbedBuilder()
          .setTitle('📢 Pengumuman Dibuat')
          .setColor('#06b6d4')
          .addFields(
            { name: 'ID', value: `#${info.lastInsertRowid}`, inline: true },
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Channel', value: `<#${ch.id}>`, inline: true },
            { name: 'Judul', value: title || '*(Tanpa judul)*', inline: false },
            { name: 'Isi', value: truncateText(content, 500), inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        return interaction.reply({
          content: `Pengumuman **#${info.lastInsertRowid}** terkirim ke <#${ch.id}>.`,
          flags: MessageFlags.Ephemeral,
        });
      }

      if (sub === 'edit') {
        const id = interaction.options.getInteger('id', true);
        const record = db.prepare('SELECT * FROM announcements WHERE id = ? AND guild_id = ?').get(id, guild.id);
        if (!record) {
          return interaction.reply({ content: `Pengumuman #${id} tidak ditemukan di server ini.`, flags: MessageFlags.Ephemeral });
        }

        const newContent = interaction.options.getString('content') ?? record.content;
        const newTitle = interaction.options.getString('title') ?? record.title;
        const newUseEmbed = interaction.options.getBoolean('embed');
        const useEmbedInt = newUseEmbed !== null && newUseEmbed !== undefined ? (newUseEmbed ? 1 : 0) : record.use_embed;
        const newColor = interaction.options.getString('color') ?? record.color;
        const now = Math.floor(Date.now() / 1000);

        const ch = guild.channels.cache.get(record.channel_id);
        if (ch && ch.isTextBased()) {
          const targetMsg = await ch.messages.fetch(record.message_id).catch(() => null);
          if (targetMsg) {
            await targetMsg.edit(
              buildAnnouncementPayload({
                title: newTitle,
                content: newContent,
                use_embed: useEmbedInt,
                color: newColor,
                updated_at: now,
              })
            );
          }
        }

        db.prepare(
          'UPDATE announcements SET title = ?, content = ?, use_embed = ?, color = ?, updated_at = ? WHERE id = ? AND guild_id = ?'
        ).run(newTitle, newContent, useEmbedInt, newColor, now, id, guild.id);

        const logEmbed = new EmbedBuilder()
          .setTitle('📝 Pengumuman Diedit')
          .setColor('#3b82f6')
          .addFields(
            { name: 'ID', value: `#${id}`, inline: true },
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Channel', value: `<#${record.channel_id}>`, inline: true },
            { name: 'Judul Baru', value: newTitle || '*(Tanpa judul)*', inline: false },
            { name: 'Isi Baru', value: truncateText(newContent, 500), inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        return interaction.reply({ content: `Pengumuman **#${id}** berhasil diperbarui.`, flags: MessageFlags.Ephemeral });
      }

      if (sub === 'delete') {
        const id = interaction.options.getInteger('id', true);
        const record = db.prepare('SELECT * FROM announcements WHERE id = ? AND guild_id = ?').get(id, guild.id);
        if (!record) {
          return interaction.reply({ content: `Pengumuman #${id} tidak ditemukan di server ini.`, flags: MessageFlags.Ephemeral });
        }

        const ch = guild.channels.cache.get(record.channel_id);
        if (ch && ch.isTextBased()) {
          const targetMsg = await ch.messages.fetch(record.message_id).catch(() => null);
          if (targetMsg) {
            markBotDeletedMessage(targetMsg.id);
            await targetMsg.delete().catch(() => null);
          }
        }

        db.prepare('DELETE FROM announcements WHERE id = ? AND guild_id = ?').run(id, guild.id);

        const logEmbed = new EmbedBuilder()
          .setTitle('🗑️ Pengumuman Dihapus')
          .setColor('#ef4444')
          .addFields(
            { name: 'ID', value: `#${id}`, inline: true },
            { name: 'Admin', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
            { name: 'Channel', value: `<#${record.channel_id}>`, inline: true },
            { name: 'Judul', value: record.title || '*(Tanpa judul)*', inline: false }
          )
          .setTimestamp();

        await sendModLog(guild, settings, logEmbed, customLogChannelId);

        return interaction.reply({ content: `Pengumuman **#${id}** berhasil dihapus.`, flags: MessageFlags.Ephemeral });
      }

      if (sub === 'list') {
        const rows = db
          .prepare('SELECT id, channel_id, title, use_embed, updated_at FROM announcements WHERE guild_id = ? ORDER BY id DESC LIMIT 15')
          .all(guild.id);
        if (!rows.length) {
          return interaction.reply({ content: 'Belum ada pengumuman tersimpan di server ini.', flags: MessageFlags.Ephemeral });
        }
        const lines = rows.map(
          (r) => `#${r.id} • <#${r.channel_id}> • ${r.use_embed ? 'Embed' : 'Teks'} • ${r.title || '(Tanpa judul)'} (<t:${r.updated_at}:R>)`
        );
        return interaction.reply({ content: `**Daftar Pengumuman:**\n${lines.join('\n')}`, flags: MessageFlags.Ephemeral });
      }
    }

    if (commandName === 'remind') {
      const minutes = interaction.options.getInteger('minutes', true);
      const msg = interaction.options.getString('message', true);
      const targetChannelId = interaction.channel.id;

      await interaction.reply({
        content: `Pengingat dijadwalkan **${minutes} menit** lagi di <#${targetChannelId}>.`,
        flags: MessageFlags.Ephemeral,
      });

      const logEmbed = new EmbedBuilder()
        .setTitle('⏰ Pengingat Dijadwalkan')
        .setColor('#a855f7')
        .addFields(
          { name: 'Pembuat', value: `${interaction.user.tag} (<@${interaction.user.id}>)`, inline: true },
          { name: 'Channel', value: `<#${targetChannelId}>`, inline: true },
          { name: 'Waktu', value: `${minutes} menit`, inline: true },
          { name: 'Pesan', value: truncateText(msg, 500), inline: false }
        )
        .setTimestamp();

      await sendModLog(guild, settings, logEmbed, customLogChannelId);

      setTimeout(async () => {
        const ch = guild.channels.cache.get(targetChannelId);
        if (ch && ch.isTextBased()) {
          await ch.send(`⏰ **Pengingat:** ${msg}`).catch(() => null);
        }
      }, minutes * 60 * 1000);
    }
  } catch (err) {
    console.error('Error saat menjalankan command:', err);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'Terjadi kesalahan saat memproses perintah.', flags: MessageFlags.Ephemeral }).catch(() => null);
    } else {
      await interaction.reply({ content: 'Terjadi kesalahan saat memproses perintah.', flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  }
});

const token = process.env.DISCORD_TOKEN;
if (!token) {
  console.error('DISCORD_TOKEN belum diatur di .env');
  process.exit(1);
}
client.login(token);
