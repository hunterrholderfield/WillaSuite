/** Names that fonts use for letters, for the ones that are not simply the letter itself. */
const LIST = `space 20 exclam 21 quotedbl 22 numbersign 23 dollar 24 percent 25 ampersand 26 quotesingle 27 parenleft 28 parenright 29 asterisk 2a plus 2b comma 2c hyphen 2d period 2e slash 2f zero 30 one 31 two 32 three 33 four 34 five 35 six 36 seven 37 eight 38 nine 39 colon 3a semicolon 3b less 3c equal 3d greater 3e question 3f at 40 bracketleft 5b backslash 5c bracketright 5d asciicircum 5e underscore 5f grave 60 braceleft 7b bar 7c braceright 7d asciitilde 7e exclamdown a1 cent a2 sterling a3 currency a4 yen a5 brokenbar a6 section a7 dieresis a8 copyright a9 ordfeminine aa guillemotleft ab logicalnot ac registered ae macron af degree b0 plusminus b1 twosuperior b2 threesuperior b3 acute b4 mu b5 paragraph b6 periodcentered b7 cedilla b8 onesuperior b9 ordmasculine ba guillemotright bb onequarter bc onehalf bd threequarters be questiondown bf Agrave c0 Aacute c1 Acircumflex c2 Atilde c3 Adieresis c4 Aring c5 AE c6 Ccedilla c7 Egrave c8 Eacute c9 Ecircumflex ca Edieresis cb Igrave cc Iacute cd Icircumflex ce Idieresis cf Eth d0 Ntilde d1 Ograve d2 Oacute d3 Ocircumflex d4 Otilde d5 Odieresis d6 multiply d7 Oslash d8 Ugrave d9 Uacute da Ucircumflex db Udieresis dc Yacute dd Thorn de germandbls df agrave e0 aacute e1 acircumflex e2 atilde e3 adieresis e4 aring e5 ae e6 ccedilla e7 egrave e8 eacute e9 ecircumflex ea edieresis eb igrave ec iacute ed icircumflex ee idieresis ef eth f0 ntilde f1 ograve f2 oacute f3 ocircumflex f4 otilde f5 odieresis f6 divide f7 oslash f8 ugrave f9 uacute fa ucircumflex fb udieresis fc yacute fd thorn fe ydieresis ff Amacron 100 amacron 101 Abreve 102 abreve 103 Aogonek 104 aogonek 105 Cacute 106 cacute 107 Ccaron 10c ccaron 10d Dcaron 10e dcaron 10f Dcroat 110 dcroat 111 Emacron 112 emacron 113 Edotaccent 116 edotaccent 117 Eogonek 118 eogonek 119 Ecaron 11a ecaron 11b Gbreve 11e gbreve 11f Imacron 12a imacron 12b Iogonek 12e iogonek 12f Idotaccent 130 dotlessi 131 Lacute 139 lacute 13a Lcaron 13d lcaron 13e Lslash 141 lslash 142 Nacute 143 nacute 144 Ncaron 147 ncaron 148 Omacron 14c omacron 14d Ohungarumlaut 150 ohungarumlaut 151 OE 152 oe 153 Racute 154 racute 155 Rcaron 158 rcaron 159 Sacute 15a sacute 15b Scedilla 15e scedilla 15f Scaron 160 scaron 161 Tcaron 164 tcaron 165 Umacron 16a umacron 16b Uring 16e uring 16f Uhungarumlaut 170 uhungarumlaut 171 Uogonek 172 uogonek 173 Ydieresis 178 Zacute 179 zacute 17a Zdotaccent 17b zdotaccent 17c Zcaron 17d zcaron 17e florin 192 circumflex 2c6 caron 2c7 breve 2d8 dotaccent 2d9 ring 2da ogonek 2db tilde 2dc hungarumlaut 2dd Gamma 393 Delta 394 Theta 398 Lambda 39b Xi 39e Pi 3a0 Sigma 3a3 Upsilon 3a5 Phi 3a6 Psi 3a8 Omega 3a9 alpha 3b1 beta 3b2 gamma 3b3 delta 3b4 epsilon 3b5 zeta 3b6 eta 3b7 theta 3b8 iota 3b9 kappa 3ba lambda 3bb nu 3bd xi 3be pi 3c0 rho 3c1 sigma 3c3 tau 3c4 upsilon 3c5 phi 3c6 chi 3c7 psi 3c8 omega 3c9 endash 2013 emdash 2014 quoteleft 2018 quoteright 2019 quotesinglbase 201a quotedblleft 201c quotedblright 201d quotedblbase 201e dagger 2020 daggerdbl 2021 bullet 2022 ellipsis 2026 perthousand 2030 guilsinglleft 2039 guilsinglright 203a fraction 2044 Euro 20ac trademark 2122 partialdiff 2202 minus 2212 radical 221a infinity 221e integral 222b approxequal 2248 notequal 2260 lessequal 2264 greaterequal 2265 lozenge 25ca nbspace a0 sfthyphen ad`;
const MAP = new Map<string, string>([
  ["ff", "ff"],
  ["fi", "fi"],
  ["fl", "fl"],
  ["ffi", "ffi"],
  ["ffl", "ffl"],
]);
const words = LIST.split(" ");
for (let i = 0; i < words.length; i += 2)
  MAP.set(words[i], String.fromCodePoint(Number.parseInt(words[i + 1], 16)));

export const fromGlyphName = (name: string): string | undefined => {
  const base = name.split(".")[0];
  if (/^[A-Za-z]$/.test(base)) return base;
  const known = MAP.get(base);
  if (known) return known;
  const u = /^(?:uni([0-9A-F]{4})|u([0-9A-F]{4,6}))$/.exec(base);
  if (u) return String.fromCodePoint(Number.parseInt(u[1] ?? u[2], 16));
  return undefined;
};

/** The upper half of Adobe's standard encoding, by code. */
const STANDARD =
  `a1 a1 a2 a2 a3 a3 a4 2044 a5 a5 a6 192 a7 a7 a8 a4 a9 27 aa 201c ab ab ac 2039 ad 203a b1 2013 b2 2020 b3 2021 b4 b7 b6 b6 b7 2022 b8 201a b9 201e ba 201d bb bb bc 2026 bd 2030 bf bf c1 60 c2 b4 c3 2c6 c4 2dc c5 af c6 2d8 c7 2d9 c8 a8 ca 2da cb b8 cd 2dd ce 2db cf 2c7 d0 2014 e1 c6 e3 aa e8 141 e9 d8 ea 152 eb ba f1 e6 f5 131 f8 142 f9 f8 fa 153 fb df ae fb01 af fb02`.split(
    " ",
  );

const decoded = (label: string) => {
  const text = new TextDecoder(label).decode(Uint8Array.from({ length: 256 }, (_, i) => i));
  return Array.from({ length: 256 }, (_, i) => (i < 32 ? undefined : text[i]));
};
const standard = () => {
  const t: (string | undefined)[] = Array.from({ length: 256 }, (_, i) =>
    i >= 32 && i < 127 ? String.fromCharCode(i) : undefined,
  );
  t[39] = "\u2019";
  t[96] = "\u2018";
  for (let i = 0; i < STANDARD.length; i += 2)
    t[Number.parseInt(STANDARD[i], 16)] = String.fromCodePoint(
      Number.parseInt(STANDARD[i + 1], 16),
    );
  return t;
};
export const baseEncoding = (name: string | undefined): (string | undefined)[] =>
  name === "WinAnsiEncoding"
    ? decoded("windows-1252")
    : name === "MacRomanEncoding"
      ? decoded("macintosh")
      : standard();
