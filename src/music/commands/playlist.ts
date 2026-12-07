import {
  EmbedBuilder,
  InteractionContextType,
  PermissionsBitField,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type TextChannel,
} from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import { MusicQueue } from '../structs/MusicQueue';
import { Playlist } from '../structs/Playlist';
import type { Song } from '../structs/Song';
import type { MusicCommand } from '../types';
import { ephemeral } from '../utils';

const OPTION = '재생목록';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.playlist)
    .setDescription(i18n.__('playlist.description'))
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('playlist.args.playlist')).setRequired(true),
    ),
  cooldown: 5,
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  async execute(interaction: ChatInputCommandInteraction, queryOptionName: string = OPTION) {
    const query = interaction.options.getString(queryOptionName);

    // /재생 에서 재생목록 링크가 넘어온 경우처럼 이미 응답했다면 그 메시지를 고쳐서 보내요.
    const already = interaction.replied || interaction.deferred;
    const fail = (content: string) =>
      (already
        ? interaction.editReply({ content })
        : interaction.reply({ content, flags: ephemeral })
      ).catch(console.error);

    const guildMember = interaction.guild!.members.cache.get(interaction.user.id);
    const channel = guildMember?.voice.channel;

    if (!channel) return fail(i18n.__('common.errorNotChannel'));

    const queue = queues.get(interaction.guild!.id);

    if (queue && channel.id !== queue.channelId) {
      return fail(i18n.__('common.errorNotSameChannel'));
    }

    if (!query) return fail(i18n.__('playlist.errorNotFoundPlaylist'));

    let playlist: Playlist;

    try {
      playlist = await Playlist.from(query.split(' ')[0], query);
    } catch (error) {
      console.error(error);
      return fail(i18n.__('playlist.errorNotFoundPlaylist'));
    }

    if (queue) {
      queue.songs.push(...playlist.videos);
    } else {
      let newQueue: MusicQueue;
      try {
        newQueue = await MusicQueue.getOrCreate(interaction, channel);
      } catch (error) {
        console.error(error);
        return fail(i18n.__('common.errorCommand'));
      }
      newQueue.enqueue(...playlist.videos);
    }

    const playlistEmbed = new EmbedBuilder()
      .setTitle(playlist.title.slice(0, 256))
      .setDescription(
        playlist.videos
          .map((song: Song, index: number) => `${index + 1}. ${song.title}`)
          .join('\n')
          .slice(0, 4095),
      )
      .setURL(playlist.url)
      .setColor('#F8AA2A')
      .setTimestamp();

    const payload = {
      content: i18n.__mf('playlist.startedPlaylist', { author: interaction.user.id }),
      embeds: [playlistEmbed],
    };

    if (already) return interaction.editReply(payload).catch(console.error);
    return interaction.reply(payload).catch(console.error);
  },
};

export default command;
