// Read My Mind illustrations, drawn as inline SVG so they stay sharp on any phone.
(function () {
  const O = '#2a0b17', R = '#c81d5d', Y = '#ffc93c', P = '#ffe3ec', V = '#7b3fe4', W = '#fff';
  const svg = (body, bg = true) => '<svg viewBox="0 0 120 120" aria-hidden="true">' + (bg ? '<circle cx="60" cy="60" r="56" fill="' + P + '"/>' : '') + body + '</svg>';
  const heart = (x, y, s, fill, stroke) => '<path transform="translate(' + x + ' ' + y + ') scale(' + s + ')" d="M0 10c-9-6-13-10-13-15a6.5 6.5 0 0 1 13-2 6.5 6.5 0 0 1 13 2c0 5-4 9-13 15z" fill="' + fill + '"' + (stroke ? ' stroke="' + O + '" stroke-width="' + (3.5 / s).toFixed(2) + '" stroke-linejoin="round"' : '') + '/>';
  const star = (x, y, s, fill) => '<path transform="translate(' + x + ' ' + y + ') scale(' + s + ')" d="M0-10l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="' + fill + '"/>';
  const ln = 'fill="none" stroke="' + O + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"';
  window.ART = {
    easy: svg('<path d="M60 44c-4-6 4-8 0-14M48 44c-4-6 4-8 0-14M72 44c-4-6 4-8 0-14" fill="none" stroke="' + R + '" stroke-width="3.5" stroke-linecap="round"/>' +
      '<path d="M78 58h6a10 10 0 0 1 0 20h-6" ' + ln + '/><path d="M34 52h44v30a14 14 0 0 1-14 14H48a14 14 0 0 1-14-14z" fill="' + W + '" stroke="' + O + '" stroke-width="4" stroke-linejoin="round"/>' + heart(56, 73, 0.75, R)),
    play: svg('<g transform="rotate(-12 43 59)"><rect x="22" y="38" width="42" height="42" rx="9" fill="' + W + '" stroke="' + O + '" stroke-width="4"/><circle cx="32" cy="48" r="4.5" fill="' + O + '"/><circle cx="43" cy="59" r="4.5" fill="' + O + '"/><circle cx="54" cy="70" r="4.5" fill="' + O + '"/></g>' +
      '<g transform="rotate(12 79 67)"><rect x="58" y="46" width="42" height="42" rx="9" fill="' + Y + '" stroke="' + O + '" stroke-width="4"/>' + heart(79, 68, 0.9, R) + '</g>'),
    spicy: svg('<path d="M60 16c6 18 28 26 28 52a28 28 0 0 1-56 0c0-13 6-21 13-28 0 11 4 17 10 19-4-15 0-31 5-43z" fill="#ff5a3c" stroke="' + O + '" stroke-width="4" stroke-linejoin="round"/>' +
      '<path d="M60 56c5 9 14 13 14 24a14 14 0 0 1-28 0c0-7 4-11 7-13 0 4 2 7 4 8-1-7 0-13 3-19z" fill="' + Y + '"/>' + heart(60, 82, 0.55, R)),
    deep: svg('<circle cx="58" cy="64" r="32" fill="' + V + '"/><circle cx="74" cy="52" r="27" fill="' + P + '"/>' + heart(42, 78, 0.7, W) + star(86, 30, 0.9, Y) + star(98, 56, 0.6, Y) + star(30, 30, 0.55, Y)),
    yours: svg('<g transform="rotate(40 60 60)"><rect x="50" y="20" width="20" height="62" rx="3" fill="' + Y + '" stroke="' + O + '" stroke-width="4"/><path d="M50 82h20l-10 18z" fill="' + W + '" stroke="' + O + '" stroke-width="4" stroke-linejoin="round"/><rect x="50" y="14" width="20" height="10" rx="3" fill="' + R + '" stroke="' + O + '" stroke-width="4"/></g>' + heart(30, 34, 0.8, R)),
    bonus: svg(heart(40, 62, 1.25, R, 1) + heart(80, 62, 1.25, Y, 1) + '<path d="M36 40c10-14 38-14 48 0" ' + ln + '/><path d="M76 31l8 9-11 3" ' + ln + '/><path d="M84 86c-10 14-38 14-48 0" ' + ln + '/><path d="M44 95l-8-9 11-3" ' + ln + '/>'),
    lobby: svg('<rect x="16" y="32" width="34" height="58" rx="7" fill="' + W + '" stroke="' + O + '" stroke-width="4"/><rect x="70" y="32" width="34" height="58" rx="7" fill="' + W + '" stroke="' + O + '" stroke-width="4"/>' +
      heart(33, 60, 0.8, R) + heart(87, 60, 0.8, Y, 1) + '<path d="M52 44c4-10 12-10 16 0" fill="none" stroke="' + R + '" stroke-width="3.5" stroke-dasharray="3 5" stroke-linecap="round"/><path d="M52 80c4 10 12 10 16 0" fill="none" stroke="' + R + '" stroke-width="3.5" stroke-dasharray="3 5" stroke-linecap="round"/>'),
    match: svg('<g stroke="' + Y + '" stroke-width="5" stroke-linecap="round"><path d="M60 14v12M60 96v10M14 60h12M94 60h12M27 27l8 8M85 85l8 8M93 27l-8 8M35 85l-8 8"/></g>' + heart(60, 62, 2.3, R, 1) + star(46, 52, 0.45, W)),
    miss: svg('<g transform="rotate(-14 60 62)">' + heart(60, 64, 2.3, W, 1) + '</g><text x="60" y="76" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="38" fill="' + R + '">?</text>'),
    trophy: svg('<path d="M38 34H26v8a14 14 0 0 0 14 14M82 34h12v8a14 14 0 0 1-14 14" ' + ln + '/><path d="M38 24h44v22a22 22 0 0 1-44 0z" fill="' + Y + '" stroke="' + O + '" stroke-width="4" stroke-linejoin="round"/>' +
      '<rect x="54" y="68" width="12" height="14" fill="' + Y + '" stroke="' + O + '" stroke-width="4"/><rect x="40" y="82" width="40" height="12" rx="4" fill="' + R + '" stroke="' + O + '" stroke-width="4"/>' + heart(60, 44, 0.85, R) + star(24, 22, 0.6, R) + star(98, 20, 0.5, V)),
    lock: svg('<path d="M44 54V42a16 16 0 0 1 32 0v12" ' + ln + '/><rect x="34" y="52" width="52" height="42" rx="10" fill="' + Y + '" stroke="' + O + '" stroke-width="4"/>' + heart(60, 72, 0.9, R))
  };
})();
