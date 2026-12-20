const { PermissionFlagsBits } = require('discord.js');

function isStaff(member) {
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
    member.permissions.has(PermissionFlagsBits.KickMembers) ||
    member.permissions.has(PermissionFlagsBits.BanMembers) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

function canBotActOn(guild, targetMember) {
  if (!targetMember) return false;
  if (targetMember.id === guild.ownerId) return false;
  if (targetMember.id === guild.members.me.id) return false;
  const botHighest = guild.members.me.roles.highest.position;
  return botHighest > targetMember.roles.highest.position;
}

function canModeratorActOn(moderatorMember, targetMember) {
  if (!moderatorMember || !targetMember) return false;
  if (moderatorMember.guild.ownerId === moderatorMember.id) return true;
  if (targetMember.id === moderatorMember.guild.ownerId) return false;
  return moderatorMember.roles.highest.position > targetMember.roles.highest.position;
}

async function executePunishment(guild, targetMember, options) {
  const {
    punishment = 'timeout',
    timeoutMinutes = 10,
    deleteMessageSeconds = 86400,
    reason = 'Pelanggaran aturan server',
  } = options;

  if (!targetMember) {
    return { ok: false, detail: 'Anggota sudah tidak berada di server.' };
  }

  if (!canBotActOn(guild, targetMember)) {
    return {
      ok: false,
      detail: 'Role target berada di atas atau setara dengan role bot, sehingga bot tidak dapat menindak.',
    };
  }

  try {
    switch (punishment) {
      case 'none':
        return { ok: true, actionText: 'Log saja (tanpa sanksi)' };

      case 'timeout': {
        const maxMs = 28 * 24 * 60 * 60 * 1000;
        const durationMs = Math.min(Math.max(timeoutMinutes, 1) * 60 * 1000, maxMs);
        if (!targetMember.moderatable) {
          return { ok: false, detail: 'Bot tidak memiliki izin Moderatable untuk timeout target.' };
        }
        await targetMember.timeout(durationMs, reason);
        return { ok: true, actionText: `Timeout ${timeoutMinutes} menit` };
      }

      case 'kick': {
        if (!targetMember.kickable) {
          return { ok: false, detail: 'Bot tidak memiliki izin Kick pada target.' };
        }
        await targetMember.kick(reason);
        return { ok: true, actionText: 'Kick dari server' };
      }

      case 'ban': {
        if (!targetMember.bannable) {
          return { ok: false, detail: 'Bot tidak memiliki izin Ban pada target.' };
        }
        const safeSeconds = Math.min(Math.max(Number(deleteMessageSeconds) || 0, 0), 604800);
        await targetMember.ban({
          reason,
          deleteMessageSeconds: safeSeconds,
        });
        return { ok: true, actionText: `Ban permanen (hapus pesan ${safeSeconds}s)` };
      }

      case 'strip_roles': {
        const botPos = guild.members.me.roles.highest.position;
        const removableRoles = targetMember.roles.cache.filter(
          (r) => r.id !== guild.id && !r.managed && r.position < botPos
        );
        if (removableRoles.size > 0) {
          await targetMember.roles.remove(removableRoles, reason);
        }
        return {
          ok: true,
          actionText: `Cabut ${removableRoles.size} role di bawah bot`,
        };
      }

      default:
        return { ok: false, detail: `Jenis hukuman tidak dikenal: ${punishment}` };
    }
  } catch (err) {
    return { ok: false, detail: err.message || 'Gagal mengeksekusi hukuman.' };
  }
}

module.exports = {
  isStaff,
  canBotActOn,
  canModeratorActOn,
  executePunishment,
};
