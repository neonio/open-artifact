
/** The editor language is local to this page. Only interface labels go through the dictionary. */
import { formatLabel, languageDirection, readEditorLanguage, type EditorLanguage, type LanguageRequest } from '@openartifactsai/ui/language';
export {
  dictionaryFor, formatLabel, languageDirection, languages, matchLanguage,
  type EditorLanguage as Dictionary, type Language, type LanguageRequest, type Messages,
} from '@openartifactsai/ui/language';

let current: EditorLanguage = { lang: 'en', messages: {} };

export function uiText(key: string): string {
  return formatLabel(current.messages, key);
}

export function uiFormat(parts: TemplateStringsArray, ...values: unknown[]): string {
  const key = parts.reduce((text, part, index) => text + '{' + index + '}' + part);
  return formatLabel(current.messages, key, values);
}

export async function loadLanguage(): Promise<void> {
  const host = (window as Window & { openArtifactsWhiteboardLanguage?: LanguageRequest['host'] }).openArtifactsWhiteboardLanguage;
  current = await readEditorLanguage(host);
  document.documentElement.lang = current.lang;
  document.documentElement.dir = languageDirection(current.lang);
  document.title = uiText('Whiteboard');
}
