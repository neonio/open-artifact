// shared.js: the film's plan (times count from each scene's start); the player has the runner
window.W ||= {};
W.plan = { v: 1,
  palette: ['ground', 'main', 'second', 'accent', 'grass', 'cloth', 'cloud', 'flame'],
  scenes: [
    { id: 'field', set: 'valley', note: 'The balloon leaves the field and the camera tilts up after it',
      cam: { y: [[0, 30, 'inOutQuad'], [6, -70]], zoom: [[0, 1.02, 'inOutQuad'], [6, 1.1]] },
      things: [
        { id: 'mill', label: 'Windmill', kind: 'figure', on: 'field', at: [1460, 640, 170, 250], color: 'second', depth: 0.9 },
        { id: 'balloon', label: 'Balloon', kind: 'figure', at: [760, 640, 300, 450], y: [[0, 700, 'inOutCubic'], [6, 430]],
          turn: [[0, 0, 'inOutSine'], [3, 3, 'inOutSine'], [6, -2]], color: 'cloth', depth: 0.15 } ] },
    { id: 'clouds', set: 'sky', note: 'Drifting over a sea of cloud', cam: { x: [[0, -50, 'inOutSine'], [5, 40]] },
      things: [
        { id: 'balloon', label: 'Balloon', kind: 'figure', at: [1160, 470, 340, 510], x: [[0, 1080, 'inOutSine'], [5, 1240]],
          y: [[0, 480, 'inOutSine'], [2.5, 455, 'inOutSine'], [5, 475]], color: 'cloth', depth: 0.3 } ] } ] };
