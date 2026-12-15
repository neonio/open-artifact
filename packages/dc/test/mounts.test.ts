import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ReactNode } from 'react';

// The boards draw with React's production build: a development build freezes an element's props, and then every
// component keeps its box. Each test file runs in a process of its own, so this reaches only these tests.
process.env.NODE_ENV = 'production';
const { cloneElement, createElement, forwardRef, isValidElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { parseTemplate } = await import('../src/template.ts');
const { renderTemplate } = await import('../src/render.ts');
const { idsOf, mountBox, viaOf } = await import('../src/mounts.ts');

const Row = (props: { children?: ReactNode }) => createElement('div', { id: 'row' }, props.children);
const Button = (props: { children?: ReactNode }) => createElement('button', { className: 'kit-btn' }, props.children);
const Tip = (props: { children?: ReactNode }) => props.children;
const Root = (props: { children?: ReactNode }) => createElement('section', { id: 'root' }, props.children);
/** Hands its only child a ref, as a trigger or a slot does. */
const Trigger = (props: { children?: ReactNode }) => (isValidElement(props.children) ? cloneElement(props.children as never, { ref: () => undefined } as never) : null);
const Forwarded = forwardRef<HTMLButtonElement, { children?: ReactNode }>((props, ref) => createElement('button', { ref, className: 'fwd' }, props.children));
const KIT: Record<string, unknown> = { 'Kit.Row': Row, 'Kit.Button': Button, 'Kit.Tip': Tip, 'Kit.Root': Root, 'Kit.Trigger': Trigger, 'Kit.Forwarded': Forwarded, Plain: Button };

const draw = (source: string, directMounts = true, values: Record<string, unknown> = {}): string =>
  renderToStaticMarkup(
    renderTemplate(parseTemplate(source), values, {
      importComponent: () => null,
      globalComponent: (path) => (KIT[path] as never) ?? null,
      head: null,
      stamp: true,
      streaming: false,
      directMounts,
    }) as never,
  );

const nest = (inner: string) => `<x-import component-from-global-scope="Kit.Row">${inner}</x-import>`;

describe('components drawn without a box', () => {
  it('draws a component placed directly in another as itself; the outer one keeps its box', () => {
    const html = draw(nest('<x-import component-from-global-scope="Kit.Button">Save</x-import><x-import component-from-global-scope="Kit.Button">Undo</x-import>'));
    assert.match(html, /^<div style="display:contents" data-dc-boundary="x-import" data-dc-tpl="0"><div id="row"><button class="kit-btn">Save<\/button><button class="kit-btn">Undo<\/button><\/div><\/div>$/);
  });

  it('keeps every box with the switch off', () => {
    const html = draw(nest('<x-import component-from-global-scope="Kit.Button">Save</x-import>'), false);
    assert.match(html, /<div id="row"><div style="display:contents" data-dc-boundary="x-import" data-dc-tpl="1"><button class="kit-btn">Save<\/button><\/div><\/div>/);
  });

  it('hands over a size, but keeps the box for anything that places the component', () => {
    const sized = draw(nest('<x-import component-from-global-scope="Kit.Button" style="width: 120px; height: 40px; position: relative; margin: 4px">Hi</x-import>'));
    assert.match(sized, /<div id="row"><button class="kit-btn">Hi<\/button><\/div>/, 'the size goes on the root after the draw, not on a box');
    for (const style of ['position: absolute; left: 10px', 'top: 4px', 'z-index: 2', 'transform: scale(2)', 'width: 10px !important']) {
      const placed = draw(nest(`<x-import component-from-global-scope="Kit.Button" style="${style}">Hi</x-import>`));
      assert.match(placed, /<div id="row"><div style="[^"]*" data-dc-boundary="x-import"/, style);
    }
  });

  it('looks through branches and loops, but not through markup between the two', () => {
    assert.match(draw(nest('<sc-if value="{{ true }}"><x-import component-from-global-scope="Kit.Button">A</x-import></sc-if>')), /<div id="row"><button/);
    assert.match(draw(nest('<sc-for list="{{ rows }}" as="n"><x-import component-from-global-scope="Kit.Button">{{ n }}</x-import></sc-for>'), true, { rows: [1, 2] }), /<div id="row"><button class="kit-btn">1<\/button><button class="kit-btn">2<\/button><\/div>/);
    assert.match(draw(nest('<div class="gap"><x-import component-from-global-scope="Kit.Button">A</x-import></div>')), /<div class="gap" data-dc-tpl="1"><div style="display:contents" data-dc-boundary="x-import"/);
  });

  it('keeps the box for a name without a dot, and for content that takes its name from around the import', () => {
    assert.match(draw('<x-import component-from-global-scope="Kit.Row"><x-import component-from-global-scope="Plain">A</x-import></x-import>'), /<div id="row"><div style="[^"]*" data-dc-boundary="x-import"/);
    assert.match(draw(nest('<x-import component-from-global-scope="Kit.Button"><div><img src="a.png"></div></x-import>')), /<div id="row"><div style="[^"]*" data-dc-boundary="x-import"/);
  });

  it('chains components that only draw their child', () => {
    const html = draw(nest('<x-import component-from-global-scope="Kit.Tip"><x-import component-from-global-scope="Kit.Button">Hi</x-import></x-import>'));
    assert.match(html, /<div id="row"><button class="kit-btn">Hi<\/button><\/div>/);
  });

  it('draws the box when the component around hands its only child a ref, unless the child takes refs itself', () => {
    const plain = draw('<x-import component-from-global-scope="Kit.Root"><x-import component-from-global-scope="Kit.Trigger"><x-import component-from-global-scope="Kit.Button">Open</x-import></x-import></x-import>');
    assert.match(plain, /<section id="root"><div style="display:contents" data-dc-boundary="x-import" data-dc-tpl="2"><button class="kit-btn">Open<\/button><\/div><\/section>/);
    const forwarded = draw('<x-import component-from-global-scope="Kit.Root"><x-import component-from-global-scope="Kit.Trigger"><x-import component-from-global-scope="Kit.Forwarded">Open</x-import></x-import></x-import>');
    assert.match(forwarded, /<section id="root"><button class="fwd">Open<\/button><\/section>/);
  });

  it('allows only a size and position: relative on the element', () => {
    assert.equal(mountBox({ display: 'contents' }), null);
    assert.deepEqual(mountBox({ width: '120px', height: 40 }), { width: '120px', height: 40 });
    assert.deepEqual(mountBox({ position: 'relative' }), { position: 'relative' });
    assert.equal(mountBox({ position: 'absolute' }), undefined);
    assert.equal(mountBox({ width: '120px', left: '4px' }), undefined);
    assert.equal(mountBox({ width: '120px !important' }), undefined);
    assert.equal(mountBox({ zIndex: 2 }), undefined);
  });

  it('reads the ids an element stands for', () => {
    const element = (attrs: Record<string, string>) => ({ getAttribute: (name: string) => attrs[name] ?? null }) as unknown as Element;
    assert.deepEqual(idsOf(element({ 'data-dc-tpl': '9', 'data-dc-mount': '7 9' })), [7, 9]);
    assert.deepEqual(idsOf(element({ 'data-dc-tpl': '4' })), [4]);
    assert.deepEqual(viaOf(element({ 'data-dc-via': '2 5' })), [2, 5]);
    assert.deepEqual(idsOf(element({})), []);
  });
});
