import {
  InteractionContextType,
  PermissionsBitField,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type TextChannel,
} from 'discord.js';
import { CMD, musicCommands, queues } from '../context';
import { i18n } from '../i18n';
import { MusicQueue } from '../structs/MusicQueue';
import { Song } from '../structs/Song';
import type { MusicCommand } from '../types';
import { ephemeral, errMsg, playlistPattern, videoPattern } from '../utils';

const OPTION = '곡';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.play)
    .setDescription(i18n.__('play.description'))
    .setContexts(InteractionContextType.Guild)
    .addStringOption((option) =>
      option.setName(OPTION).setDescription(i18n.__('play.args.song')).setRequired(true),
    ),
  cooldown: 3,
  permissions: [PermissionsBitField.Flags.Connect, PermissionsBitField.Flags.Speak],
  async execute(interaction: ChatInputCommandInteraction, input?: string) {
    // /검색 에서 곡을 골랐을 때는 input 으로 URL 이 넘어와요.
    const url = interaction.options.getString(OPTION) ?? input;

    const guildMember = interaction.guild!.members.cache.get(interaction.user.id);
    const channel = guildMember?.voice.channel;

    if (!channel) {
      return interaction
        .reply({ content: i18n.__('common.errorNotChannel'), flags: ephemeral })
        .catch(console.error);
    }

    const queue = queues.get(interaction.guild!.id);

    if (queue && channel.id !== queue.channelId) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    if (!url) {
      return interaction
        .reply({ content: i18n.__('common.errorCommand'), flags: ephemeral })
        .catch(console.error);
    }

    // 이후의 모든 안내는 이 "불러오는 중" 메시지를 고쳐서 보내요.
    if (interaction.replied || interaction.deferred) {
      await interaction.editReply(i18n.__('common.loading')).catch(console.error);
    } else {
      await interaction.reply(i18n.__('common.loading')).catch(console.error);
    }
    const say = (content: string) => interaction.editReply({ content }).catch(console.error);

    // 재생목록 링크면 재생목록 명령어로 넘겨요.
    if (playlistPattern.test(url)) {
      await say(i18n.__('play.linkIsPlaylist'));
      return musicCommands.get(CMD.playlist)!.execute(interaction, OPTION);
    }

    // 검색 기능은 없앴어요. 유튜브 영상 링크만 받아요.
    if (!videoPattern.test(url)) {
      return say(i18n.__('play.errorNotLink'));
    }

    let song: Song;

    try {
      song = await Song.from(url);
    } catch (error) {
      console.error(errMsg(error));

      if (error instanceof Error && error.name === 'NoResults') {
        return say(i18n.__mf('play.errorNoResults', { url: `<${url}>` }));
      }
      if (error instanceof Error && error.name === 'InvalidURL') {
        return say(i18n.__mf('play.errorInvalidURL', { url: `<${url}>` }));
      }
      return say(i18n.__('common.errorCommand'));
    }

    if (queue) {
      queue.enqueue(song);

      interaction.deleteReply().catch(() => {});
      return (interaction.channel as TextChannel)
        .send({ content: i18n.__mf('play.queueAdded', { title: song.title, author: interaction.user.id }) })
        .catch(console.error);
    }

    let newQueue: MusicQueue;
    try {
      newQueue = await MusicQueue.getOrCreate(interaction, channel);
    } catch (error) {
      console.error(`[음악] 음성 채널 연결 실패: ${errMsg(error)}`);
      return say(i18n.__('common.errorCommand'));
    }

    newQueue.enqueue(song);
    interaction.deleteReply().catch(() => {});
  },
};

export default command;
