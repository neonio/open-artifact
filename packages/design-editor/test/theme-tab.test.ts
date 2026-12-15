import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { before, beforeEach, describe, it } from 'node:test';

// The Theme tab's toasts come from the ui package, whose components the test runner can't load: a stub keeps them.
const stub = new URL('./toast-stub.ts', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@openartifactsai/ui') return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});

type Theme = typeof import('../src/services/theme.ts');
let theme: Theme;
let useDocument: typeof import('../src/state/document.ts').useDocument;
let toasts: typeof import('./toast-stub.ts').toasts;
let backgroundRow: () => import('../src/lib/theme/rows.ts').ColorRow | undefined;

const both = (light: string, dark: string) => ({ light, dark });
const source = `<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<x-dc>
<div style="background: #ffffff; color: #111111; padding: 8px"><p>Words</p><a style="color: #2255cc">More</a></div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{}'>
class Component extends DCLogic {}
</script>
</body></html>
`;

before(async () => {
  theme = await import('../src/services/theme.ts');
  ({ useDocument } = await import('../src/state/document.ts'));
  ({ toasts } = await import('./toast-stub.ts'));
  const { readSystemLooks } = await import('../src/lib/theme/system.ts');
  const { useDesignSystems } = await import('../src/services/design-systems.ts');
  const { useView } = await import('../src/state/view.ts');
  const { readArtboard, themeState } = await import('../src/lib/theme/apply.ts');
  const [look] = readSystemLooks([
    {
      namespace: 'harbor',
      title: 'Harbor – Design System',
      text: JSON.stringify({
        color: {
          themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
          tokens: [
            { name: 'paper', value: both('#ffffff', '#101418') },
            { name: 'ink', value: both('#111111', '#f4f4f4') },
            { name: 'brand', value: both('#2255cc', '#7aa2ff') },
          ],
        },
      }),
    },
  ]);
  assert.ok(look);
  useDesignSystems.setState({
    systems: [{ namespace: 'harbor', title: 'Harbor – Design System', artifact: '', version: null, copiedAt: '', colors: [], look, styles: [], families: [], spacing: [], radius: [] }],
    loaded: true,
  });
  useView.setState({ mode: 'focused', focused: 'a' });
  backgroundRow = () => themeState([{ file: 'a', reading: readArtboard(source, [look]) }], [look]).rows.find((each) => each.role === 'background');
});

const open = (readOnly: boolean) => {
  useDocument.getState().load({ title: 'Theme', readOnly, canvas: { text: '{}', hash: '1' }, boards: { a: { text: source, hash: 'a' } } });
  toasts.length = 0;
};

describe('the Theme tab on a canvas the person may only view', () => {
  beforeEach(() => open(true));

  it('picks no look and says nothing', () => {
    assert.equal(theme.pickThemeLook('harbor', 'dark'), 0);
    assert.equal(useDocument.getState().boards.a!.source, source);
    assert.deepEqual(toasts, []);
  });

  it('changes no color', () => {
    const row = backgroundRow();
    assert.ok(row);
    theme.changeThemeColor(row, '#fafafa');
    assert.equal(useDocument.getState().boards.a!.source, source);
    assert.deepEqual(toasts, []);
  });

  it('picks the look once the canvas can be edited', () => {
    open(false);
    assert.equal(theme.pickThemeLook('harbor', 'dark'), 1);
    assert.match(useDocument.getState().boards.a!.source!, /background: #101418; color: #f4f4f4/);
  });
});
