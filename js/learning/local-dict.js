/**
 * Zero-latency Sharded Local Offline English-Chinese Dictionary + Smart Lemmatizer.
 *
 * Shards live in `dict/<a-z>.json` and are lazy-loaded per initial letter & cached in memory,
 * guaranteeing 0ms CORS-free Chinese gloss fallback even completely offline on GitHub Pages.
 *
 * Supports multi-entry homograph resolution: e.g. `spoke` returns BOTH `speak (过去式)`
 * (prioritized as primary meaning) AND standalone `spoke (n. 轮辐)`.
 */

const shardCache = new Map();

// High-frequency irregular forms -> [lemma, grammarLabel] (or array of pairs for multi-lemma forms)
const IRREGULAR_LEMMAS = {
  // be / have / do
  was: ['be', '过去式'], were: ['be', '过去式'], been: ['be', '过去分词'], am: ['be', '第一人称单数'], is: ['be', '第三人称单数'], are: ['be', '复数/第二人称'],
  had: ['have', '过去式/过去分词'], has: ['have', '第三人称单数'], having: ['have', '现在分词'],
  did: ['do', '过去式'], done: ['do', '过去分词'], does: ['do', '第三人称单数'],
  // Core irregular verbs
  went: ['go', '过去式'], gone: ['go', '过去分词'], goes: ['go', '第三人称单数'],
  said: ['say', '过去式/过去分词'], says: ['say', '第三人称单数'],
  made: ['make', '过去式/过去分词'], making: ['make', '现在分词'],
  came: ['come', '过去式'], coming: ['come', '现在分词'],
  saw: ['see', '过去式'], seen: ['see', '过去分词'],
  knew: ['know', '过去式'], known: ['know', '过去分词'],
  got: ['get', '过去式/过去分词'], gotten: ['get', '过去分词'], getting: ['get', '现在分词'],
  gave: ['give', '过去式'], given: ['give', '过去分词'], giving: ['give', '现在分词'],
  found: ['find', '过去式/过去分词'],
  thought: ['think', '过去式/过去分词'],
  told: ['tell', '过去式/过去分词'],
  became: ['become', '过去式'], becoming: ['become', '现在分词'],
  left: ['leave', '过去式/过去分词'], leaving: ['leave', '现在分词'],
  felt: ['feel', '过去式/过去分词'],
  brought: ['bring', '过去式/过去分词'],
  began: ['begin', '过去式'], begun: ['begin', '过去分词'], beginning: ['begin', '现在分词'],
  kept: ['keep', '过去式/过去分词'],
  held: ['hold', '过去式/过去分词'],
  wrote: ['write', '过去式'], written: ['write', '过去分词'], writing: ['write', '现在分词'],
  stood: ['stand', '过去式/过去分词'],
  heard: ['hear', '过去式/过去分词'],
  meant: ['mean', '过去式/过去分词'],
  met: ['meet', '过去式/过去分词'],
  ran: ['run', '过去式'], running: ['run', '现在分词'],
  paid: ['pay', '过去式/过去分词'],
  sat: ['sit', '过去式/过去分词'], sitting: ['sit', '现在分词'],
  spoke: ['speak', '过去式'], spoken: ['speak', '过去分词'], speaking: ['speak', '现在分词'],
  lay: ['lie', '过去式'], lain: ['lie', '过去分词'], lying: ['lie', '现在分词'],
  laid: ['lay', '过去式/过去分词'],
  led: ['lead', '过去式/过去分词'],
  grew: ['grow', '过去式'], grown: ['grow', '过去分词'],
  lost: ['lose', '过去式/过去分词'], losing: ['lose', '现在分词'],
  fell: ['fall', '过去式'], fallen: ['fall', '过去分词'],
  sent: ['send', '过去式/过去分词'],
  built: ['build', '过去式/过去分词'],
  understood: ['understand', '过去式/过去分词'],
  drew: ['draw', '过去式'], drawn: ['draw', '过去分词'],
  broke: ['break', '过去式'], broken: ['break', '过去分词'],
  spent: ['spend', '过去式/过去分词'],
  rose: ['rise', '过去式'], risen: ['rise', '过去分词'], rising: ['rise', '现在分词'],
  drove: ['drive', '过去式'], driven: ['drive', '过去分词'], driving: ['drive', '现在分词'],
  bought: ['buy', '过去式/过去分词'],
  wore: ['wear', '过去式'], worn: ['wear', '过去分词'],
  chose: ['choose', '过去式'], chosen: ['choose', '过去分词'], choosing: ['choose', '现在分词'],
  caught: ['catch', '过去式/过去分词'],
  taught: ['teach', '过去式/过去分词'],
  fought: ['fight', '过去式/过去分词'],
  sought: ['seek', '过去式/过去分词'],
  flew: ['fly', '过去式'], flown: ['fly', '过去分词'],
  forgot: ['forget', '过去式'], forgotten: ['forget', '过去分词'],
  forgave: ['forgive', '过去式'], forgiven: ['forgive', '过去分词'],
  froze: ['freeze', '过去式'], frozen: ['freeze', '过去分词'],
  hid: ['hide', '过去式'], hidden: ['hide', '过去分词'],
  shook: ['shake', '过去式'], shaken: ['shake', '过去分词'],
  shone: ['shine', '过去式/过去分词'],
  shot: ['shoot', '过去式/过去分词'],
  slept: ['sleep', '过去式/过去分词'],
  slid: ['slide', '过去式/过去分词'],
  sank: ['sink', '过去式'], sunk: ['sink', '过去分词'],
  sang: ['sing', '过去式'], sung: ['sing', '过去分词'],
  struck: ['strike', '过去式/过去分词'],
  swore: ['swear', '过去式'], sworn: ['swear', '过去分词'],
  swept: ['sweep', '过去式/过去分词'],
  swam: ['swim', '过去式'], swum: ['swim', '过去分词'],
  took: ['take', '过去式'], taken: ['take', '过去分词'], taking: ['take', '现在分词'],
  threw: ['throw', '过去式'], thrown: ['throw', '过去分词'],
  woke: ['wake', '过去式'], woken: ['wake', '过去分词'],
  won: ['win', '过去式/过去分词'], winning: ['win', '现在分词'],
  hung: ['hang', '过去式/过去分词'],
  lit: ['light', '过去式/过去分词'],
  bent: ['bend', '过去式/过去分词'],
  bled: ['bleed', '过去式/过去分词'],
  blew: ['blow', '过去式'], blown: ['blow', '过去分词'],
  ate: ['eat', '过去式'], eaten: ['eat', '过去分词'],
  drank: ['drink', '过去式'], drunk: ['drink', '过去分词'],
  rode: ['ride', '过去式'], ridden: ['ride', '过去分词'],
  rang: ['ring', '过去式'], rung: ['ring', '过去分词'],
  stole: ['steal', '过去式'], stolen: ['steal', '过去分词'],
  tore: ['tear', '过去式'], torn: ['tear', '过去分词'],
  sold: ['sell', '过去式/过去分词'],
  fed: ['feed', '过去式/过去分词'],
  fled: ['flee', '过去式/过去分词'],
  dug: ['dig', '过去式/过去分词'],
  stuck: ['stick', '过去式/过去分词'],
  stung: ['sting', '过去式/过去分词'],
  swung: ['swing', '过去式/过去分词'],
  clung: ['cling', '过去式/过去分词'],
  flung: ['fling', '过去式/过去分词'],
  wrung: ['wring', '过去式/过去分词'],
  spun: ['spin', '过去式/过去分词'],
  sprung: ['spring', '过去分词'], sprang: ['spring', '过去式'],
  shrunk: ['shrink', '过去分词'], shrank: ['shrink', '过去式'],
  wept: ['weep', '过去式/过去分词'],
  knelt: ['kneel', '过去式/过去分词'],
  leapt: ['leap', '过去式/过去分词'],
  crept: ['creep', '过去式/过去分词'],
  dealt: ['deal', '过去式/过去分词'],
  dreamt: ['dream', '过去式/过去分词'],
  burnt: ['burn', '过去式/过去分词'],
  learnt: ['learn', '过去式/过去分词'],
  smelt: ['smell', '过去式/过去分词'],
  spelt: ['spell', '过去式/过去分词'],
  lent: ['lend', '过去式/过去分词'],
  bore: ['bear', '过去式'], borne: ['bear', '过去分词'],
  bit: ['bite', '过去式'], bitten: ['bite', '过去分词'],
  bound: ['bind', '过去式/过去分词'],
  wound: ['wind', '过去式/过去分词'],
  ground: ['grind', '过去式/过去分词'],
  wove: ['weave', '过去式'], woven: ['weave', '过去分词'],
  mistook: ['mistake', '过去式'], mistaken: ['mistake', '过去分词'],
  overcame: ['overcome', '过去式'],
  withdrew: ['withdraw', '过去式'], withdrawn: ['withdraw', '过去分词'],
  // Irregular plurals & dual-role nouns/verbs
  children: ['child', '复数'], men: ['man', '复数'], women: ['woman', '复数'],
  feet: ['foot', '复数'], teeth: ['tooth', '复数'], mice: ['mouse', '复数'],
  people: ['person', '复数'], knives: ['knife', '复数'], wives: ['wife', '复数'],
  wolves: ['wolf', '复数'], halves: ['half', '复数'], selves: ['self', '复数'], shelves: ['shelf', '复数'],
  lives: [['life', '复数'], ['live', '第三人称单数']],
  leaves: [['leaf', '复数'], ['leave', '第三人称单数']],
  // Irregular comparatives
  better: ['good', '比较级'], best: ['good', '最高级'],
  worse: ['bad', '比较级'], worst: ['bad', '最高级'],
  further: ['far', '比较级'], farther: ['far', '比较级'],
  elder: ['old', '比较级'], eldest: ['old', '最高级'],
  // Common contractions
  "don't": ['do', '否定缩写'], "doesn't": ['do', '否定缩写'], "didn't": ['do', '过去否定缩写'],
  "won't": ['will', '否定缩写'], "wouldn't": ['would', '否定缩写'],
  "can't": ['can', '否定缩写'], "couldn't": ['could', '否定缩写'], "shouldn't": ['should', '否定缩写'],
  "isn't": ['be', '否定缩写'], "aren't": ['be', '否定缩写'], "wasn't": ['be', '过去否定缩写'], "weren't": ['be', '过去否定缩写'],
  "haven't": ['have', '否定缩写'], "hasn't": ['have', '否定缩写'], "hadn't": ['have', '过去否定缩写'],
  "i'm": ['be', '缩写 (I am)'], "you're": ['be', '缩写 (you are)'], "we're": ['be', '缩写 (we are)'],
  "they're": ['be', '缩写 (they are)'], "he's": ['be', '缩写 (he is/has)'], "she's": ['be', '缩写 (she is/has)'], "it's": ['be', '缩写 (it is/has)'],
  "i've": ['have', '缩写 (I have)'], "you've": ['have', '缩写 (you have)'], "we've": ['have', '缩写 (we have)'], "they've": ['have', '缩写 (they have)'],
  "i'd": ['would', '缩写 (I would/had)'], "he'd": ['would', '缩写 (he would/had)'], "she'd": ['would', '缩写 (she would/had)'], "they'd": ['would', '缩写 (they would/had)'],
  "what're": ['what', '缩写 (what are)'],
};

// Homographs where the standalone dictionary meaning is common enough to keep first
// (while still showing the irregular verb/noun lemma right below it).
const KEEP_EXACT_FIRST = new Set([
  'left', 'rose', 'found', 'ground', 'wound', 'bound', 'lay', 'bore',
  'bit', 'shot', 'better', 'best', 'worse', 'worst', 'further', 'elder',
  'people', 'lives', 'leaves', 'thought', 'drunk', 'lost', 'broken',
  'written', 'hidden', 'spoken', 'known', 'drawn', 'grown', 'frozen', 'worn', 'torn',
]);

// Standalone words whose -s / -ing / -ed ending is NOT a productive inflection of a shorter word
const NO_SECONDARY_STEM = new Set([
  'morning', 'evening', 'nothing', 'something', 'everything', 'anything', 'during',
  'bring', 'thing', 'string', 'spring', 'swing', 'king', 'ring', 'sing', 'wing', 'ceiling', 'sibling',
  'always', 'perhaps', 'towards', 'news', 'lens', 'series', 'species', 'physics', 'clothes', 'besides', 'across',
  'indeed', 'hundred', 'wicked', 'naked', 'sacred', 'beloved', 'speed', 'need', 'seed', 'feed', 'bleed', 'breed', 'weed', 'shed', 'bed', 'red',
]);

function getIrregularEntries(w) {
  const raw = IRREGULAR_LEMMAS[w];
  if (!raw) return [];
  if (Array.isArray(raw[0])) return raw; // multi-lemma array: [[lemma, tag], ...]
  return [raw];
}

/**
 * Generate candidate base lemmas with grammatical notes.
 * Returns [{ lemma, relation, kind: 'exact'|'irregular'|'regular' }]
 */
export function getLemmaDetails(raw) {
  const w = String(raw || '').toLowerCase().replace(/^['’"-]+|['’"-]+$/g, '');
  if (!w) return [];

  const out = [{ lemma: w, relation: '', kind: 'exact' }];
  const seen = new Set([w]);
  const push = (lemma, relation, kind) => {
    if (!lemma || lemma.length < 2 || seen.has(lemma)) return;
    seen.add(lemma);
    out.push({ lemma, relation, kind });
  };

  for (const [lemma, rel] of getIrregularEntries(w)) {
    push(lemma, rel, 'irregular');
  }

  if (w.endsWith("'s") || w.endsWith("’s")) {
    push(w.slice(0, -2), '所有格/缩写', 'irregular');
  }

  // Plural / 3rd person
  if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y', '复数/三单', 'regular');
  if (w.endsWith('ves') && w.length > 4) {
    push(w.slice(0, -3) + 'f', '复数', 'regular');
    push(w.slice(0, -3) + 'fe', '复数', 'regular');
  }
  if (w.endsWith('es') && w.length > 4) push(w.slice(0, -2), '复数/三单', 'regular');
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is') && w.length > 3) {
    push(w.slice(0, -1), '复数/三单', 'regular');
  }

  // Past / participle -ed
  if (w.endsWith('ied') && w.length > 4) push(w.slice(0, -3) + 'y', '过去式/分词', 'regular');
  if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem, '过去式/分词', 'regular');
    push(stem + 'e', '过去式/分词', 'regular');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1), '过去式/分词', 'regular');
    }
  }

  // Gerund / present participle -ing
  if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3);
    push(stem, '现在分词/动名词', 'regular');
    push(stem + 'e', '现在分词/动名词', 'regular');
    if (stem.endsWith('y')) push(stem.slice(0, -1) + 'ie', '现在分词/动名词', 'regular');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1), '现在分词/动名词', 'regular');
    }
  }

  // Adverb -ly & comparatives -er / -est (used when exact entry is missing)
  if (w.endsWith('ily') && w.length > 5) push(w.slice(0, -3) + 'y', '副词原形', 'deriv');
  if (w.endsWith('ly') && w.length > 4) {
    push(w.slice(0, -2), '副词原形', 'deriv');
    push(w.slice(0, -2) + 'le', '副词原形', 'deriv');
  }
  if (w.endsWith('ier') && w.length > 4) push(w.slice(0, -3) + 'y', '比较级原形', 'deriv');
  if (w.endsWith('iest') && w.length > 5) push(w.slice(0, -4) + 'y', '最高级原形', 'deriv');
  if (w.endsWith('er') && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem, '比较级/名词原形', 'deriv');
    push(stem + 'e', '比较级/名词原形', 'deriv');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1), '比较级原形', 'deriv');
  }
  if (w.endsWith('est') && w.length > 5) {
    const stem = w.slice(0, -3);
    push(stem, '最高级原形', 'deriv');
    push(stem + 'e', '最高级原形', 'deriv');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1), '最高级原形', 'deriv');
  }

  return out;
}

export function getLemmaCandidates(raw) {
  return getLemmaDetails(raw).map((d) => d.lemma);
}

async function loadShard(letter) {
  if (!/^[a-z]$/.test(letter)) return {};
  if (shardCache.has(letter)) return shardCache.get(letter);
  try {
    const resp = await fetch(`dict/${letter}.json`);
    if (!resp.ok) {
      shardCache.set(letter, {});
      return {};
    }
    const data = await resp.json();
    shardCache.set(letter, data || {});
    return data || {};
  } catch {
    shardCache.set(letter, {});
    return {};
  }
}

async function fetchShardEntry(word) {
  const first = word?.[0];
  if (!first || !/^[a-z]$/.test(first)) return null;
  const shard = await loadShard(first);
  const hit = shard[word];
  if (!hit) return null;
  if (Array.isArray(hit)) {
    return { phonetic: hit[0] || '', zh: hit[1] || '' };
  }
  return { phonetic: '', zh: String(hit) };
}

/**
 * Multi-entry lookup in the local sharded ECDICT offline dictionary.
 * Does NOT stop at a rare standalone homograph (e.g. `spoke` -> `轮辐`),
 * instead returns ALL relevant entries sorted with the most useful meaning first:
 *   [{ lemma, phonetic, zh, relation, kind: 'exact'|'irregular'|'regular'|'deriv' }]
 */
export async function lookupLocalEnZhAll(rawWord) {
  const details = getLemmaDetails(rawWord);
  if (!details.length) return [];
  const norm = details[0].lemma;

  // 1. Check exact entry
  const exactData = await fetchShardEntry(norm);
  const exactEntry = exactData
    ? { lemma: norm, phonetic: exactData.phonetic, zh: exactData.zh, relation: '', kind: 'exact' }
    : null;

  // 2. Always check ALL irregular lemmas (high-precision, catches `spoke -> speak`, `saw -> see`, etc.)
  const irregularMatches = [];
  for (const d of details) {
    if (d.kind !== 'irregular') continue;
    const data = await fetchShardEntry(d.lemma);
    if (data) {
      irregularMatches.push({
        lemma: d.lemma,
        phonetic: data.phonetic,
        zh: data.zh,
        relation: d.relation,
        kind: 'irregular',
      });
    }
  }

  // 3. Check regular inflectional lemmas (-ing / -ed / -s / -ies / -ves)
  // If exact entry exists, still attach the first matching verb/plural base (unless word is in NO_SECONDARY_STEM)
  const regularMatches = [];
  if (!NO_SECONDARY_STEM.has(norm) && irregularMatches.length === 0) {
    for (const d of details) {
      if (d.kind !== 'regular') continue;
      if (exactEntry && d.lemma.length < 3) continue;
      const data = await fetchShardEntry(d.lemma);
      if (data) {
        regularMatches.push({
          lemma: d.lemma,
          phonetic: data.phonetic,
          zh: data.zh,
          relation: d.relation,
          kind: 'regular',
        });
        break; // attach primary base stem cleanly without flooding
      }
    }
  }

  // 4. Only check derivational (-ly/-er/-est) when exact + irregular + regular all missed
  const derivMatches = [];
  if (!exactEntry && !irregularMatches.length && !regularMatches.length) {
    for (const d of details) {
      if (d.kind !== 'deriv') continue;
      const data = await fetchShardEntry(d.lemma);
      if (data) {
        derivMatches.push({
          lemma: d.lemma,
          phonetic: data.phonetic,
          zh: data.zh,
          relation: d.relation,
          kind: 'deriv',
        });
        break;
      }
    }
  }

  // 5. Smart ordering:
  // - If exact entry is ONLY a pointer like "go的过去式", put irregular lemma first and drop redundant pointer.
  // - If irregular lemma exists AND word is NOT in KEEP_EXACT_FIRST (e.g. `spoke`, `saw`, `fell`, `felt`),
  //   put the high-frequency irregular lemma FIRST and show the standalone homograph right below it!
  const results = [];
  const exactIsPointerOnly = exactEntry && /^.{1,20}的(过去式|过去分词|现在分词|复数|第三人称单数)/.test(exactEntry.zh.trim());

  if (irregularMatches.length > 0) {
    if (exactEntry && !exactIsPointerOnly && KEEP_EXACT_FIRST.has(norm)) {
      results.push(exactEntry, ...irregularMatches);
    } else {
      results.push(...irregularMatches);
      if (exactEntry && !exactIsPointerOnly) {
        results.push({ ...exactEntry, relation: '独立同形词' });
      }
    }
  } else if (exactEntry) {
    const exactIsTechnicalOnly = /^\[[^\]]+\]/.test(exactEntry.zh.trim());
    const extraReg = regularMatches.filter((rm) => !exactEntry.zh.toLowerCase().includes(rm.lemma));
    if (exactIsTechnicalOnly && extraReg.length > 0) {
      results.push(...extraReg, { ...exactEntry, relation: '独立词条' });
    } else {
      results.push(exactEntry, ...extraReg);
    }
  } else {
    results.push(...regularMatches, ...derivMatches);
  }

  return results;
}

/**
 * Backwards-compatible single-entry helper (returns top-ranked match).
 */
export async function lookupLocalEnZh(rawWord) {
  const all = await lookupLocalEnZhAll(rawWord);
  if (!all.length) return null;
  const top = all[0];
  return {
    word: rawWord,
    matchedLemma: top.lemma,
    phonetic: top.phonetic,
    zh: top.zh,
    relation: top.relation,
  };
}
