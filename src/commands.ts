import {
  SlashCommandBuilder,
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  InteractionContextType,
  PermissionFlagsBits,
} from 'discord.js';
import { SAVE_MENU_NAME } from './quotes';
import { MAX_REVIEW_LENGTH } from './profile';
import { MIN_BET } from './updown';
import { SLOT_MAX_BET, SLOT_MIN_BET } from './slot';
import { GIVE_MAX } from './leveling';
import { ROULETTE_MIN_BET } from './roulette';
import { vocaCommand } from './voca';

// 관련 있는 명령어는 하위 명령어로 묶어요. (예: /알람 설정, /알람 목록)
// 디스코드 권한 설정은 묶음 전체에만 걸 수 있어서, 묶음 안의 관리자 전용 명령어는 실행할 때 코드에서 권한을 확인해요.
export const commands = [
  new SlashCommandBuilder()
    .setName('알람')
    .setDescription('알람을 등록하고 관리합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('설정')
        .setDescription('지정한 시각에 선생님을 호출하는 알람을 등록합니다.')
        .addStringOption((o) =>
          o
            .setName('시각')
            .setDescription('예: 14:30 또는 2026-12-25 09:00')
            .setRequired(true),
        )
        .addStringOption((o) =>
          o
            .setName('메시지')
            .setDescription('알람 시각에 전송할 메시지입니다.')
            .setMaxLength(200)
            .setRequired(true),
        )
        .addBooleanOption((o) =>
          o.setName('매일반복').setDescription('true면 매일 같은 시각에 반복합니다.'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('목록')
        .setDescription('선생님이 등록한 알람 목록을 표시합니다.'),
    )
    .addSubcommand((s) =>
      s
        .setName('삭제')
        .setDescription('선생님이 등록한 알람을 삭제합니다.')
        .addStringOption((o) =>
          o
            .setName('알람')
            .setDescription('삭제할 알람 (목록에서 선택하십시오)')
            .setAutocomplete(true)
            .setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('핑')
    .setDescription('아마네의 응답 속도를 확인합니다.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('레벨')
    .setDescription('레벨을 확인하고 레벨 관련 설정을 변경합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('보기')
        .setDescription('선생님의 레벨과 포인트를 표시합니다. (채팅 1번 / 음성 1분 = 1포인트)')
        .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 레벨을 확인할 때 선택하십시오.')),
    )
    .addSubcommand((s) =>
      s
        .setName('알림')
        .setDescription('내 레벨업 안내를 켜거나 끕니다. (꺼도 크레딧은 지급됩니다)')
        .addBooleanOption((o) => o.setName('켜기').setDescription('true 면 켜고, false 면 끕니다.').setRequired(true)),
    )
    .addSubcommand((s) =>
      s
        .setName('채널')
        .setDescription('레벨업 안내를 보낼 채널을 고정합니다. (관리자 전용)')
        .addStringOption((o) =>
          o.setName('채널아이디').setDescription("채널 ID (고정을 풀려면 '해제' 입력)").setRequired(true),
        ),
    )
    .addSubcommandGroup((g) =>
      g
        .setName('초기화')
        .setDescription('레벨을 초기화합니다. (관리자 전용)')
        .addSubcommand((s) =>
          s
            .setName('유저')
            .setDescription('특정 선생님의 레벨을 초기화합니다. (관리자 전용)')
            .addUserOption((o) => o.setName('선생님').setDescription('초기화할 선생님').setRequired(true)),
        )
        .addSubcommand((s) => s.setName('전체').setDescription('이 서버의 모든 선생님의 레벨을 초기화합니다. (관리자 전용)')),
    ),

  new SlashCommandBuilder()
    .setName('크레딧')
    .setDescription('크레딧을 확인하거나 지급합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('보기')
        .setDescription('보유한 크레딧을 표시합니다. (레벨이 오를 때마다 지급됩니다)')
        .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 크레딧을 확인할 때 선택하십시오.')),
    )
    .addSubcommand((s) =>
      s
        .setName('지급')
        .setDescription('선생님에게 크레딧을 지급합니다. (관리자 전용)')
        .addUserOption((o) => o.setName('선생님').setDescription('크레딧을 받을 선생님').setRequired(true))
        .addIntegerOption((o) =>
          o
            .setName('크레딧')
            .setDescription(`지급할 크레딧 (1 ~ ${GIVE_MAX})`)
            .setMinValue(1)
            .setMaxValue(GIVE_MAX)
            .setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('상점')
    .setDescription('크레딧 상점을 이용합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('구매')
        .setDescription('크레딧으로 구매할 수 있는 아이템을 표시하고 구매합니다.'),
    )
    .addSubcommand((s) =>
      s
        .setName('내역')
        .setDescription('내 크레딧, 사용 중인 패스, 최근 구매 내역을 표시합니다.'),
    )
    .addSubcommand((s) =>
      s
        .setName('설정')
        .setDescription('상점 설정을 확인하거나 변경합니다. (관리자 전용)')
        .addRoleOption((o) => o.setName('관리자역할').setDescription('관리자 패스로 잠시 줄 역할'))
        .addUserOption((o) => o.setName('설탕').setDescription('설탕 소환권으로 부를 선생님')),
    ),

  new SlashCommandBuilder()
    .setName('게임')
    .setDescription('크레딧을 걸고 게임을 합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('업다운')
        .setDescription('다른 선생님과 크레딧을 걸고 업다운 승부를 합니다. (1~20, 기준 숫자보다 큰지 작은지 맞히기)')
        .addUserOption((o) => o.setName('상대').setDescription('승부할 선생님').setRequired(true))
        .addIntegerOption((o) =>
          o.setName('크레딧').setDescription(`각자 걸 크레딧 (${MIN_BET} 이상)`).setMinValue(MIN_BET).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('슬롯머신')
        .setDescription('크레딧을 걸고 7칸 슬롯머신을 돌립니다. 족보에 따라 -10~100배가 적용됩니다.')
        .addIntegerOption((o) =>
          o
            .setName('크레딧')
            .setDescription(`걸 크레딧 (${SLOT_MIN_BET} ~ ${SLOT_MAX_BET})`)
            .setMinValue(SLOT_MIN_BET)
            .setMaxValue(SLOT_MAX_BET)
            .setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('러시안룰렛')
        .setDescription('2~6명이 크레딧을 걸고 러시안룰렛을 합니다. 걸린 사람의 판돈을 나머지가 나눠 가집니다.')
        .addIntegerOption((o) =>
          o
            .setName('크레딧')
            .setDescription(`각자 걸 크레딧 (${ROULETTE_MIN_BET} 이상)`)
            .setMinValue(ROULETTE_MIN_BET)
            .setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('프로필')
    .setDescription('선생님의 프로필과 받은 후기를 표시합니다.')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('다른 선생님의 프로필을 확인할 때 선택하십시오.')),

  new SlashCommandBuilder()
    .setName('후기')
    .setDescription('다른 선생님에게 남기는 후기를 관리합니다.')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((s) =>
      s
        .setName('작성')
        .setDescription('다른 선생님에게 후기를 남깁니다. (한 사람에게 하나, 다시 작성하면 수정됩니다)')
        .addUserOption((o) => o.setName('선생님').setDescription('후기를 남길 선생님').setRequired(true))
        .addStringOption((o) =>
          o.setName('내용').setDescription(`후기 내용 (${MAX_REVIEW_LENGTH}자까지)`).setMaxLength(MAX_REVIEW_LENGTH).setRequired(true),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('삭제')
        .setDescription('내가 남긴 후기를 삭제합니다. (메시지 관리 권한이 있으면 다른 사람의 후기도)')
        .addUserOption((o) => o.setName('선생님').setDescription('후기를 받은 선생님').setRequired(true))
        .addUserOption((o) => o.setName('작성자').setDescription('(관리자) 다른 사람이 작성한 후기를 삭제할 때만 선택하십시오.')),
    ),

  new SlashCommandBuilder()
    .setName('입퇴장')
    .setDescription('입장/퇴장 안내를 설정합니다. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('채널')
        .setDescription('입장/퇴장 시 프로필을 게시할 채널을 지정합니다. (관리자 전용)')
        .addStringOption((o) =>
          o.setName('채널아이디').setDescription("채널 ID (그만 올리려면 '해제' 입력)").setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('로그')
    .setDescription('서버 로그를 설정합니다. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('채널')
        .setDescription('이 서버의 로그(메시지 수정/삭제, 입장/퇴장 등)를 기록할 채널을 지정합니다. (관리자 전용)')
        .addStringOption((o) =>
          o.setName('채널아이디').setDescription("채널 ID (그만 기록하려면 '해제' 입력)").setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('접속시간')
    .setDescription('접속 시간 보고를 설정합니다. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addSubcommand((s) =>
      s
        .setName('채널')
        .setDescription('매일 00시에 전날 접속 시간(온라인·방해금지)을 게시할 채널을 지정합니다. (관리자 전용)')
        .addStringOption((o) =>
          o.setName('채널아이디').setDescription("채널 ID (그만 올리려면 '해제' 입력)").setRequired(true),
        ),
    ),

  new SlashCommandBuilder()
    .setName('차단')
    .setDescription('서버에 없는 사용자도 유저 ID 로 미리 차단합니다. (차단 권한 필요)')
    .setContexts(InteractionContextType.Guild)
    // "멤버 차단하기" 권한이 있는 사람에게만 명령어가 보여요.
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption((o) =>
      o.setName('아이디').setDescription('차단할 유저 ID (17~20자리 숫자)').setRequired(true),
    )
    .addStringOption((o) => o.setName('사유').setDescription('차단 사유').setMaxLength(400))
    .addIntegerOption((o) =>
      o.setName('메시지삭제').setDescription('삭제할 최근 메시지 기간 (0~7일, 기본 0)').setMinValue(0).setMaxValue(7),
    ),

  new SlashCommandBuilder()
    .setName('순위')
    .setDescription('이 서버의 레벨 순위 TOP 10을 표시합니다.')
    .setContexts(InteractionContextType.Guild),

  new SlashCommandBuilder()
    .setName('어록')
    .setDescription('저장된 어록을 표시합니다. (어록을 선택하지 않으면 무작위)')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((o) => o.setName('선생님').setDescription('이 선생님의 어록만 확인할 때 선택하십시오.'))
    .addStringOption((o) =>
      o.setName('어록').setDescription('표시할 어록 (목록에서 선택하십시오)').setAutocomplete(true),
    ),

  vocaCommand, // 단어 외우기 (/단어 영어 제시, /단어 영어 보기 등)

  new SlashCommandBuilder()
    .setName('성경')
    .setDescription('오늘의 성경 구절을 표시합니다. (매일 00시에 바뀝니다)')
    .setContexts(InteractionContextType.Guild),

  // /성경 은 단독으로 쓰는 명령어라 하위 명령어(/성경 채널)를 붙일 수 없어서 따로 만들어요.
  new SlashCommandBuilder()
    .setName('성경채널')
    .setDescription('매일 00시에 오늘의 성경 구절을 게시할 채널을 지정합니다. (관리자 전용)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((o) =>
      o.setName('채널아이디').setDescription("채널 ID (그만 올리려면 '해제' 입력)").setRequired(true),
    ),

  new SlashCommandBuilder()
    .setName('역할지급')
    .setDescription('이모지 반응으로 역할을 지급합니다. (역할 관리 권한 필요)')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addSubcommand((s) =>
      s
        .setName('메세지')
        .setDescription('이모지 반응으로 역할을 지급할 메시지를 정합니다. (역할 관리 권한 필요)')
        .addStringOption((o) =>
          o.setName('메시지').setDescription("메시지 ID 또는 메시지 링크 (그만 쓰려면 '해제' 입력)").setRequired(true),
        )
        .addChannelOption((o) =>
          o.setName('채널').setDescription('메시지가 있는 채널 (비워 두면 지금 채널, 링크를 입력했다면 필요 없음)'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('이모지')
        .setDescription('역할 지급 메시지에 이모지와 역할을 연결합니다. (역할 관리 권한 필요)')
        .addStringOption((o) => o.setName('이모지').setDescription('반응으로 달 이모지 (예: 👍 또는 서버 이모지)').setRequired(true))
        .addRoleOption((o) => o.setName('역할').setDescription('지급할 역할 (비워 두면 이 이모지 연결을 삭제)')),
    )
    .addSubcommand((s) =>
      s
        .setName('설정')
        .setDescription('역할 지급 방식을 확인하거나 변경합니다. (역할 관리 권한 필요)')
        .addBooleanOption((o) =>
          o.setName('토글').setDescription('true 면 반응을 취소할 때 역할도 회수, false 면 한 번 받은 역할 유지'),
        )
        .addBooleanOption((o) =>
          o.setName('하나만').setDescription('true 면 이 메시지의 역할 중 하나만 가질 수 있음 (다른 걸 누르면 이전 역할 회수)'),
        ),
    ),

  // 메시지 우클릭 > 앱 > 어록 저장
  new ContextMenuCommandBuilder()
    .setName(SAVE_MENU_NAME)
    .setType(ApplicationCommandType.Message)
    .setContexts(InteractionContextType.Guild),
].map((c) => c.toJSON());
