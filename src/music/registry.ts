// 음악 명령어를 한곳에 모아 등록하고, 쿨다운/권한 확인 후 실행해 주는 곳이에요.
import { Collection, MessageFlags, type ChatInputCommandInteraction, type Snowflake } from 'discord.js';
import { musicCommands } from './context';
import { i18n } from './i18n';
import type { MusicCommand } from './types';
import { checkPermissions, errMsg, MissingPermissionsException } from './utils';

import help from './commands/help';
import loop from './commands/loop';
import move from './commands/move';
import nowplaying from './commands/nowplaying';
import pause from './commands/pause';
import play from './commands/play';
import playlist from './commands/playlist';
import queue from './commands/queue';
import remove from './commands/remove';
import resume from './commands/resume';
import search from './commands/search';
import shuffle from './commands/shuffle';
import skip from './commands/skip';
import skipto from './commands/skipto';
import uptime from './commands/uptime';
import volume from './commands/volume';

// /핑 은 기본 봇에 이미 있어서 evobot 의 ping 은 합치지 않았어요.
// /정지, /초대, /음악가사 는 슬래시 명령어에서 뺐어요. (정지는 재생 메시지의 "정지" 버튼으로만 쓸 수 있어요.)
const all: MusicCommand[] = [
  play,
  playlist,
  search,
  queue,
  nowplaying,
  skip,
  skipto,
  pause,
  resume,
  loop,
  shuffle,
  volume,
  move,
  remove,
  uptime,
  help,
];

for (const command of all) musicCommands.set(command.data.name, command);

/** 디스코드에 등록할 음악 명령어 목록 */
export const musicCommandData = all.map((c) => c.data.toJSON());

const cooldowns = new Collection<string, Collection<Snowflake, number>>();

/**
 * 음악 명령어면 처리하고 true, 아니면 false 를 돌려줘요.
 */
export async function handleMusicCommand(interaction: ChatInputCommandInteraction): Promise<boolean> {
  const command = musicCommands.get(interaction.commandName);
  if (!command) return false;

  const reply = (content: string) =>
    interaction.replied || interaction.deferred
      ? interaction.followUp({ content, flags: MessageFlags.Ephemeral })
      : interaction.reply({ content, flags: MessageFlags.Ephemeral });

  // 쿨다운
  if (!cooldowns.has(interaction.commandName)) cooldowns.set(interaction.commandName, new Collection());
  const timestamps = cooldowns.get(interaction.commandName)!;
  const cooldownMs = (command.cooldown || 1) * 1000;
  const now = Date.now();
  const last = timestamps.get(interaction.user.id);

  if (last && now < last + cooldownMs) {
    const timeLeft = ((last + cooldownMs - now) / 1000).toFixed(1);
    await reply(i18n.__mf('common.cooldownMessage', { time: timeLeft, name: interaction.commandName })).catch(
      console.error,
    );
    return true;
  }
  timestamps.set(interaction.user.id, now);
  setTimeout(() => timestamps.delete(interaction.user.id), cooldownMs);

  try {
    const permissionCheck = await checkPermissions(command, interaction);
    if (!permissionCheck.result) throw new MissingPermissionsException(permissionCheck.missing);

    await command.execute(interaction);
  } catch (error) {
    console.error(errMsg(error));

    const content =
      error instanceof MissingPermissionsException
        ? i18n.__mf('common.missingPermissions', { permissions: error.readable })
        : i18n.__('common.errorCommand');

    await reply(content).catch(console.error);
  }

  return true;
}
