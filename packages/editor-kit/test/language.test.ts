import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setKitLanguage, uiFormat, uiLocale, uiText } from '../src/language.ts';
import { timeAgo } from '../src/collab/language.ts';

it('loads translated file controls on demand without importing a view or changing the default labels', async () => {
  assert.equal(uiText('Done'), 'Done');
  assert.equal(uiFormat`${0} / ${2}${null}`, '0 / 2');
  assert.equal(uiLocale('en-GB'), 'en-GB');
  setKitLanguage({
    uiText: (key) => key === 'Download' ? 'Descargar' : key,
    uiFormat: (parts, ...slots) => `${parts[1]?.trim()} ${slots[0]}`,
    uiLocale: () => 'es-ES',
  });
  try {
    const { DELIVERY_WORDS } = await import('../src/export-delivery.ts');
    assert.equal(DELIVERY_WORDS.download, 'Descargar');
    assert.equal(DELIVERY_WORDS.title(3), 'exports ready 3');
    assert.equal(uiLocale(), 'es-ES');
    const iso = '2026-01-17T12:00:00Z';
    assert.equal(timeAgo(iso, Date.parse(iso) + 90_000), 'm ago 1');
    assert.equal(timeAgo(iso, Date.parse(iso) + 90_000_000), new Date(iso).toLocaleDateString('es-ES'));
  } finally {
    setKitLanguage(undefined);
  }
  assert.equal(uiFormat`${2} exports ready`, '2 exports ready');
  assert.equal(uiLocale(), 'en-US');
});
