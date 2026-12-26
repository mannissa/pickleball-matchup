const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  oh: 0,
  o: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const TENS_WORDS = new Set([
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
]);

const TEAM_NAME_FILLERS = new Set(['and', 'with', 'plus']);

export const VOICE_UNSUPPORTED_MESSAGE =
  'Voice input is not supported in this browser. Try Chrome, Edge, or Safari.';

interface SpeechAlternativeLike {
  transcript: string;
}

interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike;
}

interface SpeechResultListLike {
  length: number;
  [index: number]: SpeechResultLike;
}

interface SpeechRecognitionEventLike {
  results: SpeechResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

export function isVoiceInputSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function formatSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was blocked. Allow microphone permissions and try again.';
    case 'no-speech':
      return 'No speech was heard. Tap the microphone and try again.';
    case 'audio-capture':
      return 'No microphone was found on this device.';
    case 'network':
      return 'Voice input needs a network connection in this browser.';
    case 'language-not-supported':
      return 'Voice input is not available for this language.';
    case 'aborted':
      return 'Voice input was cancelled.';
    default:
      return `Voice input failed${code ? ` (${code})` : ''}. Please try again.`;
  }
}

export interface VoiceInputController {
  stop: () => void;
  abort: () => void;
}

export interface VoiceInputHandlers {
  onTranscript: (transcript: string) => void;
  onError?: (message: string) => void;
  onEnd?: () => void;
}

/**
 * Start a one-shot speech recognition session. Returns null when the browser
 * has no SpeechRecognition implementation or start throws.
 */
export function startVoiceInput(handlers: VoiceInputHandlers): VoiceInputController | null {
  const Recognition = getSpeechRecognitionConstructor();
  if (!Recognition) {
    handlers.onError?.(VOICE_UNSUPPORTED_MESSAGE);
    return null;
  }

  const recognition = new Recognition();
  recognition.lang = navigator.language || 'en-US';
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  let ended = false;
  let resultHandled = false;
  let errorReported = false;

  const finish = () => {
    if (ended) return;
    ended = true;
    handlers.onEnd?.();
  };

  recognition.onresult = event => {
    if (ended || resultHandled) return;
    const pieces: string[] = [];
    for (let resultIndex = 0; resultIndex < event.results.length; resultIndex++) {
      const result = event.results[resultIndex];
      if (!result) continue;
      if (!result.isFinal && event.results.length > 1) continue;
      const alternative = result[0];
      if (alternative?.transcript) pieces.push(alternative.transcript);
    }
    if (pieces.length === 0 && event.results.length > 0) {
      const fallback = event.results[0]?.[0]?.transcript;
      if (fallback) pieces.push(fallback);
    }
    const transcript = pieces.join(' ').replace(/\s+/g, ' ').trim();
    if (!transcript) return;
    resultHandled = true;
    try {
      recognition.stop();
    } catch {
      // Recognition may already have stopped.
    }
    handlers.onTranscript(transcript);
  };

  recognition.onerror = event => {
    if (ended || errorReported) return;
    errorReported = true;
    const code = event?.error || 'unknown';
    if (code !== 'aborted') {
      handlers.onError?.(formatSpeechError(code));
    }
  };

  recognition.onend = finish;

  try {
    recognition.start();
  } catch {
    if (!errorReported) {
      errorReported = true;
      handlers.onError?.('Could not start voice input. Please try again.');
    }
    return null;
  }

  return {
    stop: () => {
      if (ended) return;
      try {
        recognition.stop();
      } catch {
        finish();
      }
    },
    abort: () => {
      if (ended) return;
      ended = true;
      try {
        recognition.abort();
      } catch {
        // Ignore abort errors during cleanup.
      }
    },
  };
}

function extractNumbers(text: string): number[] {
  const cleaned = text
    .toLowerCase()
    .replace(/\bteam\s+(?:one|two|1|2)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return [];

  const tokens = cleaned.split(' ').filter(Boolean);
  const numbers: number[] = [];
  let pendingTensIndex: number | null = null;

  for (const token of tokens) {
    if (/^\d{1,2}$/.test(token)) {
      numbers.push(Number(token));
      pendingTensIndex = null;
      continue;
    }
    if (TENS_WORDS.has(token)) {
      numbers.push(NUMBER_WORDS[token]);
      pendingTensIndex = numbers.length - 1;
      continue;
    }
    const wordValue = NUMBER_WORDS[token];
    if (wordValue !== undefined) {
      if (pendingTensIndex !== null && wordValue >= 1 && wordValue <= 9) {
        numbers[pendingTensIndex] += wordValue;
      } else {
        numbers.push(wordValue);
      }
      pendingTensIndex = null;
      continue;
    }
    pendingTensIndex = null;
  }

  return numbers;
}

/**
 * Parse a spoken match score such as "11 to 9", "eleven nine", "21-19",
 * "team 1 eleven team 2 nine", or "twenty one to nineteen".
 */
export function parseSpokenScore(transcript: string): [number, number] | null {
  if (/\b(?:hundred|thousand)\b|\d{3,}/.test(transcript.toLowerCase())) return null;
  const numbers = extractNumbers(transcript);
  if (numbers.length !== 2) return null;
  const [team1Score, team2Score] = numbers;
  if (
    team1Score < 0 ||
    team1Score > 99 ||
    team2Score < 0 ||
    team2Score > 99 ||
    (team1Score === 0 && team2Score === 0)
  ) {
    return null;
  }
  return [team1Score, team2Score];
}

function normalizeSpeechText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitutionCost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitutionCost
      );
    }
    previous = current;
  }
  return previous[b.length];
}

interface PlayerNameCandidate {
  name: string;
  normalized: string;
}

function matchTeamPair(
  sideText: string,
  candidates: PlayerNameCandidate[]
): [string, string] | null {
  const sideWords = normalizeSpeechText(sideText)
    .split(' ')
    .filter(word => word && !TEAM_NAME_FILLERS.has(word));
  if (sideWords.length === 0) return null;
  const normalizedSide = sideWords.join(' ');

  let best: { pair: [string, string]; distance: number; score: number } | null = null;
  for (let firstIndex = 0; firstIndex < candidates.length; firstIndex++) {
    for (let secondIndex = 0; secondIndex < candidates.length; secondIndex++) {
      if (firstIndex === secondIndex) continue;
      const first = candidates[firstIndex];
      const second = candidates[secondIndex];
      const combined = `${first.normalized} ${second.normalized}`;
      const distance = levenshteinDistance(normalizedSide, combined);
      const longest = Math.max(normalizedSide.length, combined.length, 1);
      const shortest = Math.min(normalizedSide.length, combined.length);
      const acceptable =
        distance === 0 ||
        (shortest >= 4 && distance <= Math.max(1, Math.floor(longest * 0.24)));
      if (!acceptable) continue;
      const score = distance / longest;
      if (
        !best ||
        score < best.score ||
        (score === best.score && distance < best.distance)
      ) {
        best = {
          pair: [first.name, second.name],
          distance,
          score,
        };
      }
    }
  }
  return best ? best.pair : null;
}

/**
 * Parse a spoken manual-match team setup such as
 * "Alice and Bob versus Cara and Drew" or "Team 1 Alice and Bob against Team 2 Cara and Drew".
 * Returns player names in slot order: team1 player 1, team1 player 2, team2 player 1, team2 player 2.
 */
export function parseSpokenManualMatch(
  transcript: string,
  playerNames: string[]
): [string, string, string, string] | null {
  const normalized = normalizeSpeechText(transcript);
  if (!normalized) return null;

  const marked = ` ${normalized
    .replace(/\bteam\s+(?:one|1)\b/g, ' teamone ')
    .replace(/\bteam\s+(?:two|2)\b/g, ' teamtwo ')
    .replace(/\s+/g, ' ')
    .trim()} `;
  const teamOneIndex = marked.indexOf(' teamone ');
  const teamTwoIndex = marked.indexOf(' teamtwo ');

  let sides: string[];
  if (teamOneIndex !== -1 && teamTwoIndex !== -1) {
    const sliceAfter = (index: number, markerLength: number, end?: number) =>
      marked
        .slice(index + markerLength, end)
        .replace(/\b(?:vs|versus|against)\b/g, ' ')
        .trim();
    sides =
      teamOneIndex < teamTwoIndex
        ? [
            sliceAfter(teamOneIndex, ' teamone '.length, teamTwoIndex),
            sliceAfter(teamTwoIndex, ' teamtwo '.length),
          ]
        : [
            sliceAfter(teamOneIndex, ' teamone '.length),
            sliceAfter(teamTwoIndex, ' teamtwo '.length, teamOneIndex),
          ];
  } else {
    sides = marked
      .replace(/\bteam\s+(?:one|two|1|2)\b/g, ' ')
      .split(/\b(?:vs|versus|against)\b/)
      .map(side => side.trim())
      .filter(Boolean);
  }
  if (sides.length !== 2 || !sides[0] || !sides[1]) return null;

  const candidates: PlayerNameCandidate[] = playerNames
    .map(name => ({ name, normalized: normalizeSpeechText(name) }))
    .filter(candidate => candidate.normalized.length > 0);
  if (candidates.length < 4) return null;

  const team1 = matchTeamPair(sides[0], candidates);
  const team2 = matchTeamPair(sides[1], candidates);
  if (!team1 || !team2) return null;

  const names: [string, string, string, string] = [
    team1[0],
    team1[1],
    team2[0],
    team2[1],
  ];
  if (new Set(names.map(name => name.toLowerCase())).size !== 4) return null;
  return names;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const TEAM_PAIR_SEPARATOR = '\\s+(?:(?:and|with|plus)\\s+)?';

function buildTeamPairRegex(teamNames: readonly [string, string]): RegExp | null {
  const first = normalizeSpeechText(teamNames[0]);
  const second = normalizeSpeechText(teamNames[1]);
  if (!first || !second) return null;
  const firstPattern = `\\b${escapeRegExp(first)}${TEAM_PAIR_SEPARATOR}${escapeRegExp(second)}\\b`;
  const secondPattern = `\\b${escapeRegExp(second)}${TEAM_PAIR_SEPARATOR}${escapeRegExp(first)}\\b`;
  return new RegExp(`(?:${firstPattern}|${secondPattern})`, 'g');
}

function isUsableScorePair(team1Score: number, team2Score: number): boolean {
  return (
    team1Score >= 0 &&
    team1Score <= 99 &&
    team2Score >= 0 &&
    team2Score <= 99 &&
    !(team1Score === 0 && team2Score === 0)
  );
}

/**
 * Parse "A and B 11, C and D 9" (team pairs plus each team's score).
 */
function parseTeamPairScore(
  transcript: string,
  team1Names: readonly [string, string],
  team2Names: readonly [string, string]
): [number, number] | null {
  const normalized = normalizeSpeechText(transcript);
  if (!normalized) return null;
  const team1Regex = buildTeamPairRegex(team1Names);
  const team2Regex = buildTeamPairRegex(team2Names);
  if (!team1Regex || !team2Regex) return null;

  let team1Mentions = 0;
  let team2Mentions = 0;
  let marked = normalized.replace(team1Regex, () => {
    team1Mentions++;
    return ' __team1__ ';
  });
  marked = marked.replace(team2Regex, () => {
    team2Mentions++;
    return ' __team2__ ';
  });
  if (team1Mentions !== 1 || team2Mentions !== 1) return null;
  marked = marked.replace(/\s+/g, ' ').trim();

  const markerRegex = /__team([12])__/g;
  const markers: Array<{ team: 1 | 2; index: number; length: number }> = [];
  let markerMatch: RegExpExecArray | null;
  while ((markerMatch = markerRegex.exec(marked)) !== null) {
    markers.push({
      team: markerMatch[1] === '1' ? 1 : 2,
      index: markerMatch.index,
      length: markerMatch[0].length,
    });
  }
  if (markers.length !== 2) return null;

  let team1Score: number | undefined;
  let team2Score: number | undefined;
  for (let index = 0; index < markers.length; index++) {
    const marker = markers[index];
    const segmentEnd = index + 1 < markers.length ? markers[index + 1].index : marked.length;
    const segment = marked.slice(marker.index + marker.length, segmentEnd);
    const numbers = extractNumbers(segment);
    if (numbers.length !== 1) return null;
    if (marker.team === 1) team1Score = numbers[0];
    else team2Score = numbers[0];
  }
  if (team1Score === undefined || team2Score === undefined) return null;
  if (!isUsableScorePair(team1Score, team2Score)) return null;
  return [team1Score, team2Score];
}

interface PlayerNameMention {
  team: 1 | 2;
  index: number;
  length: number;
}

function removePlayerNameMentions(
  normalizedTranscript: string,
  team1Names: readonly [string, string],
  team2Names: readonly [string, string]
): { maskedText: string; mentions: PlayerNameMention[] } {
  const candidates = [
    ...team1Names.map(name => ({ team: 1 as const, normalized: normalizeSpeechText(name) })),
    ...team2Names.map(name => ({ team: 2 as const, normalized: normalizeSpeechText(name) })),
  ]
    .filter(candidate => candidate.normalized.length > 0)
    .sort((a, b) => b.normalized.length - a.normalized.length);

  let maskedText = normalizedTranscript;
  const mentions: PlayerNameMention[] = [];

  for (const candidate of candidates) {
    const regex = new RegExp(`\\b${escapeRegExp(candidate.normalized)}\\b`, 'g');
    const matches: Array<{ index: number; length: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(maskedText)) !== null) {
      matches.push({ index: match.index, length: match[0].length });
    }
    if (matches.length === 0) continue;
    for (const found of matches) {
      mentions.push({ team: candidate.team, index: found.index, length: found.length });
    }
    maskedText = maskedText.replace(regex, text => ' '.repeat(text.length));
  }

  mentions.sort((a, b) => a.index - b.index);
  return { maskedText, mentions };
}

/**
 * Parse "11-9 A" / "A 11-9" where the named player's team gets the first
 * score and the opposing team gets the second score.
 */
function parseNamedTeamScore(
  transcript: string,
  team1Names: readonly [string, string],
  team2Names: readonly [string, string]
): [number, number] | null {
  const normalized = normalizeSpeechText(transcript);
  if (!normalized) return null;
  const { maskedText, mentions } = removePlayerNameMentions(
    normalized,
    team1Names,
    team2Names
  );
  if (mentions.length === 0) return null;
  const mentionedTeams = new Set(mentions.map(mention => mention.team));
  if (mentionedTeams.size !== 1) return null;
  const namedTeam = mentions[0].team;
  const scorePair = parseSpokenScore(maskedText);
  if (!scorePair) return null;
  const [firstScore, secondScore] = scorePair;
  return namedTeam === 1 ? [firstScore, secondScore] : [secondScore, firstScore];
}

/**
 * Parse score commands for a specific match. Supports:
 * - generic scores: "11 to 9", "eleven nine"
 * - team pair scores: "A and B 11, C and D 9"
 * - named-team scores: "11-9 A" (or "11-9 B", "A 11-9"), where the named
 *   player's team gets the first score and the opponent gets the second.
 */
export function parseSpokenMatchScore(
  transcript: string,
  team1Names: readonly [string, string],
  team2Names: readonly [string, string]
): [number, number] | null {
  const pairScore = parseTeamPairScore(transcript, team1Names, team2Names);
  if (pairScore) return pairScore;

  const namedTeamScore = parseNamedTeamScore(transcript, team1Names, team2Names);
  if (namedTeamScore) return namedTeamScore;

  // If any player name was spoken, don't fall back to a generic score that
  // could assign numbers to the wrong team. Make the user retry instead.
  const normalized = normalizeSpeechText(transcript);
  if (normalized) {
    const { mentions } = removePlayerNameMentions(normalized, team1Names, team2Names);
    if (mentions.length > 0) return null;
  }
  return parseSpokenScore(transcript);
}
