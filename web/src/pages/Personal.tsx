import { Card, Select, Stack, Text } from '@mantine/core';
import { useThemeChoice } from '../app/theme';
import { THEMES } from '../app/themes';
import { chooseLanguage, chosenLanguage, LANGUAGES, t } from '../i18n';
import { Option } from '../kit/Option';

/** What a person chooses for themselves. It works at once, without Save, and stays in this browser. */
export function Personal() {
  const theme = useThemeChoice();
  return (
    <Card withBorder>
      <Stack gap="sm" maw={420}>
        <Text size="sm" c="dimmed">{t('personal.text')}</Text>
        <Option id="language"><Select label={t('personal.language')} allowDeselect={false} data={[{ value: '', label: t('personal.sameAsBrowser') }, ...LANGUAGES.map((l) => ({ value: l.id, label: l.name }))]} value={chosenLanguage()} onChange={(v) => void chooseLanguage(v ?? '')} /></Option>
        <Option id="theme"><Select label={t('personal.theme')} allowDeselect={false} data={[{ value: '', label: t('shell.sameAsDevice') }, ...THEMES.map((x) => ({ value: x.id, label: x.name }))]} value={theme.chosen} onChange={(v) => theme.choose(v ?? '')} /></Option>
      </Stack>
    </Card>
  );
}
