#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = join(import.meta.dirname, 'park');
const save = (key, data) => {
  const file = join(root, 'db', key + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data) + '\n');
};
const js = (name, text) => save('modules/' + name + '.js', { kind: 'js', text });
const layout = {
  v: 1, stage: 'final', prompt: '2', lang: 'en', width: 1200, height: 680, fps: 24,
  background: '#F9E2BD', palettes: [['#F9E2BD', '#B83227', '#213F44', '#EF8C38']],
  scenes: [
    { id: 'ball', name: 'One more throw', dur: 6, desc: 'A ball travels from a hand to a dog in midair.',
      controls: [{ id: 'tail', label: 'Wag', min: 0, max: 1, step: 0.05, value: 0.6 }] },
    { id: 'pond', name: 'At the pond', dur: 5, desc: 'A kingfisher crosses the water above two fish.', enter: 'wipe' },
    { id: 'walk', name: 'The long way', dur: 4, desc: 'Two friends walk past the rail.' },
    { id: 'print', name: 'Home again', dur: 4, desc: 'A farewell on a printed poster.' },
  ],
};
save('film/meta', { v: 1, title: 'The long way home' });
save('film/script', { code: 'window.CUT = kit.scenes();' });
save('modules/scenes.json', { kind: 'json', text: JSON.stringify(layout, null, 2) });
save('modules/base.css', { kind: 'css', text: `#stage {
  --ground:#F9E2BD; --main:#B83227; --accent:#EF8C38; --second:#213F44;
  --third:#8BAE96; --paper:#FFEFCD; --display: Georgia, serif; --heavy:700;
}
.park { position:absolute; inset:0; width:100%; height:100% }` });

js('shared-1-park', `window.W ||= {};
W.beat = .5;
W.jo = kit.person({
  body:{ years:28, height:1.71, fem:.78 }, hair:{ color:'#392735', curl:.44, length:19, tie:{at:.23} }, skin:'#a85c40',
  wear:[{name:'jacket',color:'#c84c32',sleeve:.97,collar:true,to:4.4},{name:'slacks',color:'#2B4653',legs:1,to:9.6},{is:'shoes',color:'#442a35'}]
});
W.mo = kit.person({
  body:{ years:32, height:1.75 }, hair:{ color:'#392735', beard:.6, length:3 }, skin:'#d49361',
  wear:[{name:'top',color:'#416d56',sleeve:.52},{name:'slacks',color:'#425268',legs:1,to:9.6},{is:'shoes',color:'#352b3b'}]
});
W.surface = k => {
  const layer=document.createElement('canvas');
  layer.width=1200; layer.height=680; layer.className='park'; k.stage.append(layer);
  return layer.getContext('2d');
};
W.ball = (c,x,y,r,color) => {
  c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=color;c.fill();
};
W.ridge = (c, y, color, t) => {
  c.beginPath();c.moveTo(-5,680);
  for(let i=0;i<=80;i++)c.lineTo(i*15,y+27*Math.sin(i*.105+t)+18*Math.cos(i*.157+1.9*t));
  c.lineTo(1205,680); c.fillStyle=color;c.fill();
};
W.outdoors = (c,t) => {
  const sky=c.createLinearGradient(0,0,0,447);
  sky.addColorStop(0,'#f5bd85');sky.addColorStop(1,'#ffe9bb');
  c.fillStyle=sky;c.fillRect(0,0,1200,680);
  W.ball(c,877,148,82,'#fff0c3');
  W.ridge(c,291,'#dd9570',.116*t);
  W.ridge(c,342,'#ad8461',1+.041*t);
  W.ridge(c,379,'#769676',3);
  for(let j=0;j<43;j++){
    const x=j*31, y=384+14*Math.cos(j*5.7);
    const h=51+37*Math.sin(j*2.93);
    c.beginPath();c.moveTo(x-37,y);c.lineTo(x,y-h);c.lineTo(x+33,y);
    c.fillStyle=j%2?'#49846d':'#43735a';c.fill();
  }
  c.fillStyle='#326957';c.fillRect(0,371,1200,68);
};
W.note = (c,main,small,dark='#2b4340') => {
  c.fillStyle=dark;c.font='600 17px system-ui';c.fillText(small,64,45);
  c.font='italic bold 62px Georgia';c.fillText(main,60,111);
};`);

js('scene-ball', `kit.scene('ball',{
  init(k){
    this.c=W.surface(k);
    this.thrower=W.jo.act([
      {t:0,x:242,y:557,tall:371.07,facing:66,pose:{handNear:[323,326]}},
      {t:.78,pose:{handNear:[169,245]}}, {t:1.16,pose:{handNear:[370,206]}},
      {t:1.77,pose:{handNear:[340,321]}},{t:2.45,rest:true},{t:4.32,x:360},{t:5.1,do:'wave'}
    ]);
    this.dog=k.animal({animal:'beagle',paint:'tricolor',build:{height:.485,ears:1.15}});
    this.keys=[
      {t:0,x:515,y:557,meter:217,facing:-82,do:'sit',look:'up'},
      {t:.83,do:'stand',face:{ears:-.57}},{t:1.28,facing:81,look:'ahead'},
      {t:2.32,x:753,move:'trot'},{t:3.24,x:944,move:'jump',height:125},
      {t:4,do:'bow'},{t:5,do:'sit',look:'back'},{t:6,face:{tilt:16}}
    ];
    this.pup=this.dog.act(this.keys);
    this.release=this.thrower.at(1.16).p.handR;
    this.catch=this.pup.at(2.78).p.mouth;
  },
  render(t,k){
    const c=this.c;
    W.outdoors(c,t);
    c.fillStyle='#ccac6a';c.fillRect(0,411,1200,269);
    W.ridge(c,493,'#f1ca89',3.1);
    W.ridge(c,637,'#799151',-.48);
    for(let i=0;i<13;i++){
      c.fillStyle='#765443';c.fillRect(i*105-28,360,15,106);
      c.fillStyle='#a76c4a';c.fillRect(i*105-28,359,15,6);
    }
    for(const y of [383,422]){c.fillStyle='#916046';c.fillRect(0,y,1200,13)}
    W.note(c,'One more throw','01    /    WEST MEADOW');
    const hand=this.thrower.draw(c,t).p.handR;
    const wag=k.control('tail',.6);
    if(this.wag!==wag){
      this.wag=wag;this.pup=this.dog.act(this.keys.map(key=>({...key,wag})));
    }
    const jaw=this.pup.draw(c,t,{style:'soft'}).p.mouth;
    const a=this.release,b=this.catch,u=Math.max(0,Math.min(1,(t-1.16)/1.62));
    const [x,y]=t<1.16?hand:t>=2.78?jaw:[a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u-484*u*(1-u)];
    W.ball(c,x,y,17,'#b52c34');W.ball(c,x-5,y-6,4.6,'#f69676');
  }
});`);

js('scene-pond', `kit.scene('pond',{
  init(k){
    this.c=W.surface(k);
    this.bird=k.animal('kingfisher').act([
      {t:0,x:-130,y:252,meter:530,facing:77,do:'fly'},
      {t:2,x:549,y:279,move:'fly'},{t:3.8,x:844,y:182,move:'glide',do:'glide'},{t:5,x:1370,y:91,move:'fly',do:'fly'}
    ]);
    this.fish=['koi','goldfish'].map((animal,i)=>k.animal(animal).act([
      {t:0,x:1200-i*722,y:486+i*98,meter:530,facing:-74+i*152},
      {t:5,x:i?1180:20,y:540+i*51,move:'swim'}
    ]));
  },
  render(t){
    const c=this.c; W.outdoors(c,t);
    c.fillStyle='#316967';c.fillRect(0,379,1200,301);
    for(let i=0;i<112;i++){
      c.fillStyle=i%3?'#4b8177':'#62947e';
      c.fillRect((i*157+24*Math.sin(i*.15+t))%1200,384+i*67%283,9+i*17%80,2+i%4);
    }
    W.note(c,'A flash of blue','02    /    MILL POND');
    this.bird.draw(c,t);
    for(const fish of this.fish)fish.draw(c,t,{shadow:false});
  }
});`);
js('scene-walk', `kit.scene('walk',{
  init(k){
    this.walk=k.motifs.section('free',{join:'swipe',line:'The long way home',
      carry:'<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="43" fill="#faab4d"/></svg>',
      path:[[1,.61,.94],[4,.73,.94],[6,.84,.94]],people:[W.jo,W.mo].map((actor,i)=>actor.act([
      {t:0,x:190+i*310,y:903,tall:720,facing:65},{t:3.42,x:553+i*310},{t:4,facing:41}
    ]))});
  },
  render(t){this.walk.render(t)}
});`);
js('scene-print', `kit.scene('print',{
  init(k){
    this.c=W.surface(k);this.print=FX.poster(k);
    this.open=k.motifs.join('shutter');
    this.guest=W.jo.act([{t:0,x:820,y:589,tall:494,facing:-30},{t:1,do:'wave'},{t:2.8},{t:4,facing:11}]);
  },
  render(t){
    const c=this.c; c.fillStyle='#263f40';c.fillRect(0,0,1200,680);
    W.ball(c,834,322,295,'#f9c27c');
    W.note(c,'See you soon','03    /    THE GATE','#fde5bb');
    const {p}=this.print.figure(c,this.guest,t,{colors:{jacket:'a'}});
    W.ball(c,p.handL[0],p.handL[1],8,'#feefcc');
    this.open.render(t);
  }
});`);
const cli = resolve(import.meta.dirname, '../../artifact-types/motion/scripts/cli.mjs');
process.exitCode = spawnSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' }).status ?? 1;
