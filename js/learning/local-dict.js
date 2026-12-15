/**
 * Zero-latency Sharded Local Offline English-Chinese Dictionary + Lemmatizer.
 *
 * Shards live in `dict/<a-z>.json` and are lazy-loaded per initial letter & cached in memory,
 * guaranteeing 0ms CORS-free Chinese gloss fallback even completely offline on GitHub Pages!
 */

const shardCache = new Map();

// High-frequency irregular forms (past / participle / comparative / plural -> lemma)
const IRREGULAR_LEMMAS = {
  was: 'be', were: 'be', been: 'be', am: 'be', is: 'be', are: 'be',
  had: 'have', has: 'have', having: 'have',
  did: 'do', done: 'do', does: 'do',
  went: 'go', gone: 'go', goes: 'go',
  said: 'say', says: 'say',
  made: 'make', making: 'make',
  came: 'come', coming: 'come',
  saw: 'see', seen: 'see',
  knew: 'know', known: 'know',
  got: 'get', gotten: 'get', getting: 'get',
  gave: 'give', given: 'give', giving: 'give',
  found: 'find',
  thought: 'think',
  told: 'tell',
  became: 'become', becoming: 'become',
  left: 'leave', leaving: 'leave',
  felt: 'feel',
  put: 'put', putting: 'put',
  brought: 'bring',
  began: 'begin', begun: 'begin', beginning: 'begin',
  kept: 'keep',
  held: 'hold',
  wrote: 'write', written: 'write', writing: 'write',
  stood: 'stand',
  heard: 'hear',
  let: 'let', letting: 'let',
  meant: 'mean',
  set: 'set', setting: 'set',
  met: 'meet',
  ran: 'run', running: 'run',
  paid: 'pay',
  sat: 'sit', sitting: 'sit',
  spoke: 'speak', spoken: 'speak', speaking: 'speak',
  lay: 'lie', lain: 'lie', lying: 'lie',
  led: 'lead',
  read: 'read',
  grew: 'grow', grown: 'grow',
  lost: 'lose', losing: 'lose',
  fell: 'fall', fallen: 'fall',
  sent: 'send',
  built: 'build',
  understood: 'understand',
  drew: 'draw', drawn: 'draw',
  broke: 'break', broken: 'break',
  spent: 'spend',
  cut: 'cut', cutting: 'cut',
  rose: 'rise', risen: 'rise', rising: 'rise',
  drove: 'drive', driven: 'drive', driving: 'drive',
  bought: 'buy',
  wore: 'wear', worn: 'wear',
  chose: 'choose', chosen: 'choose', choosing: 'choose',
  caught: 'catch',
  taught: 'teach',
  fought: 'fight',
  sought: 'seek',
  flew: 'fly', flown: 'fly',
  forgot: 'forget', forgotten: 'forget',
  forgave: 'forgive', forgiven: 'forgive',
  froze: 'freeze', frozen: 'freeze',
  hid: 'hide', hidden: 'hide',
  shook: 'shake', shaken: 'shake',
  shone: 'shine',
  shot: 'shoot',
  slept: 'sleep',
  slid: 'slide',
  sank: 'sink', sunk: 'sink',
  sang: 'sing', sung: 'sing',
  struck: 'strike',
  swore: 'swear', sworn: 'swear',
  swept: 'sweep',
  swam: 'swim', swum: 'swim',
  took: 'take', taken: 'take', taking: 'take',
  threw: 'throw', thrown: 'throw',
  woke: 'wake', woken: 'wake',
  won: 'win', winning: 'win',
  hung: 'hang',
  lit: 'light',
  bent: 'bend',
  bled: 'bleed',
  blew: 'blow', blown: 'blow',
  ate: 'eat', eaten: 'eat',
  drank: 'drink', drunk: 'drink',
  rode: 'ride', ridden: 'ride',
  rang: 'ring', rung: 'ring',
  stole: 'steal', stolen: 'steal',
  tore: 'tear', torn: 'tear',
  sold: 'sell',
  fed: 'feed',
  fled: 'flee',
  dug: 'dig',
  stuck: 'stick',
  stung: 'sting',
  swung: 'swing',
  wept: 'weep',
  knelt: 'kneel',
  leapt: 'leap',
  crept: 'creep',
  dealt: 'deal',
  dreamt: 'dream',
  burnt: 'burn',
  learnt: 'learn',
  smelt: 'smell',
  spelt: 'spell',
  children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth',
  mice: 'mouse', people: 'person', lives: 'life', knives: 'knife', wives: 'wife',
  leaves: 'leaf', wolves: 'wolf', halves: 'half', selves: 'self', shelves: 'shelf',
  better: 'good', best: 'good', worse: 'bad', worst: 'bad',
  further: 'far', farther: 'far', elder: 'old', eldest: 'old',
  // Common contractions
  "don't": 'do', "doesn't": 'do', "didn't": 'do', "won't": 'will', "wouldn't": 'would',
  "can't": 'can', "couldn't": 'could', "shouldn't": 'should', "isn't": 'be', "aren't": 'be',
  "wasn't": 'be', "weren't": 'be', "haven't": 'have', "hasn't": 'have', "hadn't": 'have',
  "i'm": 'be', "you're": 'be', "we're": 'be', "they're": 'be', "he's": 'be', "she's": 'be', "it's": 'be',
  "i've": 'have', "you've": 'have', "we've": 'have', "they've": 'have',
  "i'd": 'would', "he'd": 'would', "she'd": 'would', "they'd": 'would', "what're": 'what',
};

/**
 * Generate candidate base lemmas for an English word.
 */
export function getLemmaCandidates(raw) {
  const w = String(raw || '').toLowerCase().replace(/^['’"-]+|['’"-]+$/g, '');
  if (!w) return [];
  const out = [w];
  const push = (c) => { if (c && c.length >= 2 && !out.includes(c)) out.push(c); };

  if (IRREGULAR_LEMMAS[w]) push(IRREGULAR_LEMMAS[w]);
  if (w.endsWith("'s") || w.endsWith("’s")) push(w.slice(0, -2));

  // Plural / 3rd person
  if (w.endsWith('ies') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ves') && w.length > 4) { push(w.slice(0, -3) + 'f'); push(w.slice(0, -3) + 'fe'); }
  if (w.endsWith('es') && w.length > 3) push(w.slice(0, -2));
  if (w.endsWith('s') && !w.endsWith('ss') && w.length > 3) push(w.slice(0, -1));

  // Past / participle -ed
  if (w.endsWith('ied') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }

  // Gerund -ing
  if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (stem.endsWith('y')) push(stem.slice(0, -1) + 'ie');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }

  // Adverb -ly & comparatives -er / -est
  if (w.endsWith('ily') && w.length > 5) push(w.slice(0, -3) + 'y');
  if (w.endsWith('ly') && w.length > 4) { push(w.slice(0, -2)); push(w.slice(0, -2) + 'le'); }
  if (w.endsWith('ier') && w.length > 4) push(w.slice(0, -3) + 'y');
  if (w.endsWith('iest') && w.length > 5) push(w.slice(0, -4) + 'y');
  if (w.endsWith('er') && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1));
  }
  if (w.endsWith('est') && w.length > 5) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + 'e');
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) push(stem.slice(0, -1));
  }

  return out;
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

/**
 * Lookup an English word in the local sharded EN-ZH offline dictionary.
 * Returns { word, matchedLemma, phonetic, zh } or null.
 */
export async function lookupLocalEnZh(rawWord) {
  const candidates = getLemmaCandidates(rawWord);
  for (const cand of candidates) {
    const first = cand[0];
    if (!first || !/^[a-z]$/.test(first)) continue;
    const shard = await loadShard(first);
    const hit = shard[cand];
    if (hit) {
      // Entry format: string ("v. 说话；发言") or [phonetic, zh]
      if (Array.isArray(hit)) {
        return {
          word: rawWord,
          matchedLemma: cand,
          phonetic: hit[0] || '',
          zh: hit[1] || '',
        };
      }
      return {
        word: rawWord,
        matchedLemma: cand,
        phonetic: '',
        zh: String(hit),
      };
    }
  }
  return null;
}
