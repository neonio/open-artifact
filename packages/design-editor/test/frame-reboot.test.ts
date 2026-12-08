import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { needsFrameReboot } from '../src/lib/frame.ts';

const VALID_V1 = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>body{margin:0}</style></head>
<body>
<x-dc><div>探索代码</div></x-dc>
<script type="text/x-dc" data-dc-script>class Component extends DCLogic {}</script>
</body>
</html>`;

const VALID_V2 = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>body{margin:0}</style></head>
<body>
<x-dc><div>探索项目</div></x-dc>
<script type="text/x-dc" data-dc-script>class Component extends DCLogic {}</script>
</body>
</html>`;

const VALID_HEAD_CHANGED = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>body{margin:0;color:blue}</style></head>
<body>
<x-dc><div>探索项目</div></x-dc>
<script type="text/x-dc" data-dc-script>class Component extends DCLogic {}</script>
</body>
</html>`;

const PLAIN_V1 = `<!doctype html><html><head><style>.send{color:red}</style></head><body><div>探索代码</div></body></html>`;
const PLAIN_V2 = `<!doctype html><html><head><style>.send{color:blue}</style></head><body><div>探索项目</div></body></html>`;

describe('needsFrameReboot', () => {
  it('returns false when source is unchanged', () => {
    assert.equal(needsFrameReboot(VALID_V1, VALID_V1), false);
    assert.equal(needsFrameReboot(PLAIN_V1, PLAIN_V1), false);
  });

  it('returns false for normal in-template <x-dc> updates so board state survives', () => {
    assert.equal(needsFrameReboot(VALID_V1, VALID_V2), false);
  });

  it('returns true when plain HTML without <x-dc> changes', () => {
    assert.equal(needsFrameReboot(PLAIN_V1, PLAIN_V2), true);
  });

  it('returns true when recovering from plain HTML to a valid <x-dc> board', () => {
    assert.equal(needsFrameReboot(PLAIN_V1, VALID_V2), true);
  });

  it('returns true when <head> markup outside <x-dc> changes', () => {
    assert.equal(needsFrameReboot(VALID_V2, VALID_HEAD_CHANGED), true);
  });
});
