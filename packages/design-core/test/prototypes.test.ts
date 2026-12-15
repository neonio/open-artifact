import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkDesignProject } from '../src/index.ts';

const fixture = (name: string) => fileURLToPath(new URL(`../../../e2e/fixtures/design-${name}/`, import.meta.url));

function project(name: string): Map<string, string> {
  const dir = join(fixture(name), 'project');
  return new Map(readdirSync(dir).map(file => [file, readFileSync(join(dir, file), 'utf8')]));
}

it('warns once per screen that only mounts the entry, even under containers', () => {
  const findings = checkDesignProject(project('wrappers'));
  assert.deepEqual(findings.map(f => f.file).sort(), ['Cart.dc.html', 'Detail.dc.html', 'Home.dc.html']);
  for (const { file, level, message } of findings) {
    assert.equal(level, 'warning');
    assert.ok(message.includes(file) && message.includes('Main.dc.html') && message.includes('reference/prototypes.md'), message);
  }
});

it('ignores comments and layout boxes but leaves a screen with its own content alone', () => {
  const files = project('wrappers');
  const index = JSON.parse(files.get('canvas.json')!);
  delete index.boards['Main.dc.html'].is_interactive;
  files.set('canvas.json', JSON.stringify(index));
  const mount = '<dc-import name="Main" hint-size="390px,844px"></dc-import>';
  const screen = files.get('Home.dc.html')!;
  const check = (body: string) => {
    files.set('Home.dc.html', screen.replace(/<dc-import.*<\/dc-import>/, body));
    return checkDesignProject(files).filter(f => f.file === 'Home.dc.html');
  };
  assert.equal(check(`<!-- screen --> ${mount}`).length, 1);
  for (const body of [
    `Hello ${mount}`, `<div>${mount}<img alt="Photo"></div>`, mount + mount,
    `<button>${mount}</button>`, mount.replace('</dc-import>', 'Label</dc-import>'),
  ]) assert.deepEqual(check(body), [], body);
});

it('allows different previews of a leaf and resolves an interactive sibling in the same folder', () => {
  const files = project('prototype');
  const index = JSON.parse(files.get('canvas.json')!);
  const sample = project('wrappers').get('Home.dc.html')!;
  for (const [i, name] of ['Button', 'Primary', 'Secondary'].entries()) {
    const file = `ui/${name}.dc.html`;
    index.boards[file] = { x: i * 480, y: 1000, w: 390, h: 844 };
    index.order.push(file);
    const body = name === 'Button'
      ? '<button>Continue</button>'
      : `<dc-import name="Button" variant="${name}" hint-size="390px,844px"></dc-import>`;
    files.set(file, sample.replace(/<dc-import.*<\/dc-import>/, body));
  }
  files.set('canvas.json', JSON.stringify(index));
  assert.deepEqual(checkDesignProject(files), []);

  index.boards['ui/Button.dc.html'].is_interactive = true;
  files.set('canvas.json', JSON.stringify(index));
  const findings = checkDesignProject(files);
  assert.deepEqual(findings.map(f => f.file).sort(), ['ui/Primary.dc.html', 'ui/Secondary.dc.html']);
  for (const { message } of findings) assert.match(message, /ui\/Button\.dc\.html/);
});

it('keeps the multi-screen example clean and exits successfully for warnings alone', () => {
  assert.deepEqual(checkDesignProject(project('prototype')), []);
  const cli = fileURLToPath(new URL('../../type-server/src/cli.ts', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'check', fixture('wrappers'), '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.deepEqual(JSON.parse(result.stdout).findings.map((f: { level: string }) => f.level), ['warning', 'warning', 'warning']);
});
