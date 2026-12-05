// Background artwork for each theme (inline SVG strings).
function svg(inner,defs){return '<svg viewBox="0 0 400 800" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">'+(defs?'<defs>'+defs+'</defs>':'')+inner+'</svg>'}
function bubbles(){var o='',p=[[40,640,26],[350,560,18],[70,300,12],[330,200,22],[200,720,10],[370,740,30]];p.forEach(function(b){o+='<circle cx="'+b[0]+'" cy="'+b[1]+'" r="'+b[2]+'" fill="#fff" fill-opacity=".22" stroke="#fff" stroke-opacity=".85"/><circle cx="'+(b[0]-b[2]*.3)+'" cy="'+(b[1]-b[2]*.35)+'" r="'+(b[2]*.25)+'" fill="#fff" opacity=".9"/>'});return o}
var art={
 aqua:function(){var s='';[[20,90],[160,230],[290,360]].forEach(function(r){s+='<polygon points="'+r[0]+',0 '+r[1]+',0 '+(r[1]+80)+',800 '+(r[0]-50)+',800" fill="#fff" opacity=".14"/>'});
  [30,70,340,380].forEach(function(x){s+='<path d="M'+x+' 800C'+(x+26)+' 720 '+(x-26)+' 650 '+x+' 580" stroke="#2fcf92" stroke-width="9" stroke-linecap="round" fill="none" opacity=".5"/>'});
  s+='<g transform="translate(250 120)"><path d="M0 0C20-20 52-20 72 0C52 20 20 20 0 0ZM70 0L96-16V16Z" fill="#ffa34d" stroke="#fff" stroke-opacity=".8"/><circle cx="16" cy="-4" r="3" fill="#fff"/></g><g transform="translate(40 480) scale(.7)"><path d="M0 0C20-20 52-20 72 0C52 20 20 20 0 0ZM70 0L96-16V16Z" fill="#ffa34d" stroke="#fff" stroke-opacity=".8"/><circle cx="16" cy="-4" r="3" fill="#fff"/></g>';
  return svg(s+bubbles())},
 glacier:function(){var s='',i,hs=[34,58,40,70,36,52,44,62];for(i=0;i<14;i++){s+='<polygon points="'+(i*30)+',0 '+(i*30+16)+',0 '+(i*30+8)+','+hs[i%8]+'" fill="#fff" fill-opacity=".6" stroke="#cfe6ff"/>'}
  var fl='<g id="fl" stroke="#fff" stroke-width="2.5" stroke-linecap="round" fill="none"><path d="M0-30V30M-26-15L26 15M-26 15L26-15M0-30l-6 6M0-30l6 6M0 30l-6-6M0 30l6-6"/></g>';
  [[60,520,1.3],[340,180,1],[220,700,.8],[90,150,.7]].forEach(function(f){s+='<use href="#fl" transform="translate('+f[0]+' '+f[1]+') scale('+f[2]+')" opacity=".7"/>'});
  [[300,90],[50,330],[350,420],[180,610]].forEach(function(p){s+='<path d="M0-12L3-3L12 0L3 3L0 12L-3 3L-12 0L-3-3Z" transform="translate('+p[0]+' '+p[1]+')" fill="#fff"/>'});
  s+='<polygon points="0,800 140,800 0,680" fill="#fff" fill-opacity=".35"/><polygon points="400,800 270,800 400,640" fill="#fff" fill-opacity=".35"/>';
  return svg(s+bubbles(),fl)},
 eco:function(){var s='<circle cx="320" cy="90" r="90" fill="#fff6b0" opacity=".4"/><circle cx="320" cy="90" r="40" fill="#ffe36b"/>';
  [[90,120,1],[230,230,.7]].forEach(function(c){s+='<g transform="translate('+c[0]+' '+c[1]+') scale('+c[2]+')" fill="#fff" opacity=".85"><ellipse rx="50" ry="18"/><ellipse cx="-20" cy="-14" rx="26" ry="20"/><ellipse cx="18" cy="-18" rx="30" ry="22"/></g>'});
  s+='<path d="M0 680Q120 620 240 690T400 660V800H0Z" fill="#8fdc5a" opacity=".8"/><path d="M0 730Q140 680 280 740T400 720V800H0Z" fill="#4fb52f" opacity=".9"/>';
  [[10,560,-30,1],[390,440,200,.9],[200,770,-10,.6]].forEach(function(l){s+='<g transform="translate('+l[0]+' '+l[1]+') rotate('+l[2]+') scale('+l[3]+')"><path d="M0 0C20-30 60-30 80 0C60 30 20 30 0 0Z" fill="#5bc23a" fill-opacity=".8" stroke="#fff" stroke-opacity=".6"/><path d="M0 0H80" stroke="#fff" stroke-opacity=".6"/></g>'});
  return svg(s+bubbles())},
 dorfic:function(){var d='<radialGradient id="dos"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="#fff2c0" stop-opacity=".4"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><radialGradient id="dof" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff3b0"/><stop offset=".5" stop-color="#ffab1f"/><stop offset="1" stop-color="#e86a00"/></radialGradient>';
  var s='<circle cx="310" cy="170" r="200" fill="url(#dos)"/>';[[50,.8,6],[95,.65,3],[140,.55,8],[190,.45,3],[245,.35,5]].forEach(function(r){s+='<circle cx="310" cy="170" r="'+r[0]+'" fill="none" stroke="#fff" stroke-opacity="'+r[1]+'" stroke-width="'+r[2]+'"/>'});
  for(var i=0;i<5;i++)s+='<rect x="0" y="'+(560+i*11)+'" width="400" height="'+(2+(i%2)*2)+'" fill="#fff" fill-opacity="'+(.55-i*.07).toFixed(2)+'"/>';
  [[40,330],[70,308],[70,352],[100,330]].forEach(function(c){s+='<circle cx="'+c[0]+'" cy="'+c[1]+'" r="14" fill="none" stroke="#fff" stroke-width="5" opacity=".9"/>'});
  s+='<path d="M0 470C120 380 260 560 400 440" stroke="#fff3d0" stroke-width="4" fill="none" opacity=".75"/>';
  s+='<circle cx="330" cy="700" r="34" fill="url(#dof)" stroke="#fff" stroke-opacity=".8"/><path d="M330 668C338 646 364 644 368 654C360 668 342 670 330 668Z" fill="#6cc83a" stroke="#fff" stroke-opacity=".7"/>';
  s+='<g transform="translate(60 690) scale(.9)"><path d="M0 0C20-22 52-22 72 0C52 22 20 22 0 0ZM70 0L100-18V18Z" fill="#ff9a1f" stroke="#fff" stroke-opacity=".85"/><circle cx="16" cy="-4" r="3" fill="#4a1c00"/></g>';
  return svg(s+bubbles(),d)},
 galaxy:function(){var seed=7;function r(){seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff}
  var d='<radialGradient id="gam"><stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#cfe0ff"/><stop offset="1" stop-color="#8fa8ff"/></radialGradient><radialGradient id="gn1"><stop offset="0" stop-color="#ff7ad9" stop-opacity=".5"/><stop offset="1" stop-color="#ff7ad9" stop-opacity="0"/></radialGradient><radialGradient id="gn2"><stop offset="0" stop-color="#4fd8ff" stop-opacity=".45"/><stop offset="1" stop-color="#4fd8ff" stop-opacity="0"/></radialGradient><linearGradient id="gw" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#8fe8ff"/><stop offset="1" stop-color="#c58bff"/></linearGradient><linearGradient id="gws" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5ab8ff" stop-opacity=".55"/><stop offset="1" stop-color="#1a2a9c" stop-opacity=".7"/></linearGradient>';
  var s='<ellipse cx="80" cy="560" rx="200" ry="170" fill="url(#gn1)"/><ellipse cx="320" cy="140" rx="190" ry="150" fill="url(#gn2)"/>',i;
  for(i=0;i<110;i++)s+='<circle cx="'+(r()*400).toFixed(0)+'" cy="'+(r()*640).toFixed(0)+'" r="'+(.6+r()*1.6).toFixed(1)+'" fill="#fff" opacity="'+(.35+r()*.65).toFixed(2)+'"/>';
  [[30,300],[370,60],[200,30],[360,430]].forEach(function(p){s+='<path d="M0-14L3-3L14 0L3 3L0 14L-3 3L-14 0L-3-3Z" transform="translate('+p[0]+' '+p[1]+')" fill="#fff"/>'});
  s+='<circle cx="80" cy="110" r="70" fill="#bcd4ff" opacity=".28"/><circle cx="80" cy="110" r="44" fill="url(#gam)"/>';
  s+='<g transform="translate(55 130) rotate(-18) scale(.7)" fill="#dff0ff" stroke="#fff"><path d="M0 0C18-26 56-30 84-8C66-12 54-4 46 6C36 18 16 18 0 0Z"/><path d="M62-14L74-30L72-10Z"/></g>';
  s+='<g transform="translate(330 250) scale(.8)"><g fill="url(#gw)" fill-opacity=".85" stroke="#fff" stroke-width="1.5"><path d="M0 0C14-46 64-62 78-28C84-2 40 8 0 0Z"/><path d="M0 2C30 6 58 30 40 58C22 62 6 34 0 2Z"/><g transform="scale(-1 1)"><path d="M0 0C14-46 64-62 78-28C84-2 40 8 0 0Z"/><path d="M0 2C30 6 58 30 40 58C22 62 6 34 0 2Z"/></g></g></g>';
  s+='<ellipse cx="320" cy="590" rx="60" ry="13" fill="none" stroke="#c6d4ff" stroke-opacity=".6" stroke-width="3" transform="rotate(-18 320 590)"/><circle cx="320" cy="590" r="32" fill="#3a6ff0" stroke="#fff" stroke-opacity=".5"/>';
  s+='<rect x="0" y="690" width="400" height="110" fill="url(#gws)"/><path d="M0 692Q50 680 100 692T200 692T300 692T400 692" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="3"/>';
  return svg(s,d)}
};

art.obsidian=function(){
  var d='<radialGradient id="ob1" cx=".5" cy="0" r="1"><stop offset="0" stop-color="#2a2d30"/><stop offset=".55" stop-color="#0a0b0c"/><stop offset="1" stop-color="#020304"/></radialGradient>'
   +'<linearGradient id="orayg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".6" stop-color="#fff" stop-opacity=".07"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
   +'<linearGradient id="orb" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#2a6fd0" stop-opacity="0"/><stop offset=".45" stop-color="#3aa8ff"/><stop offset=".75" stop-color="#bfe6ff"/><stop offset="1" stop-color="#6fe0ff" stop-opacity=".2"/></linearGradient>'
   +'<linearGradient id="org" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#1c8a50" stop-opacity="0"/><stop offset=".5" stop-color="#46e07e"/><stop offset=".85" stop-color="#d8ffe0"/><stop offset="1" stop-color="#46e07e" stop-opacity=".2"/></linearGradient>'
   +'<filter id="ob6" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="6"/></filter><filter id="ob18" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="22"/></filter><filter id="ob2"><feGaussianBlur stdDeviation="1.6"/></filter>';
  var s='<rect width="1600" height="900" fill="url(#ob1)"/>';
  s+='<g filter="url(#ob18)" fill="url(#orayg)"><polygon points="560,0 760,0 640,900 200,900"/><polygon points="760,0 900,0 1100,900 760,900"/><polygon points="900,0 960,0 1500,900 1240,900" opacity=".6"/></g>';
  var wide='M-150 940C420 920 980 740 1380 360C1480 270 1550 140 1600 40';
  var mid='M-100 960C520 960 1060 800 1450 480C1530 410 1580 330 1650 220';
  var gr='M300 960C760 900 1180 760 1500 560C1560 520 1600 480 1650 430';
  var gr2='M640 960C980 900 1250 780 1480 700C1550 675 1600 650 1650 620';
  var up='M1100 960C1200 700 1330 400 1500 -40';
  s+='<path d="'+wide+'" fill="none" stroke="url(#orb)" stroke-width="46" opacity=".28" filter="url(#ob18)"/>';
  s+='<path d="'+wide+'" fill="none" stroke="url(#orb)" stroke-width="14" opacity=".55" filter="url(#ob6)"/>';
  s+='<path d="'+wide+'" fill="none" stroke="url(#orb)" stroke-width="3" opacity=".95" filter="url(#ob2)"/>';
  s+='<path d="'+mid+'" fill="none" stroke="url(#orb)" stroke-width="9" opacity=".4" filter="url(#ob6)"/>';
  s+='<path d="'+mid+'" fill="none" stroke="#dff3ff" stroke-width="1.6" opacity=".75"/>';
  s+='<path d="'+gr+'" fill="none" stroke="url(#org)" stroke-width="12" opacity=".45" filter="url(#ob6)"/>';
  s+='<path d="'+gr+'" fill="none" stroke="url(#org)" stroke-width="2.4" opacity=".9"/>';
  s+='<path d="'+gr2+'" fill="none" stroke="url(#org)" stroke-width="2" opacity=".6"/>';
  s+='<path d="'+up+'" fill="none" stroke="url(#org)" stroke-width="22" opacity=".4" filter="url(#ob6)"/>';
  s+='<path d="'+up+'" fill="none" stroke="url(#org)" stroke-width="3" opacity=".95"/>';
  return '<svg viewBox="0 0 1600 900" preserveAspectRatio="xMaxYMax slice" xmlns="http://www.w3.org/2000/svg"><defs>'+d+'</defs>'+s+'</svg>';
};
art.blossom=function(){
  var d='<radialGradient id="pb" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".95"/><stop offset=".5" stop-color="#ffd0ea" stop-opacity=".35"/><stop offset="1" stop-color="#ff8fc8" stop-opacity=".45"/></radialGradient>'
   +'<linearGradient id="pw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#ff9fd2" stop-opacity=".5"/></linearGradient>'
   +'<g id="pf"><g fill="#fff" fill-opacity=".92" stroke="#ff7ab8" stroke-width="1.5"><ellipse cy="-16" rx="9" ry="15"/><ellipse cy="-16" rx="9" ry="15" transform="rotate(72)"/><ellipse cy="-16" rx="9" ry="15" transform="rotate(144)"/><ellipse cy="-16" rx="9" ry="15" transform="rotate(216)"/><ellipse cy="-16" rx="9" ry="15" transform="rotate(288)"/></g><circle r="6" fill="#ffd34a" stroke="#fff"/></g>'
   +'<g id="pbf"><path d="M0 0C-6-30-44-34-46-10C-47 8-18 12 0 0ZM0 0C6-30 44-34 46-10C47 8 18 12 0 0ZM0 2C-14 8-34 28-20 40C-8 46-2 24 0 2ZM0 2C14 8 34 28 20 40C8 46 2 24 0 2Z" fill="#5ab8ff" fill-opacity=".85" stroke="#fff" stroke-width="1.5"/></g>'
   +'<path id="ph" d="M0 10C-26-8-14-28 0-14C14-28 26-8 0 10Z" fill="#fff" fill-opacity=".8" stroke="#ff5fa8" stroke-width="1.5"/>';
  var s='';
  [[240,90,.5,-20],[60,310,.45,15],[340,450,.55,-10]].forEach(function(b){s+='<use href="#pbf" transform="translate('+b[0]+' '+b[1]+') scale('+b[2]+') rotate('+b[3]+')"/>'});
  [[150,90,30],[40,230,20],[360,370,34],[200,520,16],[70,650,28],[300,760,22],[250,300,12]].forEach(function(b){
    s+='<circle cx="'+b[0]+'" cy="'+b[1]+'" r="'+b[2]+'" fill="url(#pb)" stroke="#fff" stroke-opacity=".9"/><ellipse cx="'+(b[0]-b[2]*.32)+'" cy="'+(b[1]-b[2]*.4)+'" rx="'+(b[2]*.26)+'" ry="'+(b[2]*.15)+'" fill="#fff" opacity=".95"/>';
  });
  [[300,40],[30,420],[220,600],[370,200]].forEach(function(p){s+='<path d="M0-12L3-3L12 0L3 3L0 12L-3 3L-12 0L-3-3Z" transform="translate('+p[0]+' '+p[1]+')" fill="#fff"/>'});
  s+='<path d="M0 720Q90 670 200 710T400 690V800H0Z" fill="url(#pw)"/><path d="M0 765Q120 730 240 765T400 750V800H0Z" fill="#fff" fill-opacity=".55"/>';
  return svg(s,d);
};

var themes=['aqua','glacier','eco','dorfic','galaxy','obsidian','blossom'];window.PlinkArt=art;window.PlinkThemes=themes;
