import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERVIEW_FIELDS, NOT_IN_EVENT, buildInterviewsSheet, extractionPrompt, interviewHasContent, interviewId,
  mergeExtracted, normalizeInterview, normalizeParticipantNumber, parseExtraction
} from '../frontend/js/interview-model.js';
import { scaledSize } from '../frontend/js/image-compress.js';

test('participant numbers: digits only, no leading zeros; one interview id per interviewer and participant', () => {
  assert.equal(normalizeParticipantNumber(' 0105 '), '105');
  assert.equal(normalizeParticipantNumber('10a'), '');
  assert.equal(normalizeParticipantNumber('0'), '');
  assert.equal(interviewId('uid1', '007'), 'uid1_7');
});

test('the model answer fills the fields; unknown keys are ignored; bad JSON is a clear error', () => {
  const answer = '```json\n' + JSON.stringify({
    background: 'גר בחיפה, שני אחים', motivation: 'רוצה להיות לוחם', experience: '', strengths: 'מנהיג',
    improvements: '', impression: 'רציני [?]', score: 6, participantNumber: '0105', extra: 'x'
  }) + '\n```';
  const result = parseExtraction(answer);
  assert.equal(result.fields.background, 'גר בחיפה, שני אחים');
  assert.equal(result.fields.impression, 'רציני [?]');
  assert.equal(result.score, 6);
  assert.equal(result.participantNumber, '105');
  assert.ok(!('extra' in result.fields));
  assert.equal(parseExtraction('{"score": 9}').score, null);
  assert.throws(() => parseExtraction('not json'), /לא תקינה/);
  const prompt = extractionPrompt();
  INTERVIEW_FIELDS.forEach(field => assert.ok(prompt.includes(`"${field.key}"`)));
  assert.match(prompt, /בעברית/);
});

test('scanning never overwrites what the interviewer already typed: it appends', () => {
  const merged = mergeExtracted({ background: 'כתבתי ידנית', motivation: '' },
    { background: 'מהטופס', motivation: 'מוטיבציה מהטופס', strengths: '' });
  assert.equal(merged.background, 'כתבתי ידנית\nמהטופס');
  assert.equal(merged.motivation, 'מוטיבציה מהטופס');
  assert.equal(merged.strengths, '');
  assert.equal(mergeExtracted({ background: 'זהה' }, { background: 'זהה' }).background, 'זהה');
});

test('content check and normalization', () => {
  assert.equal(interviewHasContent({ fields: { background: '   ' } }), false);
  assert.equal(interviewHasContent({ score: 4 }), true);
  const value = normalizeInterview({ participantId: '12', fields: { background: 'x', other: 'y' }, score: 8 });
  assert.deepEqual(Object.keys(value.fields), INTERVIEW_FIELDS.map(field => field.key));
  assert.equal(value.score, null);
});

test('interviews sheet: team from the rosters, numbers not in the event are marked, sorted by team and number', () => {
  const sheet = buildInterviewsSheet([
    { participantId: '201', interviewerName: 'דנה', fields: { background: 'ב' }, score: 5 },
    { participantId: '105', interviewerName: 'מיכל', fields: { motivation: 'מ' }, score: null },
    { participantId: '999', interviewerName: 'דנה', fields: {}, score: 3 }
  ], new Map([['105', '01'], ['201', '02']]));
  assert.deepEqual(sheet.header1.slice(0, 3), ['צוות', 'מספר משתתף', 'מראיין']);
  assert.equal(sheet.header1.length, 3 + INTERVIEW_FIELDS.length + 2);
  assert.deepEqual(sheet.header2, []);
  assert.deepEqual(sheet.rows.map(row => row.slice(0, 3)), [[1, 105, 'מיכל'], [2, 201, 'דנה'], [NOT_IN_EVENT, 999, 'דנה']]);
  sheet.rows.forEach(row => assert.equal(row.length, sheet.header1.length));
});

test('image compression keeps a long side of 2600 px (readable handwriting) and never upsizes', () => {
  assert.deepEqual(scaledSize(4000, 3000), { width: 2600, height: 1950 });
  assert.deepEqual(scaledSize(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(scaledSize(1200, 900), { width: 1200, height: 900 });
});

test('free text catches everything on the form that fits no other field', async () => {
  const { FREE_TEXT_KEY } = await import('../frontend/js/interview-model.js');
  assert.equal(INTERVIEW_FIELDS.at(-1).key, FREE_TEXT_KEY);
  const prompt = extractionPrompt();
  assert.match(prompt, /אל תשאיר טקסט מהטופס בחוץ/);
  assert.ok(prompt.includes(`"${FREE_TEXT_KEY}"`));
  const result = parseExtraction(JSON.stringify({ background: '', freeText: 'תחביבים: ריצה\nמשפט אישי: לא מוותרת' }));
  assert.equal(result.fields.freeText, 'תחביבים: ריצה\nמשפט אישי: לא מוותרת');
  // a field list without free text gets no catch-all instruction
  assert.doesNotMatch(extractionPrompt(INTERVIEW_FIELDS.slice(0, 2)), /אל תשאיר טקסט/);
});

test('handwriting system instruction covers Hebrew direction, look-alike letters, deletions and [?]', async () => {
  const { HANDWRITING_INSTRUCTION } = await import('../frontend/js/interview-model.js');
  assert.match(HANDWRITING_INSTRUCTION, /מימין לשמאל/);
  assert.match(HANDWRITING_INSTRUCTION, /ד\/ר/);
  assert.match(HANDWRITING_INSTRUCTION, /נמחק/);
  assert.match(HANDWRITING_INSTRUCTION, /\[\?\]/);
});
