import { setKitLanguage } from '@openartifactsai/editor-kit/language';
import {
  languageDirection, readEditorLanguage, setUiLanguage, uiFormat, uiLocale, uiText, type HostLanguage,
} from '@openartifactsai/ui/language';

export { uiFormat, uiText };

/** Resolve the page language before the editor creates its menu and command labels. */
export async function loadLanguage(): Promise<void> {
  const page = window as Window & { openArtifactsSlidesLanguage?: HostLanguage };
  const active = await readEditorLanguage(page.openArtifactsSlidesLanguage);
  setUiLanguage(active);
  setKitLanguage({ uiText, uiFormat, uiLocale });
  const root = document.documentElement;
  root.lang = active.lang;
  root.dir = languageDirection(active.lang);
  document.title = uiText('Slides');
}
