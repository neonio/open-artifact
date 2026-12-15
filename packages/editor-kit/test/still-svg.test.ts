import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STILL_CSS, stillSvgText, stillSvgDataUrl, stillSvgFileUrl, svgDataUrl, BLANK_SVG } from '../src/still-svg.ts';

const svg = (inner: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inner}</svg>`;
const style = `<style xmlns="http://www.w3.org/2000/svg">${STILL_CSS}</style>`;
const still = (inner: string): string => svg(`${style}${inner}`);

describe('still SVG pictures', () => {
  it('does not append a style outside a self-closing SVG', () => {
    const icon = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>';
    assert.equal(stillSvgText(icon), icon);
  });

  it('finishes CSS animations at once', () => {
    assert.equal(stillSvgText(svg('<rect/>')), still('<rect/>'));
  });

  it('holds an animation that keeps its end at that end', () => {
    const out = stillSvgText(svg('<circle r="4" opacity="0"><animate attributeName="opacity" from="0" to="1" dur="1s" fill="freeze"/></circle>'));
    assert.equal(out, still('<circle r="4" opacity="0"><animate attributeName="opacity" values="1" begin="0s" dur="0.001s" fill="freeze"/></circle>'));
  });

  it('drops an animation that never ends, so the picture shows as drawn', () => {
    const out = stillSvgText(svg('<g><animateTransform attributeName="transform" type="rotate" values="0 5 5;360 5 5" dur="1s" repeatCount="indefinite"/></g>'));
    assert.equal(out, still('<g></g>'));
  });

  it('drops an animation that ends and lets go', () => {
    assert.equal(stillSvgText(svg('<rect><animate attributeName="x" from="0" to="5" dur="2s"></animate></rect>')), still('<rect></rect>'));
  });

  it('keeps running a never-ending animation that its element would be hidden without', () => {
    const fading = '<circle r="4" opacity="0"><animate attributeName="opacity" values="0;1;0" dur="1s" repeatCount="indefinite"/></circle>';
    assert.equal(stillSvgText(svg(fading)), still(fading));
    const growing = '<circle><animate attributeName="r" values="0;4" dur="1s" repeatCount="indefinite"/></circle>';
    assert.equal(stillSvgText(svg(growing)), still(growing));
    const named = '<rect id="dot" width="2" height="2" style="visibility: hidden"/><animate href="#dot" attributeName="visibility" values="visible;hidden" dur="1s" repeatCount="indefinite"/>';
    assert.equal(stillSvgText(svg(named)), still(named));
    const scaled = '<rect width="2" height="2" transform="scale(0)"><animateTransform attributeName="transform" type="scale" values="0;1" dur="1s" repeatCount="indefinite"/></rect>';
    assert.equal(stillSvgText(svg(scaled)), still(scaled));
  });

  it('respects inline priority when judging whether a fade is needed for visibility', () => {
    const fade = '<animate attributeName="opacity" values="0;1" dur="1s" repeatCount="indefinite"/>';
    const shape = `<circle r="4" style="opacity: 0 ! IMPORTANT; opacity: 1">${fade}</circle>`;
    assert.equal(stillSvgText(svg(shape)), still(shape));
    const shown = shape.replace('opacity: 1', 'opacity: 1!important');
    assert.equal(stillSvgText(svg(shown)), still(shown.replace(fade, '')));
  });

  it('keeps the other never-ending motion of an element that keeps running, but not after a fade', () => {
    const grows = '<animate attributeName="r" values="0;4" dur="1s" repeatCount="indefinite"/>';
    const slides = '<animate attributeName="cx" values="0;9" dur="2s" repeatCount="indefinite"/>';
    assert.equal(stillSvgText(svg(`<circle>${grows}${slides}</circle>`)), still(`<circle>${grows}${slides}</circle>`));
    const fades = '<animate attributeName="opacity" values="0;1" dur="1s" repeatCount="indefinite"/>';
    assert.equal(stillSvgText(svg(`<circle r="4" opacity="0">${fades}${slides}</circle>`)), still(`<circle r="4" opacity="0">${fades}</circle>`));
  });

  it('holds a motion along a path at its end', () => {
    const out = stillSvgText(svg('<circle><animateMotion dur="1s" fill="freeze" keyPoints="0;0.5" keyTimes="0;1"><mpath href="#p"/></animateMotion></circle>'));
    assert.equal(out, still('<circle><animateMotion keyPoints="0.5;0.5" keyTimes="0;1" calcMode="linear" begin="0s" dur="0.001s" fill="freeze"><mpath href="#p"/></animateMotion></circle>'));
    assert.equal(stillSvgText(svg('<circle><animateMotion path="M0 0L9 9" dur="1s" repeatCount="indefinite"/></circle>')), still('<circle></circle>'));
  });

  it('keeps a set that holds its value', () => {
    assert.equal(stillSvgText(svg('<g><set attributeName="visibility" to="visible" begin="1s"/></g>')), still('<g><set attributeName="visibility" to="visible" begin="0s" fill="freeze"/></g>'));
    assert.equal(stillSvgText(svg('<g><set attributeName="visibility" to="hidden" begin="1s" dur="1s"/></g>')), still('<g></g>'));
  });

  it('drops an animation that waits for a click or a hover, which never comes to a picture', () => {
    assert.equal(stillSvgText(svg('<rect><set attributeName="fill" to="red" begin="mouseover"/></rect>')), still('<rect></rect>'));
    assert.equal(stillSvgText(svg('<rect><animate attributeName="x" to="5" dur="1s" begin="indefinite" fill="freeze"/></rect>')), still('<rect></rect>'));
    assert.equal(stillSvgText(svg('<rect opacity="0"><animate attributeName="opacity" values="0;1" dur="1s" begin="go.click" repeatCount="indefinite"/></rect>')), still('<rect opacity="0"></rect>'));
    // At a time, or after another animation, it does start.
    assert.match(stillSvgText(svg('<rect><set attributeName="fill" to="red" begin="1.5s"/></rect>')), /<set attributeName="fill" to="red" begin="0s" fill="freeze"\/>/);
    assert.match(stillSvgText(svg('<rect><animate attributeName="x" to="5" dur="1s" begin="intro.end + 0.5s" fill="freeze"/></rect>')), /values="5"/);
  });

  it('reads past comments and namespaced or quoted markup', () => {
    const out = stillSvgText('<?xml version="1.0"?><!-- <animate> --><svg:svg xmlns:svg="http://www.w3.org/2000/svg" data-note="a > b"><svg:rect><svg:animate attributeName="x" values="0;1" dur="1s" repeatCount="indefinite"/></svg:rect></svg:svg>');
    assert.equal(out, `<?xml version="1.0"?><!-- <animate> --><svg:svg xmlns:svg="http://www.w3.org/2000/svg" data-note="a > b">${style}<svg:rect></svg:rect></svg:svg>`);
  });

  it('holds a visible poster, preserves fragments, handles UTF-8 and keeps static data URLs intact', () => {
    const body = svg('<text>\u96ea</text><circle r="5" opacity="0"><animate attributeName="opacity" values="0;.8;0" dur="2s" repeatCount="indefinite"/></circle>');
    for (const url of [svgDataUrl(body), 'data:image/svg+xml;base64,' + Buffer.from(body).toString('base64')]) {
      const still = stillSvgDataUrl(url + '#mark', { poster: true });
      assert.ok(still.endsWith('#mark'));
      const markup = decodeURIComponent(still.slice(still.indexOf(',') + 1));
      assert.match(markup, /<text>\u96ea<\/text>/);
      assert.match(markup, /values="\.8"/);
      assert.doesNotMatch(markup, /0;\.8;0/);
    }
    const staticURL = svgDataUrl(svg('<rect width="12" height="6"/>'));
    assert.equal(stillSvgDataUrl(staticURL), staticURL);
    assert.equal(stillSvgText('<svg/>'), '<svg/>');
  });

  it('keeps inline priority when choosing a visible poster for a file or an inline picture', () => {
    const fade = '<animate attributeName="opacity" values="0;.7;0" dur="2s" repeatCount="indefinite"/>';
    const picture = svg(`<circle r="5" style="opacity:0 !important;opacity:1">${fade}</circle>`);
    const poster = stillSvgFileUrl(picture, '#label', { poster: true });
    assert.ok(poster && poster.endsWith('#label'));
    assert.equal(poster, stillSvgDataUrl(svgDataUrl(picture) + '#label', { poster: true }));
    assert.match(decodeURIComponent(poster), /values="\.7"/);
    assert.ok(stillSvgText(picture).includes(fade));
    assert.equal(stillSvgFileUrl(svg('<circle r="5"/>'), '', { poster: true }), null);
  });

  it('handles broken encoding without damaging unrelated URLs', () => {
    for (const bad of ['data:image/svg+xml,%F2', 'data:image/svg+xml;base64,*', 'data:image/svg+xml,missing']) {
      assert.equal(stillSvgDataUrl(bad), bad);
      assert.equal(stillSvgDataUrl(bad, { onError: 'blank' }), BLANK_SVG);
    }
    assert.equal(stillSvgDataUrl('data:image/png,abc', { onError: 'blank' }), 'data:image/png,abc');
  });

  it('leaves text that is not an SVG alone', () => {
    assert.equal(stillSvgText('not a picture'), 'not a picture');
  });
});
