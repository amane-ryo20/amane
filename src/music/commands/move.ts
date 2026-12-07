import move from 'array-move';
import { InteractionContextType, SlashCommandBuilder, type ChatInputCommandInteraction } from 'discord.js';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { canModifyQueue, ephemeral } from '../utils';

const FROM = '현재번호';
const TO = '새번호';

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.move)
    .setDescription(i18n.__('move.description'))
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((option) =>
      option.setName(FROM).setDescription(i18n.__('move.args.movefrom')).setRequired(true),
    )
    .addIntegerOption((option) =>
      option.setName(TO).setDescription(i18n.__('move.args.moveto')).setRequired(true),
    ),
  execute(interaction: ChatInputCommandInteraction) {
    const from = interaction.options.getInteger(FROM);
    const to = interaction.options.getInteger(TO);

    const member = interaction.guild!.members.cache.get(interaction.user.id);
    const queue = queues.get(interaction.guild!.id);

    if (!queue) {
      return interaction.reply({ content: i18n.__('move.errorNotQueue'), flags: ephemeral }).catch(console.error);
    }
    if (!member || !canModifyQueue(member)) {
      return interaction
        .reply({ content: i18n.__('common.errorNotSameChannel'), flags: ephemeral })
        .catch(console.error);
    }

    // 1번(지금 재생 중인 곡)은 옮길 수 없고, 존재하는 번호만 옮길 수 있어요.
    if (!from || !to || from <= 1 || from > queue.songs.length) {
      return interaction.reply({ content: i18n.__('move.usagesReply'), flags: ephemeral }).catch(console.error);
    }

    const song = queue.songs[from - 1];

    queue.songs = move(queue.songs, from - 1, to <= 1 ? 1 : Math.min(to - 1, queue.songs.length - 1));

    return interaction
      .reply({
        content: i18n.__mf('move.result', {
          author: interaction.user.id,
          title: song.title,
          index: to <= 1 ? 2 : Math.min(to, queue.songs.length),
        }),
      })
      .catch(console.error);
  },
};

export default command;
