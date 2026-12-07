import i18n from 'i18n';
import { join } from 'node:path';

// 대사는 프로젝트 루트의 locales/ko.json 에 모여 있어요. (src/ 와 dist/ 어디서 실행해도 같은 위치)
i18n.configure({
  locales: ['ko'],
  directory: join(__dirname, '..', '..', 'locales'),
  defaultLocale: 'ko',
  objectNotation: true,
  updateFiles: false,
  syncFiles: false,
  logWarnFn: (msg) => console.log(msg),
  logErrorFn: (msg) => console.log(msg),
  missingKeyFn: (_locale, value) => value,
  mustacheConfig: { tags: ['{{', '}}'], disable: false },
});

i18n.setLocale('ko');

export { i18n };
