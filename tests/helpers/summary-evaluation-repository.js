import { readFile } from 'node:fs/promises';

// The browser summary repository, unchanged, against the installed Firestore SDK.
const url = new URL('../../frontend/js/summary-evaluation-repository.js', import.meta.url);
const source = (await readFile(url, 'utf8'))
  .replace(/from 'https:\/\/www.gstatic.com\/firebasejs\/[^']+'/g, `from '${import.meta.resolve('firebase/firestore')}'`)
  .replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
export const { createSummaryEvaluationRepository } = await import(`data:text/javascript;base64,${Buffer.from(source + '\n//# sourceURL=summary-evaluation-repository.test.js').toString('base64')}`);
