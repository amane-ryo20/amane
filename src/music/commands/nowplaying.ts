import {
  EmbedBuilder,
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { splitBar } from 'string-progressbar';
import { CMD, queues } from '../context';
import { i18n } from '../i18n';
import type { MusicCommand } from '../types';
import { ephemeral } from '../utils';

const hms = (seconds: number): string => new Date(seconds * 1000).toISOString().substring(11, 19);

const command: MusicCommand = {
  data: new SlashCommandBuilder()
    .setName(CMD.nowplaying)
    .setDescription(i18n.__('nowplaying.description'))
    .setContexts(InteractionContextType.Guild),
  cooldown: 10,
  execute(interaction: ChatInputCommandInteraction) {
    const queue = queues.get(interaction.guild!.id);

    if (!queue || !queue.songs.length) {
      return interaction
        .reply({ content: i18n.__('nowplaying.errorNotQueue'), flags: ephemeral })
        .catch(console.error);
    }

    const song = queue.songs[0];
    const seek = queue.position / 1000;
    const left = song.duration - seek;

    const nowPlaying = new EmbedBuilder()
      .setTitle(i18n.__('nowplaying.embedTitle'))
      .setDescription(`${song.title}\n${song.url}`)
      .setColor('#F8AA2A');

    if (song.duration > 0) {
      // 진행 막대의 기본 모양에는 이모지가 섞여 있어서 글자 기호로 바꿔요.
      const bar = splitBar(song.duration, seek, 20, '─', '●')[0];
      nowPlaying.addFields({
        name: '​',
        value: `${hms(seek)} [${bar}] ${hms(song.duration)}`,
        inline: false,
      });

      nowPlaying.setFooter({
        text: i18n.__mf('nowplaying.timeRemaining', { time: hms(Math.max(left, 0)) }),
      });
    } else {
      nowPlaying.addFields({ name: '​', value: `${hms(seek)}${i18n.__('nowplaying.live')}`, inline: false });
    }

    return interaction.reply({ embeds: [nowPlaying] }).catch(console.error);
  },
};

export default command;
