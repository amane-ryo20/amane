import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { commands as baseCommands } from './commands';
import { musicCommandData } from './music/registry';
import { ttsCommandData } from './tts';
import { rttCommandData } from './rtt';

// 기본 명령어(알람/핑) + 음악 명령어 + TTS 명령어를 한 번에 등록해요.
const commands = [...baseCommands, ...musicCommandData, ...ttsCommandData, ...rttCommandData];

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  console.error('.env에 DISCORD_TOKEN, CLIENT_ID를 설정하세요.');
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);

(async () => {
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log(`슬래시 명령어 ${commands.length}개 등록 완료 (${GUILD_ID ? '길드' : '전역'})`);
})()
  .catch(console.error)
  .finally(() => process.exit(0)); // 음악 모듈을 불러오면서 열린 연결이 있어도 확실히 끝내요.
