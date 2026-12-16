/**
 * Optimal string alignment distance (Levenshtein plus adjacent transpositions),
 * bounded: returns max + 1 as soon as the distance must exceed max.
 */
export function osaDistance(a: string, b: string, max = Number.POSITIVE_INFINITY): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let twoBack = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array<number>(lb + 1).fill(0);

  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, twoBack[j - 2]! + 1);
      }
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    [twoBack, prev, cur] = [prev, cur, twoBack];
  }
  return prev[lb]!;
}

/** Typo allowance by input length: none under 5 letters, 1 up to 8, 2 from 9. */
export function fuzzyLimit(length: number): number {
  if (length < 5) return 0;
  if (length <= 8) return 1;
  return 2;
}

/**
 * Double Metaphone (Lawrence Philips), single words only. Returns the primary
 * and alternate codes; they are equal when the word has one pronunciation.
 * Input is reduced to A-Z, so callers pass one token at a time.
 */
export function doubleMetaphone(input: string, maxLength = 4): [string, string] {
  const value = input.toUpperCase().replace(/[^A-Z]/g, '');
  const n = value.length;
  if (n === 0) return ['', ''];
  let primary = '';
  let alternate = '';
  const slavoGermanic = /W|K|CZ|WITZ/.test(value);

  const at = (i: number): string => (i >= 0 && i < n ? value[i]! : '');
  const has = (start: number, len: number, ...options: string[]): boolean =>
    start >= 0 && start + len <= n && options.includes(value.slice(start, start + len));
  const vowel = (i: number): boolean => {
    const c = at(i);
    return c !== '' && 'AEIOU'.includes(c);
  };
  const add = (p: string, a: string = p): void => {
    primary += p;
    alternate += a;
  };

  const conditionC0 = (i: number): boolean => {
    if (has(i, 4, 'CHIA')) return true;
    if (i <= 1 || vowel(i - 2) || !has(i - 1, 3, 'ACH')) return false;
    const c = at(i + 2);
    return (c !== 'I' && c !== 'E') || has(i - 2, 6, 'BACHER', 'MACHER');
  };
  const conditionCH0 = (i: number): boolean => {
    if (i !== 0) return false;
    if (!has(i + 1, 5, 'HARAC', 'HARIS') && !has(i + 1, 3, 'HOR', 'HYM', 'HIA', 'HEM')) return false;
    return !has(0, 5, 'CHORE');
  };
  const conditionCH1 = (i: number): boolean =>
    has(0, 3, 'SCH') ||
    has(i - 2, 6, 'ORCHES', 'ARCHIT', 'ORCHID') ||
    has(i + 2, 1, 'T', 'S') ||
    ((has(i - 1, 1, 'A', 'O', 'U', 'E') || i === 0) && (has(i + 2, 1, 'L', 'R', 'N', 'M', 'B', 'H', 'F', 'V', 'W') || i + 1 === n - 1));
  const conditionL0 = (i: number): boolean => {
    if (i === n - 3 && has(i - 1, 4, 'ILLO', 'ILLA', 'ALLE')) return true;
    return (has(n - 2, 2, 'AS', 'OS') || has(n - 1, 1, 'A', 'O')) && has(i - 1, 4, 'ALLE');
  };
  const conditionM0 = (i: number): boolean => {
    if (at(i + 1) === 'M') return true;
    return has(i - 1, 3, 'UMB') && (i + 1 === n - 1 || has(i + 2, 2, 'ER'));
  };

  const handleCC = (i: number): number => {
    if (has(i + 2, 1, 'I', 'E', 'H') && !has(i + 2, 2, 'HU')) {
      if ((i === 1 && at(i - 1) === 'A') || has(i - 1, 5, 'UCCEE', 'UCCES')) add('KS');
      else add('X');
      return i + 3;
    }
    add('K');
    return i + 2;
  };
  const handleCH = (i: number): number => {
    if (i > 0 && has(i, 4, 'CHAE')) add('K', 'X');
    else if (conditionCH0(i) || conditionCH1(i)) add('K');
    else if (i > 0) {
      if (has(0, 2, 'MC')) add('K');
      else add('X', 'K');
    } else add('X');
    return i + 2;
  };
  const handleC = (i: number): number => {
    if (conditionC0(i)) { add('K'); return i + 2; }
    if (i === 0 && has(i, 6, 'CAESAR')) { add('S'); return i + 2; }
    if (has(i, 2, 'CH')) return handleCH(i);
    if (has(i, 2, 'CZ') && !has(i - 2, 4, 'WICZ')) { add('S', 'X'); return i + 2; }
    if (has(i + 1, 3, 'CIA')) { add('X'); return i + 3; }
    if (has(i, 2, 'CC') && !(i === 1 && at(0) === 'M')) return handleCC(i);
    if (has(i, 2, 'CK', 'CG', 'CQ')) { add('K'); return i + 2; }
    if (has(i, 2, 'CI', 'CE', 'CY')) {
      if (has(i, 3, 'CIO', 'CIE', 'CIA')) add('S', 'X');
      else add('S');
      return i + 2;
    }
    add('K');
    if (has(i + 1, 1, 'C', 'K', 'Q') && !has(i + 1, 2, 'CE', 'CI')) return i + 2;
    return i + 1;
  };
  const handleD = (i: number): number => {
    if (has(i, 2, 'DG')) {
      if (has(i + 2, 1, 'I', 'E', 'Y')) { add('J'); return i + 3; }
      add('TK');
      return i + 2;
    }
    add('T');
    return has(i, 2, 'DT', 'DD') ? i + 2 : i + 1;
  };
  const handleGH = (i: number): number => {
    if (i > 0 && !vowel(i - 1)) { add('K'); return i + 2; }
    if (i === 0) { add(at(i + 2) === 'I' ? 'J' : 'K'); return i + 2; }
    if ((i > 1 && has(i - 2, 1, 'B', 'H', 'D')) || (i > 2 && has(i - 3, 1, 'B', 'H', 'D')) || (i > 3 && has(i - 4, 1, 'B', 'H'))) return i + 2;
    if (i > 2 && at(i - 1) === 'U' && has(i - 3, 1, 'C', 'G', 'L', 'R', 'T')) add('F');
    else if (i > 0 && at(i - 1) !== 'I') add('K');
    return i + 2;
  };
  const handleG = (i: number): number => {
    const next = at(i + 1);
    if (next === 'H') return handleGH(i);
    if (next === 'N') {
      if (i === 1 && vowel(0) && !slavoGermanic) add('KN', 'N');
      else if (!has(i + 2, 2, 'EY') && !slavoGermanic) add('N', 'KN');
      else add('KN');
      return i + 2;
    }
    if (has(i + 1, 2, 'LI') && !slavoGermanic) { add('KL', 'L'); return i + 2; }
    if (i === 0 && (next === 'Y' || has(i + 1, 2, 'ES', 'EP', 'EB', 'EL', 'EY', 'IB', 'IL', 'IN', 'IE', 'EI', 'ER'))) { add('K', 'J'); return i + 2; }
    if ((has(i + 1, 2, 'ER') || next === 'Y') && !has(0, 6, 'DANGER', 'RANGER', 'MANGER') && !has(i - 1, 1, 'E', 'I') && !has(i - 1, 3, 'RGY', 'OGY')) {
      add('K', 'J');
      return i + 2;
    }
    if (has(i + 1, 1, 'E', 'I', 'Y') || has(i - 1, 4, 'AGGI', 'OGGI')) {
      if (has(0, 3, 'SCH') || has(i + 1, 2, 'ET')) add('K');
      else if (has(i + 1, 3, 'IER')) add('J');
      else add('J', 'K');
      return i + 2;
    }
    add('K');
    return next === 'G' ? i + 2 : i + 1;
  };
  const handleH = (i: number): number => {
    if ((i === 0 || vowel(i - 1)) && vowel(i + 1)) { add('H'); return i + 2; }
    return i + 1;
  };
  const handleJ = (i: number): number => {
    if (has(i, 4, 'JOSE')) {
      if (n === 4) add('H');
      else add('J', 'H');
      return i + 1;
    }
    if (i === 0) add('J', 'A');
    else if (vowel(i - 1) && !slavoGermanic && (at(i + 1) === 'A' || at(i + 1) === 'O')) add('J', 'H');
    else if (i === n - 1) add('J', ' ');
    else if (!has(i + 1, 1, 'L', 'T', 'K', 'S', 'N', 'M', 'B', 'Z') && !has(i - 1, 1, 'S', 'K', 'L')) add('J');
    return at(i + 1) === 'J' ? i + 2 : i + 1;
  };
  const handleL = (i: number): number => {
    add('L');
    if (at(i + 1) !== 'L') return i + 1;
    if (conditionL0(i)) add('', ' ');
    return i + 2;
  };
  const handleR = (i: number): number => {
    if (i === n - 1 && !slavoGermanic && has(i - 2, 2, 'IE') && !has(i - 4, 2, 'ME', 'MA')) add('', 'R');
    else add('R');
    return at(i + 1) === 'R' ? i + 2 : i + 1;
  };
  const handleSC = (i: number): number => {
    if (at(i + 2) === 'H') {
      if (has(i + 3, 2, 'OO', 'ER', 'EN', 'UY', 'ED', 'EM')) {
        if (has(i + 3, 2, 'ER', 'EN')) add('X', 'SK');
        else add('SK');
      } else if (i === 0 && !vowel(3) && at(3) !== 'W') add('X', 'S');
      else add('X');
    } else if (has(i + 2, 1, 'I', 'E', 'Y')) add('S');
    else add('SK');
    return i + 3;
  };
  const handleS = (i: number): number => {
    if (has(i - 1, 3, 'ISL', 'YSL')) return i + 1;
    if (i === 0 && has(i, 5, 'SUGAR')) { add('X', 'S'); return i + 1; }
    if (has(i, 2, 'SH')) {
      add(has(i + 1, 4, 'HEIM', 'HOEK', 'HOLM', 'HOLZ') ? 'S' : 'X');
      return i + 2;
    }
    if (has(i, 3, 'SIO', 'SIA') || has(i, 4, 'SIAN')) {
      if (slavoGermanic) add('S');
      else add('S', 'X');
      return i + 3;
    }
    if ((i === 0 && has(i + 1, 1, 'M', 'N', 'L', 'W')) || has(i + 1, 1, 'Z')) {
      add('S', 'X');
      return has(i + 1, 1, 'Z') ? i + 2 : i + 1;
    }
    if (has(i, 2, 'SC')) return handleSC(i);
    if (i === n - 1 && has(i - 2, 2, 'AI', 'OI')) add('', 'S');
    else add('S');
    return has(i + 1, 1, 'S', 'Z') ? i + 2 : i + 1;
  };
  const handleT = (i: number): number => {
    if (has(i, 4, 'TION') || has(i, 3, 'TIA', 'TCH')) { add('X'); return i + 3; }
    if (has(i, 2, 'TH') || has(i, 3, 'TTH')) {
      if (has(i + 2, 2, 'OM', 'AM') || has(0, 3, 'SCH')) add('T');
      else add('0', 'T');
      return i + 2;
    }
    add('T');
    return has(i + 1, 1, 'T', 'D') ? i + 2 : i + 1;
  };
  const handleW = (i: number): number => {
    if (has(i, 2, 'WR')) { add('R'); return i + 2; }
    if (i === 0 && (vowel(i + 1) || has(i, 2, 'WH'))) {
      if (vowel(i + 1)) add('A', 'F');
      else add('A');
      return i + 1;
    }
    if ((i === n - 1 && vowel(i - 1)) || has(i - 1, 5, 'EWSKI', 'EWSKY', 'OWSKI', 'OWSKY') || has(0, 3, 'SCH')) {
      add('', 'F');
      return i + 1;
    }
    if (has(i, 4, 'WICZ', 'WITZ')) { add('TS', 'FX'); return i + 4; }
    return i + 1;
  };
  const handleX = (i: number): number => {
    if (i === 0) { add('S'); return i + 1; }
    if (!(i === n - 1 && (has(i - 3, 3, 'IAU', 'EAU') || has(i - 2, 2, 'AU', 'OU')))) add('KS');
    return has(i + 1, 1, 'C', 'X') ? i + 2 : i + 1;
  };
  const handleZ = (i: number): number => {
    if (at(i + 1) === 'H') { add('J'); return i + 2; }
    if (has(i + 1, 2, 'ZO', 'ZI', 'ZA') || (slavoGermanic && i > 0 && at(i - 1) !== 'T')) add('S', 'TS');
    else add('S');
    return at(i + 1) === 'Z' ? i + 2 : i + 1;
  };

  let i = has(0, 2, 'GN', 'KN', 'PN', 'WR', 'PS') ? 1 : 0;
  while (i < n && (primary.length < maxLength || alternate.length < maxLength)) {
    const c = value[i]!;
    switch (c) {
      case 'A': case 'E': case 'I': case 'O': case 'U': case 'Y':
        if (i === 0) add('A');
        i += 1;
        break;
      case 'B': add('P'); i += at(i + 1) === 'B' ? 2 : 1; break;
      case 'C': i = handleC(i); break;
      case 'D': i = handleD(i); break;
      case 'F': add('F'); i += at(i + 1) === 'F' ? 2 : 1; break;
      case 'G': i = handleG(i); break;
      case 'H': i = handleH(i); break;
      case 'J': i = handleJ(i); break;
      case 'K': add('K'); i += at(i + 1) === 'K' ? 2 : 1; break;
      case 'L': i = handleL(i); break;
      case 'M': add('M'); i += conditionM0(i) ? 2 : 1; break;
      case 'N': add('N'); i += at(i + 1) === 'N' ? 2 : 1; break;
      case 'P':
        if (at(i + 1) === 'H') { add('F'); i += 2; } else { add('P'); i += has(i + 1, 1, 'P', 'B') ? 2 : 1; }
        break;
      case 'Q': add('K'); i += at(i + 1) === 'Q' ? 2 : 1; break;
      case 'R': i = handleR(i); break;
      case 'S': i = handleS(i); break;
      case 'T': i = handleT(i); break;
      case 'V': add('F'); i += at(i + 1) === 'V' ? 2 : 1; break;
      case 'W': i = handleW(i); break;
      case 'X': i = handleX(i); break;
      case 'Z': i = handleZ(i); break;
    }
  }
  const clean = (code: string): string => code.replace(/ /g, '').slice(0, maxLength);
  return [clean(primary), clean(alternate)];
}

/** Distinct non-empty Double Metaphone codes for a word (primary, then alternate). */
export function phoneticCodes(word: string, maxLength = 6): string[] {
  const [primary, alternate] = doubleMetaphone(word, maxLength);
  return [...new Set([primary, alternate].filter(Boolean))];
}

/**
 * Same Double Metaphone code and still visibly related: edit distance at most
 * half the longer word, so a shared 6-letter code can't join unrelated words.
 */
export function soundsAlike(a: string, b: string): boolean {
  if (a === b) return true;
  const other = phoneticCodes(b);
  if (!phoneticCodes(a).some((code) => other.includes(code))) return false;
  const limit = Math.ceil(Math.max(a.length, b.length) / 2);
  return osaDistance(a, b, limit) <= limit;
}
