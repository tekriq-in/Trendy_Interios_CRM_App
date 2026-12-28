/**
 * Classifies a client's WhatsApp reply. A confirmation can approve a shade card,
 * so this is deliberately strict: the WHOLE message must be made of known phrases.
 * Anything with an unknown word, a question mark, or both a yes and a no is
 * 'ambiguous' and changes nothing; it goes to the MD/GM inbox for a human to read.
 */
export type ReplyIntent = 'confirm' | 'reject' | 'ambiguous';

const CONFIRM_PHRASES = [
  'yes', 'yeah', 'yep', 'ok', 'okay', 'okey', 'confirm', 'confirmed', 'i confirm',
  'proceed', 'please proceed', 'pls proceed', 'go ahead', 'please go ahead', 'pls go ahead',
  'approve', 'approved', 'i approve', 'sure', 'agree', 'agreed', 'i agree',
  'accept', 'accepted', 'i accept', 'looks good',
  // Tamil, and Tamil typed in English letters
  'சரி', 'ஆம்', 'ஆமா', 'ஆமாம்', 'ஓகே', 'சம்மதம்', 'ஒப்புதல்', 'ஒப்புக்கொள்கிறேன்',
  'தொடரலாம்', 'தொடருங்கள்', 'sari', 'seri', 'aama', 'aam',
];

const REJECT_PHRASES = [
  'no', 'nope', 'not ok', 'not okay', 'not approved', 'not yet', 'not now',
  'dont', 'dont proceed', 'do not proceed', 'dont approve', 'do not approve',
  'cancel', 'cancelled', 'reject', 'rejected', 'disagree', 'i disagree',
  'hold', 'hold on', 'please hold', 'wait', 'please wait', 'stop it',
  'வேண்டாம்', 'வேணாம்', 'இல்லை', 'சரி இல்லை', 'சரியில்லை', 'ஒப்புதல் இல்லை',
  'காத்திருங்கள்', 'நிறுத்துங்கள்', 'vendam', 'venam', 'illa', 'illai',
];

// Carry no meaning on their own
const FILLER_PHRASES = [
  'sir', 'madam', 'mam', 'ji', 'thanks', 'thank you', 'i', 'we', 'it', 'it is', 'this is', 'the',
  'நன்றி', 'சார்', 'மேடம்',
];

type Kind = 'confirm' | 'reject' | 'filler';

const normalize = (text: string) =>
  text
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’]/g, '')
    // Only positive emoji are ignored (with skin tones). Others, e.g. 👎, stay and make it ambiguous.
    .replace(/(?:👍|👌|🙏|✅)[\u{1F3FB}-\u{1F3FF}\uFE0F]*/gu, ' ')
    .replace(/[.,!;:()\-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

const PHRASES = new Map<string, Kind>(
  ([
    ['confirm', CONFIRM_PHRASES],
    ['reject', REJECT_PHRASES],
    ['filler', FILLER_PHRASES],
  ] as const).flatMap(([kind, list]) =>
    list.map((phrase): [string, Kind] => [normalize(phrase).join(' '), kind]),
  ),
);

const LONGEST = Math.max(...[...PHRASES.keys()].map((p) => p.split(' ').length));

export function classifyReply(text: string): ReplyIntent {
  const words = normalize(text);
  const found = new Set<Kind>();

  // Longest phrase first, so "not ok" is read as one rejection rather than "ok"
  for (let i = 0; i < words.length; ) {
    let length = Math.min(LONGEST, words.length - i);
    while (length > 0 && !PHRASES.has(words.slice(i, i + length).join(' '))) length--;
    if (length === 0) return 'ambiguous';
    found.add(PHRASES.get(words.slice(i, i + length).join(' '))!);
    i += length;
  }

  if (found.has('confirm') === found.has('reject')) return 'ambiguous';
  return found.has('confirm') ? 'confirm' : 'reject';
}
