import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ago, avatarColor, bytesText, copyText, fileNameOf, formatKind, initials, type TextCopier } from '../src/lib/format.ts';
import { fill, localeOf, translate } from '../src/lib/i18n.ts';
import shellPtBR from '../src/lib/locales/pt-BR.json' with { type: 'json' };

describe('format', () => {
  it('formats sizes', () => {
    assert.equal(bytesText(undefined), '');
    assert.equal(bytesText(512), '512 B');
    assert.equal(bytesText(1536), '1.5 KB');
    assert.equal(bytesText(50 * 1024 * 1024), '50 MB');
  });

  it('formats relative times', () => {
    const now = Date.parse('2026-05-10T12:00:00Z');
    assert.equal(ago(null, now), '');
    assert.equal(ago('nonsense', now), '');
    assert.equal(ago('2026-05-10T11:59:30Z', now, 'en'), translate('en', 'justNow'));
    // 2026-12-01: "just now" came in the page's language whatever language was asked for.
    assert.equal(ago('2026-05-10T11:59:30Z', now, 'zh-CN'), translate('zh-CN', 'justNow'));
    assert.equal(ago('2026-05-10T11:59:30Z', now, 'zh'), translate('zh-CN', 'justNow'));
    assert.equal(ago('2026-05-10T11:59:30Z', now, 'pt-BR'), 'agora mesmo');
    assert.equal(ago('2026-05-10T11:55:00Z', now, 'en'), '5 minutes ago');
    assert.equal(ago('2026-05-09T12:00:00Z', now, 'en'), 'yesterday');
  });

  it('makes initials and stable colors', () => {
    assert.equal(initials('Ada Lovelace'), 'AL');
    assert.equal(initials('宝玉'), '宝');
    assert.equal(initials(''), '?');
    assert.equal(avatarColor('x'), avatarColor('x'));
  });

  it('picks export icons by label', () => {
    assert.equal(formatKind('PDF document'), 'pdf');
    assert.equal(formatKind('Project folder (.zip)'), 'folder');
    assert.equal(formatKind('PNG image'), 'image');
    assert.equal(formatKind('Standalone HTML'), 'html');
    assert.equal(formatKind('Something else'), 'file');
    assert.equal(formatKind('PNG images (.zip)'), 'image', 'a zip of images is images');
    assert.equal(formatKind('ZIP archive'), 'file');
    assert.equal(formatKind('Word document'), 'document');
    assert.equal(formatKind('Excel'), 'spreadsheet');
    assert.equal(formatKind('CSV'), 'spreadsheet');
  });
});

describe('i18n', () => {
  it('chooses a translation by browser language and defaults to English', () => {
    assert.equal(localeOf('zh-CN'), 'zh-CN');
    assert.equal(localeOf('zh-TW'), 'zh-CN');
    for (const tag of ['pt', 'pt-BR', 'PT-br', 'pt-PT']) assert.equal(localeOf(tag), 'pt-BR', tag);
    assert.equal(localeOf('ptx'), 'en');
    assert.equal(localeOf('fr-FR'), 'en');
    assert.equal(localeOf('en-US'), 'en');
    assert.equal(localeOf(undefined), 'en');
  });

  it('fills placeholders and falls back to English', () => {
    assert.equal(fill('Hi {name}, {missing}', { name: 'A' }), 'Hi A, {missing}');
    assert.equal(translate('en', 'sendToAgent', { agent: 'Helper' }), 'Send to Helper');
    assert.equal(translate('zh-CN', 'sendToAgent', { agent: 'Helper' }), '发给 Helper');
    assert.equal(translate('pt-BR', 'sendToAgent', { agent: 'Helper' }), 'Enviar para Helper');
    assert.equal(translate('pt-BR', 'askImagesTooMany', { count: 5 }), 'Cada mensagem pode ter até 5 imagens.');
    assert.equal(translate('pt-BR', 'settingsAccess'), 'Acesso e limites');
  });

  it('keeps the English placeholders in every Portuguese Shell message', () => {
    const params = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(shellPtBR) as (keyof typeof shellPtBR)[]) {
      const text = translate('pt-BR', key);
      assert.equal(text, shellPtBR[key], key);
      assert.ok(text.trim(), key);
      assert.deepEqual(params(text), params(translate('en', key)), key);
    }
  });

  it('keeps the sharing scope, example host and publishing command in Portuguese', () => {
    assert.equal(translate('pt-BR', 'onlyThisComputer'), 'Somente este computador');
    const example = translate('en', 'pubAddressPlaceholder');
    assert.equal(translate('pt-BR', 'pubAddressPlaceholder'), example);
    assert.ok(translate('pt-BR', 'pubHostInvalid').includes(example));
    for (const key of ['siteTypesYouMayPublish', 'siteTypeDelistedManage'] as const) {
      assert.ok(translate('pt-BR', key).includes('open-artifacts types publish'), key);
    }
  });
});

describe('fileNameOf', () => {
  it('reads the download name from Content-Disposition, filename* first', () => {
    assert.equal(fileNameOf(`attachment; filename="My deck.zip"; filename*=UTF-8''%E6%88%91%E7%9A%84.zip`), '我的.zip');
    assert.equal(fileNameOf('attachment; filename="plain.zip"'), 'plain.zip');
    assert.equal(fileNameOf('attachment; filename=bare.zip'), 'bare.zip');
    assert.equal(fileNameOf(`attachment; filename="ok.zip"; filename*=UTF-8''%E0%A4%A`), 'ok.zip');
    assert.equal(fileNameOf(null), '');
    assert.equal(fileNameOf('inline'), '');
  });
});

describe('copyText', () => {
  /** A copier whose clipboard and copy command answer as told, and that notes which ways were tried. */
  const copier = (clipboard: boolean, command: boolean) => {
    const tried: string[] = [];
    const ways: TextCopier = {
      writeText: async (text) => {
        tried.push(`clipboard:${text}`);
        if (!clipboard) throw Object.assign(new Error('refused'), { name: 'NotAllowedError' });
      },
      copyCommand: (text) => {
        tried.push(`command:${text}`);
        return command;
      },
    };
    return { ways, tried };
  };

  it('copies through the clipboard when it takes the text', async () => {
    const { ways, tried } = copier(true, false);
    assert.equal(await copyText('https://a.example/x', ways), true);
    assert.deepEqual(tried, ['clipboard:https://a.example/x']);
  });

  it('falls back to the copy command when the clipboard refuses', async () => {
    const { ways, tried } = copier(false, true);
    assert.equal(await copyText('/tmp/board', ways), true);
    assert.deepEqual(tried, ['clipboard:/tmp/board', 'command:/tmp/board']);
  });

  it('tells the caller when neither way copied', async () => {
    const { ways } = copier(false, false);
    assert.equal(await copyText('https://a.example/x', ways), false);
  });

  it('counts a clipboard that is not there at all as refused', async () => {
    const tried: string[] = [];
    const missing: TextCopier = {
      writeText: () => {
        throw new TypeError('no clipboard');
      },
      copyCommand: () => (tried.push('command'), false),
    };
    assert.equal(await copyText('x', missing), false);
    assert.deepEqual(tried, ['command']);
  });
});
