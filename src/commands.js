const { SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');

const PUNISHMENT_CHOICES = [
  { name: 'Tidak ada hukuman (Log saja)', value: 'none' },
  { name: 'Timeout sementara', value: 'timeout' },
  { name: 'Kick dari server', value: 'kick' },
  { name: 'Ban permanen', value: 'ban' },
  { name: 'Cabut semua role di bawah bot', value: 'strip_roles' },
];

const withLogChannel = (builder, description = 'Channel log khusus untuk perintah ini (opsional)') => {
  builder.addChannelOption((o) =>
    o.setName('log_channel').setDescription(description).addChannelTypes(ChannelType.GuildText)
  );
  return builder;
};

const commands = [
  withLogChannel(
    new SlashCommandBuilder()
      .setName('warn')
      .setDescription('Beri peringatan ke anggota dan jalankan eskalasi otomatis bila mencapai batas')
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Alasan peringatan').setRequired(true))
  ),

  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('Lihat daftar peringatan anggota')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true)),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('clearwarn')
      .setDescription('Hapus semua peringatan anggota')
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true))
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('timeout')
      .setDescription('Timeout (mute sementara) anggota')
      .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
      .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true))
      .addIntegerOption((o) =>
        o.setName('minutes').setDescription('Durasi dalam menit (1 - 40320)').setMinValue(1).setMaxValue(40320).setRequired(true)
      )
      .addStringOption((o) => o.setName('reason').setDescription('Alasan timeout'))
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('kick')
      .setDescription('Keluarkan anggota dari server')
      .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
      .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Alasan kick'))
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('ban')
      .setDescription('Ban anggota dari server')
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addUserOption((o) => o.setName('user').setDescription('Anggota target').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Alasan ban'))
      .addIntegerOption((o) =>
        o.setName('delete_days').setDescription('Hapus riwayat pesan (0 - 7 hari)').setMinValue(0).setMaxValue(7)
      )
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('unban')
      .setDescription('Cabut ban berdasarkan User ID')
      .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
      .addStringOption((o) => o.setName('user_id').setDescription('ID pengguna Discord').setRequired(true))
      .addStringOption((o) => o.setName('reason').setDescription('Alasan unban'))
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('purge')
      .setDescription('Hapus pesan massal di channel ini (maksimal 100 pesan)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
      .addIntegerOption((o) =>
        o.setName('amount').setDescription('Jumlah pesan (1 - 100)').setMinValue(1).setMaxValue(100).setRequired(true)
      )
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('lock')
      .setDescription('Kunci channel saat ini agar @everyone tidak bisa mengirim pesan')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Channel target (default: channel ini)').addChannelTypes(ChannelType.GuildText)
      )
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('unlock')
      .setDescription('Buka kunci channel saat ini')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Channel target (default: channel ini)').addChannelTypes(ChannelType.GuildText)
      )
  ),

  new SlashCommandBuilder()
    .setName('automod')
    .setDescription('Atur Auto-Moderation dan daftar filter kata/domain secara dinamis')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('config')
          .setDescription('Atur opsi Auto-Moderation server')
          .addBooleanOption((o) => o.setName('enabled').setDescription('Aktifkan/nonaktifkan Auto-Mod'))
          .addBooleanOption((o) => o.setName('block_links').setDescription('Blokir semua link non-whitelist'))
          .addBooleanOption((o) => o.setName('block_invites').setDescription('Blokir link invite Discord'))
          .addBooleanOption((o) => o.setName('block_mentions').setDescription('Blokir mention massal'))
          .addIntegerOption((o) =>
            o.setName('mention_limit').setDescription('Batas jumlah mention (2 - 30)').setMinValue(2).setMaxValue(30)
          )
          .addBooleanOption((o) => o.setName('block_spam').setDescription('Blokir spam pesan beruntun'))
          .addStringOption((o) =>
            o
              .setName('punishment')
              .setDescription('Hukuman saat melanggar Auto-Mod')
              .addChoices(...PUNISHMENT_CHOICES)
          )
          .addIntegerOption((o) =>
            o.setName('timeout_minutes').setDescription('Durasi timeout (menit)').setMinValue(1).setMaxValue(40320)
          )
          .addChannelOption((o) =>
            o
              .setName('mod_log_channel')
              .setDescription('Channel log default moderasi & server')
              .addChannelTypes(ChannelType.GuildText)
          )
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('filter-add')
          .setDescription('Tambah kata, domain terblokir, atau domain whitelist')
          .addStringOption((o) =>
            o
              .setName('type')
              .setDescription('Jenis filter')
              .setRequired(true)
              .addChoices(
                { name: 'Kata/Frasa Terblokir (word)', value: 'word' },
                { name: 'Domain Terblokir (domain)', value: 'domain' },
                { name: 'Whitelist Domain Aman (whitelist_domain)', value: 'whitelist_domain' }
              )
          )
          .addStringOption((o) =>
            o.setName('pattern').setDescription('Kata atau domain (contoh: scam.xyz atau youtube.com)').setRequired(true)
          )
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('filter-remove')
          .setDescription('Hapus filter kustom yang pernah ditambahkan')
          .addStringOption((o) =>
            o
              .setName('type')
              .setDescription('Jenis filter')
              .setRequired(true)
              .addChoices(
                { name: 'Kata/Frasa Terblokir (word)', value: 'word' },
                { name: 'Domain Terblokir (domain)', value: 'domain' },
                { name: 'Whitelist Domain Aman (whitelist_domain)', value: 'whitelist_domain' }
              )
          )
          .addStringOption((o) => o.setName('pattern').setDescription('Kata atau domain yang ingin dihapus').setRequired(true))
      )
    )
    .addSubcommand((sub) =>
      sub.setName('filter-list').setDescription('Tampilkan ringkasan filter kata & domain aktif di server')
    ),

  new SlashCommandBuilder()
    .setName('honeypot')
    .setDescription('Konfigurasi jebakan Honeypot dan pilihan hukuman lengkap')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('set')
          .setDescription('Atur channel, log, dan hukuman Honeypot secara dinamis')
          .addBooleanOption((o) => o.setName('enabled').setDescription('Aktifkan/matikan Honeypot').setRequired(true))
          .addChannelOption((o) =>
            o.setName('channel').setDescription('Channel jebakan Honeypot').addChannelTypes(ChannelType.GuildText)
          )
          .addStringOption((o) =>
            o
              .setName('punishment')
              .setDescription('Pilihan hukuman saat anggota mengirim pesan di channel Honeypot')
              .addChoices(...PUNISHMENT_CHOICES)
          )
          .addIntegerOption((o) =>
            o
              .setName('timeout_minutes')
              .setDescription('Durasi timeout jika memilih hukuman timeout (menit)')
              .setMinValue(1)
              .setMaxValue(40320)
          )
          .addIntegerOption((o) =>
            o
              .setName('delete_msg_seconds')
              .setDescription('Hapus riwayat pesan saat ban (0 - 604800 detik)')
              .setMinValue(0)
              .setMaxValue(604800)
          ),
        'Channel log khusus untuk mencatat pesan terhapus & hukuman Honeypot'
      )
    )
    .addSubcommand((sub) => sub.setName('status').setDescription('Lihat konfigurasi Honeypot saat ini')),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('welcome')
      .setDescription('Atur pesan sambutan, role awal, dan pesan perpisahan')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Channel welcome').addChannelTypes(ChannelType.GuildText)
      )
      .addRoleOption((o) => o.setName('role').setDescription('Role otomatis saat member baru masuk'))
      .addStringOption((o) =>
        o.setName('message').setDescription('Template welcome ({user}, {server}, {memberCount})')
      )
      .addChannelOption((o) =>
        o.setName('goodbye_channel').setDescription('Channel goodbye').addChannelTypes(ChannelType.GuildText)
      )
  ),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('rolepanel')
      .setDescription('Buat tombol self-assign role di channel ini')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
      .addStringOption((o) => o.setName('title').setDescription('Judul panel role').setRequired(true))
      .addRoleOption((o) => o.setName('role1').setDescription('Role 1').setRequired(true))
      .addRoleOption((o) => o.setName('role2').setDescription('Role 2'))
      .addRoleOption((o) => o.setName('role3').setDescription('Role 3'))
  ),

  new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Kelola panel & tiket bantuan / laporan privat')
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('create')
          .setDescription('Buat panel pengumuman tiket (Embed + tombol buat tiket)')
          .addChannelOption((o) =>
            o.setName('channel').setDescription('Channel tujuan panel tiket').addChannelTypes(ChannelType.GuildText).setRequired(true)
          )
          .addStringOption((o) => o.setName('title').setDescription('Judul embed tiket').setRequired(true))
          .addStringOption((o) => o.setName('description').setDescription('Isi pesan embed tiket').setRequired(true))
          .addStringOption((o) => o.setName('button_label').setDescription('Label tombol (default: Buat Tiket)'))
          .addStringOption((o) => o.setName('color').setDescription('Warna hex embed, contoh: #0ea5e9')),
        'Channel log untuk melihat pesan member di tiket & log panel'
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('edit')
          .setDescription('Edit panel tiket berdasarkan ID')
          .addIntegerOption((o) => o.setName('id').setDescription('ID panel tiket (cek via /ticket list)').setRequired(true))
          .addStringOption((o) => o.setName('title').setDescription('Judul embed baru'))
          .addStringOption((o) => o.setName('description').setDescription('Isi pesan embed baru'))
          .addStringOption((o) => o.setName('button_label').setDescription('Label tombol baru'))
          .addStringOption((o) => o.setName('color').setDescription('Warna hex baru'))
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('delete')
          .setDescription('Hapus panel tiket berdasarkan ID')
          .addIntegerOption((o) => o.setName('id').setDescription('ID panel tiket').setRequired(true))
      )
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Lihat daftar ID panel tiket di server'))
    .addSubcommand((sub) =>
      withLogChannel(sub.setName('close').setDescription('Tutup dan hapus channel tiket saat ini'))
    ),

  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Buat, edit, atau hapus pengumuman (teks biasa atau embed)')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('create')
          .setDescription('Kirim pengumuman baru')
          .addChannelOption((o) =>
            o.setName('channel').setDescription('Channel tujuan').addChannelTypes(ChannelType.GuildText).setRequired(true)
          )
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Bentuk pengumuman (embed / text)')
              .setRequired(true)
              .addChoices(
                { name: 'Teks Embed', value: 'embed' },
                { name: 'Teks Biasa', value: 'text' }
              )
          )
          .addStringOption((o) => o.setName('content').setDescription('Isi pesan pengumuman').setRequired(true))
          .addStringOption((o) => o.setName('title').setDescription('Judul embed (khusus mode Teks Embed)'))
          .addStringOption((o) =>
            o.setName('color').setDescription('Warna hex embed, contoh: #3b82f6 (khusus mode Teks Embed)')
          ),
        'Channel log untuk mencatat announce dibuat, diedit, dan dihapus'
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('edit')
          .setDescription('Edit pengumuman yang sudah dibuat bot berdasarkan ID')
          .addIntegerOption((o) =>
            o
              .setName('id')
              .setDescription('ID pengumuman (ketik untuk mencari & melihat isi)')
              .setRequired(true)
              .setAutocomplete(true)
          )
          .addStringOption((o) =>
            o
              .setName('mode')
              .setDescription('Ubah bentuk pengumuman (opsional)')
              .addChoices(
                { name: 'Teks Embed', value: 'embed' },
                { name: 'Teks Biasa', value: 'text' }
              )
          )
          .addStringOption((o) =>
            o.setName('content').setDescription('Isi pesan baru (kosongkan untuk edit via form terisi)')
          )
          .addStringOption((o) => o.setName('title').setDescription('Judul baru (khusus mode Teks Embed)'))
          .addStringOption((o) =>
            o.setName('color').setDescription('Warna hex baru, contoh: #22c55e (khusus mode Teks Embed)')
          )
      )
    )
    .addSubcommand((sub) =>
      withLogChannel(
        sub
          .setName('delete')
          .setDescription('Hapus pengumuman berdasarkan ID')
          .addIntegerOption((o) =>
            o.setName('id').setDescription('ID pengumuman').setRequired(true).setAutocomplete(true)
          )
      )
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('Lihat daftar ID pengumuman tersimpan di server')),

  withLogChannel(
    new SlashCommandBuilder()
      .setName('remind')
      .setDescription('Jadwalkan pengingat di channel ini')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
      .addIntegerOption((o) =>
        o.setName('minutes').setDescription('Kirim pengingat dalam berapa menit (1 - 10080)').setMinValue(1).setMaxValue(10080).setRequired(true)
      )
      .addStringOption((o) => o.setName('message').setDescription('Isi pengingat').setRequired(true))
  ),
].map((cmd) => cmd.toJSON());

module.exports = { commands };
