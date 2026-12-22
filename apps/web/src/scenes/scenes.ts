/*
 * Order-journey artwork (original). Static SVG strings, recoloured via --sc-* CSS variables.
 * Twiggy order-journey scenes. Original artwork, drawn in SVG and animated with CSS.
 * Colours come from CSS custom properties (--sc-*), so each design theme recolours them.
 * Shapes with class "ol" get an outline in themes that use outlines.
 */
export const scenes = (() => {
  const svg = (name: string, label: string, body: string) =>
    `<svg class="sc sc-${name}" viewBox="0 0 400 260" role="img" aria-label="${label}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;

  const bg = `<rect class="sc-bg" width="400" height="260" rx="22" fill="var(--sc-bg)"/>`;

  // Restaurant front: ticket prints, then (state "accepted") a check badge pops.
  const store = () => svg('store', 'Your order reached the restaurant', `${bg}
    <circle cx="34" cy="40" r="18" fill="var(--sc-a2)" opacity=".55"/>
    <rect class="ol" x="70" y="92" width="260" height="140" rx="12" fill="var(--sc-wall)"/>
    <path class="ol" d="M58 94h284l-14-40H72z" fill="var(--sc-a1)"/>
    ${[0, 1, 2, 3, 4, 5, 6].map((i) => `<path d="M${84 + i * 36} 54l-6 40h18l-2-40z" fill="var(--sc-a2)" opacity=".9"/>`).join('')}
    ${Array.from({ length: 12 }, (_, i) => `<circle class="ol" cx="${70 + i * 24}" cy="96" r="12" fill="${i % 2 ? 'var(--sc-a2)' : 'var(--sc-a1)'}"/>`).join('')}
    <rect class="ol" x="150" y="22" width="100" height="24" rx="7" fill="var(--sc-ink)"/>
    <text x="200" y="38.5" text-anchor="middle" font-size="11" font-weight="800" letter-spacing="1.5" fill="var(--sc-bg)" font-family="inherit">DOSA CO</text>
    <rect class="ol" x="92" y="124" width="104" height="72" rx="8" fill="var(--sc-glass)"/>
    <path d="M100 186l30-38 18 20 12-12 28 30z" fill="var(--sc-wall)" opacity=".55"/>
    <rect class="ol" x="226" y="132" width="78" height="100" rx="8" fill="var(--sc-door)"/>
    <circle cx="292" cy="184" r="4" fill="var(--sc-a2)"/>
    <rect x="60" y="230" width="280" height="8" rx="4" fill="var(--sc-ink)" opacity=".12"/>
    <g class="ticket">
      <path class="ol" d="M120 108h48v66l-6-5-6 5-6-5-6 5-6-5-6 5-6-5-6 5z" fill="#fff"/>
      <rect x="128" y="118" width="32" height="5" rx="2.5" fill="var(--sc-ink)" opacity=".75"/>
      <rect x="128" y="130" width="24" height="4" rx="2" fill="var(--sc-ink)" opacity=".35"/>
      <rect x="128" y="140" width="28" height="4" rx="2" fill="var(--sc-ink)" opacity=".35"/>
      <rect x="128" y="152" width="18" height="6" rx="3" fill="var(--sc-a1)"/>
    </g>
    <g class="badge">
      <circle class="ol" cx="346" cy="50" r="26" fill="var(--sc-ok)"/>
      <path class="tick" d="M334 50l8 8 17-18" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      ${[0, 60, 120, 180, 240, 300].map((a) => `<g transform="rotate(${a} 346 50)"><line class="spark" x1="346" y1="14" x2="346" y2="6" stroke="var(--sc-a2)" stroke-width="4" stroke-linecap="round"/></g>`).join('')}
    </g>`);

  // Chef tossing a kadai over flames.
  const cooking = () => svg('cooking', 'The chef is cooking your food', `${bg}
    <g opacity=".22">${Array.from({ length: 9 }, (_, i) => `<line x1="${i * 50}" y1="0" x2="${i * 50}" y2="190" stroke="var(--sc-ink)" stroke-width="1"/>`).join('')}
      ${Array.from({ length: 4 }, (_, i) => `<line x1="0" y1="${i * 50}" x2="400" y2="${i * 50}" stroke="var(--sc-ink)" stroke-width="1"/>`).join('')}</g>
    <rect x="34" y="60" width="104" height="8" rx="4" fill="var(--sc-ink)" opacity=".35"/>
    <rect class="ol" x="44" y="32" width="20" height="28" rx="5" fill="var(--sc-a3)"/>
    <rect class="ol" x="70" y="38" width="18" height="22" rx="5" fill="var(--sc-a2)"/>
    <rect class="ol" x="94" y="28" width="22" height="32" rx="6" fill="var(--sc-a1)"/>
    <rect class="ol" x="0" y="196" width="400" height="64" fill="var(--sc-counter)"/>
    <rect x="0" y="196" width="400" height="6" fill="var(--sc-ink)" opacity=".12"/>
    <rect class="ol" x="196" y="186" width="118" height="12" rx="4" fill="var(--sc-dark)"/>
    <g class="flames" transform="translate(255 188)">
      <path class="flame f1" d="M-22 0c-8-10-4-22 4-30 0 10 6 12 8 4 4 8 6 18-2 26z" fill="var(--sc-flame1)"/>
      <path class="flame f2" d="M-6 0c-10-14-2-30 8-40 0 12 8 16 10 6 6 12 6 26-4 34z" fill="var(--sc-flame1)"/>
      <path class="flame f3" d="M18 0c-8-10-4-22 4-30 0 10 6 12 8 4 4 8 6 18-2 26z" fill="var(--sc-flame1)"/>
      <path class="flame f4" d="M-2 0c-6-8-2-18 4-24 0 7 5 9 6 3 3 6 4 14-2 21z" fill="var(--sc-flame2)"/>
    </g>
    <g class="chef">
      <path class="ol" d="M88 198l6-58q32-22 64 0l6 58z" fill="var(--sc-coat)"/>
      <path class="ol" d="M106 150h40v48h-40z" fill="var(--sc-apron)"/>
      <path d="M118 150v-8M134 150v-8" stroke="var(--sc-apron)" stroke-width="3"/>
      <rect class="ol" x="118" y="120" width="16" height="16" rx="4" fill="var(--sc-skin)"/>
      <circle class="ol" cx="126" cy="104" r="22" fill="var(--sc-skin)"/>
      <rect class="ol" x="104" y="76" width="44" height="14" rx="5" fill="#fff"/>
      <circle class="ol" cx="111" cy="70" r="12" fill="#fff"/><circle class="ol" cx="126" cy="62" r="15" fill="#fff"/><circle class="ol" cx="141" cy="70" r="12" fill="#fff"/>
      <rect x="104" y="80" width="44" height="10" fill="#fff"/>
      <path d="M116 104q3-4 6 0M130 104q3-4 6 0" fill="none" stroke="var(--sc-face, var(--sc-ink))" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M118 113q4-4 8 0q4-4 8 0" fill="none" stroke="var(--sc-hair)" stroke-width="3.5" stroke-linecap="round"/>
      <path d="M121 118q5 4 10 0" fill="none" stroke="var(--sc-face, var(--sc-ink))" stroke-width="2" stroke-linecap="round"/>
      <circle cx="112" cy="111" r="3.5" fill="var(--sc-a1)" opacity=".35"/><circle cx="140" cy="111" r="3.5" fill="var(--sc-a1)" opacity=".35"/>
      <path d="M92 160q-10 22 8 36" fill="none" stroke="var(--sc-coat)" stroke-width="13" stroke-linecap="round" class="ol-stroke"/>
    </g>
    <g class="toss">
      <path d="M152 146q30 8 52 30" fill="none" stroke="var(--sc-coat)" stroke-width="13" stroke-linecap="round" class="ol-stroke"/>
      <circle class="ol" cx="206" cy="178" r="7" fill="var(--sc-skin)"/>
      <path d="M210 179l18 2" stroke="var(--sc-dark)" stroke-width="6" stroke-linecap="round"/>
      <path class="ol" d="M222 176q34 40 68 0z" fill="var(--sc-pan)"/>
      <ellipse cx="256" cy="176" rx="34" ry="6" fill="var(--sc-pan-dark)"/>
      <g class="food">
        <rect class="pc p1 ol" x="238" y="162" width="11" height="11" rx="2.5" fill="var(--sc-food1)"/>
        <rect class="pc p2 ol" x="252" y="160" width="12" height="12" rx="2.5" fill="var(--sc-food1)"/>
        <path class="pc p3" d="M266 166q8-8 14 2" fill="none" stroke="var(--sc-food2)" stroke-width="5" stroke-linecap="round"/>
        <path class="pc p4" d="M244 158q6-8 12-2-6 6-12 2z" fill="var(--sc-food3)"/>
        <circle class="pc p5 ol" cx="272" cy="160" r="5" fill="var(--sc-food2)"/>
      </g>
    </g>
    <g class="steam" fill="none" stroke="var(--sc-steam)" stroke-width="3.5" stroke-linecap="round">
      <path class="s1" d="M240 146q-8-10 0-20t0-20"/><path class="s2" d="M258 142q-8-10 0-20t0-20"/><path class="s3" d="M276 146q-8-10 0-20t0-20"/>
    </g>`);

  // Box drops into a paper bag, then a seal stamps it.
  const packing = () => svg('packing', 'Your order is being packed and sealed', `${bg}
    <circle cx="70" cy="70" r="30" fill="var(--sc-a2)" opacity=".35"/>
    <circle cx="336" cy="96" r="18" fill="var(--sc-a3)" opacity=".3"/>
    <rect class="ol" x="0" y="204" width="400" height="56" fill="var(--sc-counter)"/>
    <g class="drop">
      <rect class="ol" x="172" y="54" width="56" height="40" rx="7" fill="var(--sc-box)"/>
      <rect x="172" y="66" width="56" height="5" fill="var(--sc-ink)" opacity=".18"/>
    </g>
    <path class="ol" d="M146 204l12-92h84l12 92z" fill="var(--sc-bag)"/>
    <path class="ol" d="M158 112l10-14h64l10 14z" fill="var(--sc-bag-dark)"/>
    <path d="M176 112q0-26 24-26t24 26" fill="none" stroke="var(--sc-bag-dark)" stroke-width="6" stroke-linecap="round" class="ol-stroke"/>
    <path d="M160 128h80" stroke="var(--sc-ink)" stroke-width="2" opacity=".15"/>
    <g class="seal">
      <circle class="ol" cx="200" cy="162" r="22" fill="var(--sc-a1)"/>
      <circle cx="200" cy="162" r="16" fill="none" stroke="#fff" stroke-width="2" stroke-dasharray="3 3"/>
      <text x="200" y="169" text-anchor="middle" font-size="19" font-weight="900" fill="#fff" font-family="inherit">T</text>
    </g>
    <g class="steam" fill="none" stroke="var(--sc-steam)" stroke-width="3.5" stroke-linecap="round">
      <path class="s1" d="M186 92q-8-10 0-20t0-20"/><path class="s2" d="M214 92q-8-10 0-20t0-20"/>
    </g>`);

  // Rider on a scooter: city and road scroll past.
  const city = (fill: string, y: number, scale: number, seed: number) => {
    let x = 0; let d = '';
    for (let i = 0; i < 18; i++) {
      const w = 26 + ((i * 37 + seed) % 30);
      const h = (38 + ((i * 53 + seed) % 60)) * scale;
      d += `<rect x="${x}" y="${y - h}" width="${w}" height="${h}" rx="3"/>`;
      x += w + 6;
    }
    return `<g fill="${fill}">${d}</g>`;
  };
  const ride = () => svg('ride', 'The rider is on the way to you', `${bg}
    <circle class="sun" cx="322" cy="54" r="22" fill="var(--sc-a2)"/>
    <g class="cloud" fill="#fff" opacity=".8"><rect x="60" y="40" width="54" height="16" rx="8"/><rect x="74" y="30" width="30" height="16" rx="8"/></g>
    <g class="par-far">${city('var(--sc-city-far)', 196, 1.15, 3)}<g transform="translate(560 0)">${city('var(--sc-city-far)', 196, 1.15, 3)}</g></g>
    <g class="par-near">${city('var(--sc-city-near)', 196, 0.7, 11)}<g transform="translate(560 0)">${city('var(--sc-city-near)', 196, 0.7, 11)}</g></g>
    <rect x="0" y="196" width="400" height="64" fill="var(--sc-road)"/>
    <g class="dashes">${Array.from({ length: 12 }, (_, i) => `<rect x="${i * 56}" y="226" width="28" height="5" rx="2.5" fill="var(--sc-dash)"/>`).join('')}</g>
    <g class="speed" stroke="var(--sc-ink)" stroke-width="3" stroke-linecap="round" opacity=".35">
      <line class="l1" x1="70" y1="132" x2="104" y2="132"/><line class="l2" x1="56" y1="152" x2="98" y2="152"/><line class="l3" x1="74" y1="172" x2="102" y2="172"/>
    </g>
    <g class="puff" fill="var(--sc-steam)"><circle class="pf1" cx="116" cy="196" r="6"/><circle class="pf2" cx="104" cy="190" r="5"/></g>
    <g class="rider">
      <g class="wheel" transform="translate(148 206)"><circle class="ol" r="17" fill="var(--sc-wheel, var(--sc-dark))"/><circle r="7" fill="var(--sc-wall)"/><g class="spin" stroke="var(--sc-wall)" stroke-width="2.5"><line x1="-12" y1="0" x2="12" y2="0"/><line x1="0" y1="-12" x2="0" y2="12"/></g></g>
      <g class="wheel" transform="translate(252 206)"><circle class="ol" r="17" fill="var(--sc-wheel, var(--sc-dark))"/><circle r="7" fill="var(--sc-wall)"/><g class="spin" stroke="var(--sc-wall)" stroke-width="2.5"><line x1="-12" y1="0" x2="12" y2="0"/><line x1="0" y1="-12" x2="0" y2="12"/></g></g>
      <path class="ol" d="M124 200q-4-34 34-36h44q14-18 30-16l6 14q24 10 24 38z" fill="var(--sc-scooter)"/>
      <path d="M150 182h52" stroke="var(--sc-ink)" stroke-width="3" opacity=".2" stroke-linecap="round"/>
      <circle cx="262" cy="160" r="5" fill="var(--sc-a2)" class="lamp"/>
      <rect class="ol" x="114" y="118" width="48" height="44" rx="8" fill="var(--sc-box)"/>
      <circle cx="138" cy="140" r="12" fill="#fff" opacity=".95"/>
      <text x="138" y="145.5" text-anchor="middle" font-size="15" font-weight="900" fill="var(--sc-box)" font-family="inherit">T</text>
      <path class="ol" d="M176 166l8-50q14-8 26 2l-6 48z" fill="var(--sc-rider)"/>
      <path d="M200 122q20 12 34 26" fill="none" stroke="var(--sc-rider)" stroke-width="10" stroke-linecap="round" class="ol-stroke"/>
      <path d="M232 148l6-10" stroke="var(--sc-dark)" stroke-width="5" stroke-linecap="round"/>
      <path d="M190 164q18 2 22 24" fill="none" stroke="var(--sc-pants, var(--sc-ink))" stroke-width="11" stroke-linecap="round"/>
      <circle class="ol" cx="200" cy="100" r="17" fill="var(--sc-helmet)"/>
      <path d="M205 92q12 2 12 14h-12z" fill="var(--sc-visor, var(--sc-ink))" opacity=".85"/>
      <path d="M186 102q0-12 10-17" fill="none" stroke="#fff" stroke-width="3" opacity=".6" stroke-linecap="round"/>
    </g>`);

  // Doorstep delivery with confetti.
  const delivered = () => {
    const colors = ['var(--sc-a1)', 'var(--sc-a2)', 'var(--sc-a3)', 'var(--sc-food2)'];
    const confetti = Array.from({ length: 28 }, (_, i) => {
      const a = (i / 28) * Math.PI * 2;
      const x = Math.cos(a) * (90 + (i % 5) * 18);
      const y = Math.sin(a) * (54 + (i % 4) * 14) - 40;
      const r = (i * 97) % 540;
      return `<rect class="cf" x="296" y="90" width="7" height="12" rx="2" fill="${colors[i % 4]}" style="--x:${x.toFixed(0)}px;--y:${y.toFixed(0)}px;--r:${r}deg;animation-delay:${((i % 6) * 0.04).toFixed(2)}s"/>`;
    }).join('');
    return svg('delivered', 'Your order was delivered', `${bg}
      <rect class="ol" x="56" y="34" width="288" height="176" rx="12" fill="var(--sc-wall)"/>
      <rect class="ol" x="160" y="70" width="84" height="140" rx="8" fill="var(--sc-door)"/>
      <rect x="172" y="84" width="60" height="44" rx="5" fill="#fff" opacity=".14"/><rect x="172" y="138" width="60" height="56" rx="5" fill="#fff" opacity=".1"/>
      <circle cx="232" cy="146" r="4.5" fill="var(--sc-a2)"/>
      <rect class="ol" x="186" y="46" width="32" height="16" rx="4" fill="var(--sc-ink)"/><text x="202" y="58" text-anchor="middle" font-size="10" font-weight="800" fill="var(--sc-bg)" font-family="inherit">12</text>
      <rect class="ol" x="84" y="150" width="30" height="34" rx="6" fill="var(--sc-a1)"/><path d="M99 150q-14-20 0-34 14 14 0 34z" fill="var(--sc-food3)"/><path d="M99 150q-24-6-24-26 20 2 24 26zM99 150q24-6 24-26-20 2-24 26z" fill="var(--sc-food3)" opacity=".8"/>
      <rect x="0" y="208" width="400" height="52" fill="var(--sc-counter)"/>
      <rect x="146" y="206" width="112" height="9" rx="4.5" fill="var(--sc-a2)"/>
      <g class="parcel">
        <path class="ol" d="M262 210l6-46h44l6 46z" fill="var(--sc-bag)"/>
        <path d="M276 164q0-16 14-16t14 16" fill="none" stroke="var(--sc-bag-dark)" stroke-width="4"/>
        <circle cx="290" cy="188" r="10" fill="var(--sc-a1)"/><text x="290" y="192.5" text-anchor="middle" font-size="11" font-weight="900" fill="#fff" font-family="inherit">T</text>
      </g>
      <g class="confetti">${confetti}</g>
      <g class="badge">
        <circle class="ol" cx="300" cy="96" r="28" fill="var(--sc-ok)"/>
        <path class="tick" d="M286 96l9 9 19-20" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      </g>`);
  };

  // Option 4 composite kitchen: back wall (behind the chef) and counter (in front of the chef).
  const kitchenBack = () => `<svg class="sc ck-back" viewBox="0 0 400 260" aria-hidden="true" preserveAspectRatio="none">
    <rect width="400" height="260" fill="var(--sc-bg)"/>
    <g opacity=".5">${Array.from({ length: 11 }, (_, i) => `<line x1="${i * 40}" y1="0" x2="${i * 40}" y2="190" stroke="var(--sc-wall)" stroke-width="2"/>`).join('')}${Array.from({ length: 5 }, (_, i) => `<line x1="0" y1="${i * 40}" x2="400" y2="${i * 40}" stroke="var(--sc-wall)" stroke-width="2"/>`).join('')}</g>
    <path d="M250 0h120l-14 52h-92z" fill="var(--sc-a3)" opacity=".85"/><rect x="262" y="52" width="96" height="8" rx="4" fill="var(--sc-ink)" opacity=".18"/>
    <rect x="174" y="104" width="70" height="6" rx="3" fill="var(--sc-ink)" opacity=".25"/>
    <rect x="180" y="82" width="14" height="22" rx="4" fill="var(--sc-a3)"/><rect x="198" y="88" width="13" height="16" rx="4" fill="var(--sc-a2)"/><rect x="215" y="78" width="15" height="26" rx="5" fill="var(--sc-a1)"/>
    <g class="lamp-sway"><line x1="210" y1="0" x2="210" y2="34" stroke="var(--sc-ink)" stroke-width="2" opacity=".4"/><path d="M197 34h26l6 13h-38z" fill="var(--sc-a2)"/></g>
  </svg>`;
  const kitchenFront = () => `<svg class="sc ck-front" viewBox="0 0 400 260" aria-hidden="true" preserveAspectRatio="none">
    <rect x="0" y="188" width="400" height="72" fill="var(--sc-counter)"/>
    <rect x="0" y="186" width="400" height="7" fill="var(--sc-wall)"/>
    <rect x="0" y="193" width="400" height="4" fill="var(--sc-ink)" opacity=".08"/>
    <rect x="236" y="180" width="128" height="10" rx="4" fill="var(--sc-dark)"/>
    <g fill="var(--sc-ink)" opacity=".12"><rect x="30" y="214" width="70" height="30" rx="6"/><rect x="118" y="214" width="70" height="30" rx="6"/><rect x="206" y="214" width="70" height="30" rx="6"/><rect x="294" y="214" width="70" height="30" rx="6"/></g>
  </svg>`;
  const steam = () => `<svg class="sc ck-steam" viewBox="0 0 400 260" aria-hidden="true" preserveAspectRatio="none"><g class="steam" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".9">
    <path class="s1" d="M262 118q-8-10 0-20t0-20"/><path class="s2" d="M284 112q-8-10 0-20t0-20"/><path class="s3" d="M306 118q-8-10 0-20t0-20"/></g></svg>`;

  // Celebration layer drawn over the delivered animation.
  const celebrate = () => {
    const colors = ['var(--sc-a1)', 'var(--sc-a2)', 'var(--sc-a3)', 'var(--sc-food2)'];
    const confetti = Array.from({ length: 34 }, (_, i) => {
      const a = (i / 34) * Math.PI * 2;
      const x = Math.cos(a) * (70 + (i % 5) * 26);
      const y = Math.sin(a) * (50 + (i % 4) * 18) - 20;
      return `<rect class="cf" x="196" y="70" width="7" height="12" rx="2" fill="${colors[i % 4]}" style="--x:${x.toFixed(0)}px;--y:${y.toFixed(0)}px;--r:${(i * 97) % 540}deg;animation-delay:${((i % 7) * 0.05).toFixed(2)}s"/>`;
    }).join('');
    return `<svg class="sc sc-delivered sc-overlay" viewBox="0 0 400 260" aria-hidden="true"><g class="confetti">${confetti}</g>
      <g class="badge"><circle cx="352" cy="50" r="24" fill="var(--sc-ok)"/><path class="tick" d="M340 50l8 8 16-17" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/></g></svg>`;
  };

  // Option 4: our moving city and road, with the Lottie rider placed on top.
  const rideBack = () => ride()
    .replace(/<g class="puff"[\s\S]*?<\/g>/, '')
    .replace(/<g class="rider">[\s\S]*<\/svg>$/, '</svg>')
    .replace('role="img" aria-label="The rider is on the way to you"', 'aria-hidden="true"');

  return { store, cooking, packing, ride, delivered, kitchenBack, kitchenFront, steam, celebrate, rideBack };
})();
